-- Forward-only authorization hardening. Apply after 20261121190000.
begin;

-- Existing support grants must be explicitly re-entered after this migration.
-- Retain their snapshots so exit still restores the original membership.
alter table app_private.platform_support_memberships
  add column expires_at timestamptz not null default statement_timestamp();
alter table app_private.platform_support_memberships
  alter column expires_at set default (statement_timestamp() + interval '1 hour');

create function app_private.has_current_facility_role(check_facility_id uuid, allowed_roles text[])
returns boolean language sql stable security definer
set search_path = public, app_private, pg_temp as $$
  select exists (
    select 1
    from public.facility_members fm
    join public.facilities f on f.id = fm.facility_id
    left join app_private.platform_support_memberships support
      on support.profile_id = fm.profile_id and support.facility_id = fm.facility_id
    where fm.profile_id = auth.uid()
      and fm.facility_id = check_facility_id
      and fm.status = 'approved'
      and fm.role = any(allowed_roles)
      and f.status = 'active'
      and (support.profile_id is null or (
        support.expires_at > statement_timestamp()
        and app_private.is_platform_owner()
      ))
  );
$$;
revoke all on function app_private.has_current_facility_role(uuid,text[]) from public,anon;
grant execute on function app_private.has_current_facility_role(uuid,text[]) to authenticated;

create or replace function app_private.is_approved_facility_member(check_facility_id uuid)
returns boolean language sql stable security definer
set search_path = public, app_private, pg_temp as $$
  select app_private.has_current_facility_role(check_facility_id, array['athlete','h2k_member','coach','admin']::text[]);
$$;

create or replace function app_private.is_facility_coach(check_facility_id uuid)
returns boolean language sql stable security definer
set search_path = public, app_private, pg_temp as $$
  select app_private.has_current_facility_role(check_facility_id, array['coach','admin']::text[]);
$$;

create or replace function app_private.is_facility_admin(check_facility_id uuid)
returns boolean language sql stable security definer
set search_path = public, app_private, pg_temp as $$
  select app_private.has_current_facility_role(check_facility_id, array['admin']::text[]);
$$;

-- Ownership of protected activity requires current access, not just identity.
create or replace function app_private.owns_member_profile(check_member_profile_id uuid)
returns boolean language sql stable security definer
set search_path = public, app_private, pg_temp as $$
  select exists (
    select 1 from public.member_profiles mp
    join public.facility_members fm on fm.id = mp.facility_member_id
    where mp.id = check_member_profile_id and fm.profile_id = auth.uid()
      and app_private.is_approved_facility_member(fm.facility_id)
  );
$$;

-- Signup/pending screens can still read their own profile identity. This policy
-- grants no access to goals, logs, results, groups, or other members' records.
drop policy "member_profiles users can read own profile" on public.member_profiles;
create policy "member_profiles users can read own profile" on public.member_profiles
for select to authenticated using (exists (
  select 1 from public.facility_members fm
  where fm.id = member_profiles.facility_member_id and fm.profile_id = auth.uid()
));

create or replace function app_private.is_group_member(check_group_id uuid)
returns boolean language sql stable security definer
set search_path = public, app_private, pg_temp as $$
  select exists (
    select 1 from public.group_members gm
    join public.member_profiles mp on mp.id = gm.member_profile_id
    join public.facility_members fm on fm.id = mp.facility_member_id
    join public.groups g on g.id = gm.group_id and g.facility_id = fm.facility_id
    where gm.group_id = check_group_id and fm.profile_id = auth.uid()
      and app_private.is_approved_facility_member(fm.facility_id)
  );
$$;

-- These legacy policies query memberships directly rather than using the shared
-- role helpers. A restrictive policy closes their archive/support-expiry bypass.
create policy "exercise templates require current staff access" on public.exercise_templates
as restrictive for all to authenticated
using (app_private.is_facility_coach(facility_id))
with check (app_private.is_facility_coach(facility_id));
create policy "exercise substitutions require current staff access" on public.exercise_substitutions
as restrictive for all to authenticated
using (app_private.is_facility_coach(facility_id))
with check (app_private.is_facility_coach(facility_id));

-- Entry still serializes through exit and records/restores the prior membership.
create or replace function public.enter_platform_facility_admin(p_facility_id uuid)
returns uuid
language plpgsql
security definer
set search_path = public, app_private, pg_temp
as $$
declare
  membership_id uuid;
  previous_membership jsonb;
  previous_role text;
  previous_status text;
begin
  if auth.uid() is null or not app_private.is_platform_owner() then
    raise exception 'Platform owner access is required.' using errcode = '42501';
  end if;

  perform 1 from public.facilities
  where id = p_facility_id and status = 'active' for share;
  if not found then
    raise exception 'Active facility not found.' using errcode = 'P0002';
  end if;

  perform public.exit_platform_facility_admin();
  select to_jsonb(fm) into previous_membership from public.facility_members fm
  where fm.facility_id = p_facility_id and fm.profile_id = auth.uid();
  insert into app_private.platform_support_memberships (profile_id, facility_id, previous_membership, expires_at)
  values (auth.uid(), p_facility_id, previous_membership, statement_timestamp() + interval '1 hour');

  select role, status
  into previous_role, previous_status
  from public.facility_members
  where facility_id = p_facility_id and profile_id = auth.uid();

  insert into public.facility_members (
    facility_id,
    profile_id,
    role,
    status,
    approved_by,
    approved_at
  ) values (
    p_facility_id,
    auth.uid(),
    'admin',
    'approved',
    auth.uid(),
    now()
  )
  on conflict (facility_id, profile_id) do update
  set role = 'admin',
      program_key = null,
      status = 'approved',
      approved_by = auth.uid(),
      approved_at = now()
  returning id into membership_id;

  insert into app_private.platform_audit_events (
    actor_profile_id,
    facility_id,
    action,
    details
  ) values (
    auth.uid(),
    p_facility_id,
    'facility.admin_mode_entered',
    jsonb_build_object(
      'membership_id', membership_id,
      'previous_role', previous_role,
      'previous_status', previous_status,
      'expires_at', statement_timestamp() + interval '1 hour'
    )
  );

  return membership_id;
end;
$$;

-- SECURITY DEFINER RPCs must enforce the same checks as table policies.
create or replace function public.save_testing_day(
  p_testing_day_id uuid,
  p_name text,
  p_description text,
  p_testing_date date,
  p_status text,
  p_group_ids uuid[],
  p_member_profile_ids uuid[],
  p_tests jsonb
)
returns table (
  testing_day_id uuid,
  participant_count integer,
  test_count integer
)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
#variable_conflict use_column
declare
  caller_facility_id uuid;
  saved_day_id uuid;
  test_row jsonb;
  template_id uuid;
  next_order integer := 0;
  normalized_group_ids uuid[] := coalesce(p_group_ids, array[]::uuid[]);
  normalized_member_ids uuid[] := coalesce(p_member_profile_ids, array[]::uuid[]);
begin
  select fm.facility_id
    into caller_facility_id
  from public.facility_members fm
  where fm.profile_id = auth.uid()
    and fm.status = 'approved'
    and fm.role in ('coach', 'admin')
    and app_private.is_facility_coach(fm.facility_id)
  limit 1;

  if caller_facility_id is null then
    raise exception 'Approved coach or admin access is required.';
  end if;

  if nullif(btrim(p_name), '') is null then
    raise exception 'Testing Day name is required.';
  end if;

  if p_testing_date is null then
    raise exception 'Testing date is required.';
  end if;

  if p_status not in ('draft', 'scheduled') then
    raise exception 'Testing Days can only be saved as draft or scheduled from the editor.';
  end if;

  if jsonb_typeof(p_tests) <> 'array' or jsonb_array_length(p_tests) = 0 then
    raise exception 'At least one test is required.';
  end if;

  if exists (
    select 1
    from unnest(normalized_group_ids) selected_group_id
    left join public.groups g on g.id = selected_group_id
    where g.id is null or g.facility_id <> caller_facility_id
  ) then
    raise exception 'Every selected group must belong to the coach facility.';
  end if;

  if exists (
    select 1
    from unnest(normalized_member_ids) selected_member_id
    left join public.member_profiles mp on mp.id = selected_member_id
    left join public.facility_members fm on fm.id = mp.facility_member_id
    where mp.id is null
      or fm.facility_id <> caller_facility_id
      or fm.status <> 'approved'
      or fm.role not in ('athlete', 'h2k_member')
  ) then
    raise exception 'Every selected member must be an approved member of the coach facility.';
  end if;

  if p_testing_day_id is null then
    insert into public.testing_days (
      facility_id, name, description, testing_date, status, created_by
    ) values (
      caller_facility_id,
      btrim(p_name),
      nullif(btrim(coalesce(p_description, '')), ''),
      p_testing_date,
      p_status,
      auth.uid()
    )
    returning id into saved_day_id;
  else
    select td.id into saved_day_id
    from public.testing_days td
    where td.id = p_testing_day_id
      and td.facility_id = caller_facility_id
      and td.status in ('draft', 'scheduled')
    for update;

    if saved_day_id is null then
      raise exception 'Testing Day is unavailable or cannot be edited.';
    end if;

    if exists (
      select 1
      from public.testing_results tr
      join public.testing_day_tests tdt on tdt.id = tr.testing_day_test_id
      where tdt.testing_day_id = saved_day_id
    ) then
      raise exception 'A Testing Day with saved results cannot be restructured.';
    end if;

    update public.testing_days
    set name = btrim(p_name),
        description = nullif(btrim(coalesce(p_description, '')), ''),
        testing_date = p_testing_date,
        status = p_status,
        updated_at = now()
    where id = saved_day_id;

    delete from public.testing_day_groups where testing_day_id = saved_day_id;
    delete from public.testing_day_participants where testing_day_id = saved_day_id;
    delete from public.testing_day_tests where testing_day_id = saved_day_id;
  end if;

  insert into public.testing_day_groups (testing_day_id, group_id)
  select saved_day_id, selected_group_id
  from (select distinct unnest(normalized_group_ids) as selected_group_id) selected
  where selected_group_id is not null;

  insert into public.testing_day_participants (
    testing_day_id, member_profile_id, selected_individually
  )
  select saved_day_id, candidates.member_profile_id, bool_or(candidates.selected_individually)
  from (
    select gm.member_profile_id, false as selected_individually
    from public.group_members gm
    join public.member_profiles mp on mp.id = gm.member_profile_id
    join public.facility_members fm on fm.id = mp.facility_member_id
    where gm.group_id = any(normalized_group_ids)
      and fm.facility_id = caller_facility_id
      and fm.status = 'approved'
      and fm.role in ('athlete', 'h2k_member')

    union all

    select selected_member_id, true
    from unnest(normalized_member_ids) selected_member_id
    where selected_member_id is not null
  ) candidates
  group by candidates.member_profile_id;

  if not exists (
    select 1 from public.testing_day_participants where testing_day_id = saved_day_id
  ) then
    raise exception 'Select at least one group with approved members or one individual member.';
  end if;

  for test_row in select value from jsonb_array_elements(p_tests)
  loop
    if nullif(btrim(test_row->>'name'), '') is null then
      raise exception 'Every test requires a name.';
    end if;

    if coalesce(test_row->>'input_type', '') not in ('number', 'time', 'text') then
      raise exception 'Every test requires a supported input type.';
    end if;

    if coalesce(test_row->>'ranking_direction', '') not in ('higher', 'lower', 'none') then
      raise exception 'Every test requires a supported ranking direction.';
    end if;

    template_id := null;

    select ttt.id into template_id
    from public.testing_test_templates ttt
    where ttt.facility_id = caller_facility_id
      and lower(ttt.name) = lower(btrim(test_row->>'name'))
      and lower(ttt.unit) = lower(btrim(coalesce(test_row->>'unit', '')))
    limit 1;

    if template_id is null then
      insert into public.testing_test_templates (
        facility_id, name, description, unit, input_type,
        ranking_direction, created_by
      ) values (
        caller_facility_id,
        btrim(test_row->>'name'),
        nullif(btrim(coalesce(test_row->>'description', '')), ''),
        btrim(coalesce(test_row->>'unit', '')),
        test_row->>'input_type',
        test_row->>'ranking_direction',
        auth.uid()
      )
      on conflict do nothing
      returning id into template_id;

      if template_id is null then
        select ttt.id into template_id
        from public.testing_test_templates ttt
        where ttt.facility_id = caller_facility_id
          and lower(ttt.name) = lower(btrim(test_row->>'name'))
          and lower(ttt.unit) = lower(btrim(coalesce(test_row->>'unit', '')))
        limit 1;
      end if;
    end if;

    insert into public.testing_day_tests (
      testing_day_id, test_template_id, name, description, unit,
      input_type, ranking_direction, test_order
    ) values (
      saved_day_id,
      template_id,
      btrim(test_row->>'name'),
      nullif(btrim(coalesce(test_row->>'description', '')), ''),
      btrim(coalesce(test_row->>'unit', '')),
      test_row->>'input_type',
      test_row->>'ranking_direction',
      next_order
    );

    next_order := next_order + 1;
  end loop;

  return query
  select
    saved_day_id,
    (select count(*)::integer from public.testing_day_participants where testing_day_id = saved_day_id),
    (select count(*)::integer from public.testing_day_tests where testing_day_id = saved_day_id);
end;
$$;

create or replace function public.get_member_habit_leaderboard(
  metric_key text,
  scope_group_id uuid default null,
  as_of_date date default current_date
)
returns table (
  member_profile_id uuid,
  full_name text,
  profile_picture_url text,
  group_names text,
  rank bigint,
  score numeric,
  score_max numeric,
  detail_count integer,
  is_self boolean
)
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  requester_facility_id uuid;
  requester_member_profile_id uuid;
  requester_member_type text;
  requester_program_key text;
  current_week_start date;
  completed_weeks_start date;
  active_habit_count integer;
begin
  if metric_key not in (
    'fourWeekAverage',
    'currentWeekScore',
    'currentStreak',
    'longestStreak'
  ) then
    raise exception 'Unsupported member leaderboard metric.';
  end if;

  select fm.facility_id, mp.id, mp.member_type, fm.program_key
    into requester_facility_id, requester_member_profile_id, requester_member_type, requester_program_key
  from public.facility_members fm
  join public.member_profiles mp on mp.facility_member_id = fm.id
  where fm.profile_id = auth.uid()
    and fm.status = 'approved'
    and app_private.is_approved_facility_member(fm.facility_id)
    and (
      (fm.role = 'athlete' and mp.member_type = 'athlete')
      or (fm.role = 'h2k_member' and mp.member_type = 'h2k')
    )
  limit 1;

  if requester_member_profile_id is null then
    raise exception 'An approved member program membership is required.';
  end if;

  if scope_group_id is not null and not exists (
    select 1
    from public.group_members own_group
    join public.groups g on g.id = own_group.group_id
    where own_group.member_profile_id = requester_member_profile_id
      and own_group.group_id = scope_group_id
      and g.facility_id = requester_facility_id
      and g.member_type in (requester_member_type, 'both')
  ) then
    raise exception 'Members may only view leaderboards for their own groups.';
  end if;

  current_week_start := as_of_date - (extract(isodow from as_of_date)::integer - 1);
  completed_weeks_start := current_week_start - 28;

  select count(*)::integer
    into active_habit_count
  from public.habits h
  where h.facility_id = requester_facility_id
    and h.active = true;

  active_habit_count := greatest(active_habit_count, 1);

  return query
  with eligible_members as (
    select
      mp.id,
      p.full_name,
      p.profile_picture_url,
      coalesce(string_agg(distinct g.name, ', ' order by g.name), 'No group') as group_names
    from public.member_profiles mp
    join public.facility_members fm on fm.id = mp.facility_member_id
    join public.profiles p on p.id = fm.profile_id
    left join public.group_members gm on gm.member_profile_id = mp.id
    left join public.groups g
      on g.id = gm.group_id
      and g.facility_id = requester_facility_id
    where fm.facility_id = requester_facility_id
      and fm.status = 'approved'
      and fm.program_key = requester_program_key
      and fm.role in ('athlete','h2k_member')
      and (
        scope_group_id is null
        or exists (
          select 1
          from public.group_members scoped_membership
          where scoped_membership.member_profile_id = mp.id
            and scoped_membership.group_id = scope_group_id
        )
      )
    group by mp.id, p.full_name, p.profile_picture_url
  ),
  day_scores as (
    select
      hl.member_profile_id,
      hl.log_date,
      count(distinct hl.habit_id)::integer as completed_habits,
      sum(hl.points_earned)::numeric as points
    from public.habit_logs hl
    join eligible_members em on em.id = hl.member_profile_id
    join public.habits h
      on h.id = hl.habit_id
      and h.facility_id = requester_facility_id
      and h.active = true
    where hl.completed = true
      and hl.log_date <= as_of_date
    group by hl.member_profile_id, hl.log_date
  ),
  qualified_days as (
    select
      ds.member_profile_id,
      ds.log_date,
      ds.log_date - (
        row_number() over (
          partition by ds.member_profile_id
          order by ds.log_date
        )::integer
      ) as streak_island
    from day_scores ds
    where ds.completed_habits >= 4
  ),
  streaks as (
    select
      qd.member_profile_id,
      min(qd.log_date) as start_date,
      max(qd.log_date) as end_date,
      count(*)::integer as day_count
    from qualified_days qd
    group by qd.member_profile_id, qd.streak_island
  ),
  member_metrics as (
    select
      em.id,
      em.full_name,
      em.profile_picture_url,
      em.group_names,
      case
        when coalesce(sum(ds.points) filter (
          where ds.log_date between completed_weeks_start and current_week_start - 1
        ), 0) > 0
          then round((sum(ds.points) filter (
            where ds.log_date between completed_weeks_start and current_week_start - 1
          )) / 4.0, 1)
        else null
      end as four_week_average,
      case
        when count(ds.log_date) filter (
          where ds.log_date between current_week_start and as_of_date
        ) > 0
          then coalesce(sum(ds.points) filter (
            where ds.log_date between current_week_start and as_of_date
          ), 0)
        else null
      end as current_week_score,
      count(ds.log_date) filter (
        where ds.log_date between current_week_start and as_of_date
          and ds.completed_habits >= 4
      )::integer as current_week_qualified_days,
      case
        when count(ds.log_date) > 0 then coalesce((
          select max(s.day_count)
          from streaks s
          where s.member_profile_id = em.id
            and s.end_date = case
              when exists (
                select 1
                from qualified_days today
                where today.member_profile_id = em.id
                  and today.log_date = as_of_date
              ) then as_of_date
              else as_of_date - 1
            end
        ), 0)
        else null
      end as current_streak,
      case
        when count(ds.log_date) > 0 then coalesce((
          select max(s.day_count)
          from streaks s
          where s.member_profile_id = em.id
        ), 0)
        else null
      end as longest_streak
    from eligible_members em
    left join day_scores ds on ds.member_profile_id = em.id
    group by em.id, em.full_name, em.profile_picture_url, em.group_names
  ),
  selected_scores as (
    select
      mm.*,
      case metric_key
        when 'fourWeekAverage' then mm.four_week_average
        when 'currentWeekScore' then mm.current_week_score
        when 'currentStreak' then mm.current_streak
        when 'longestStreak' then mm.longest_streak
      end::numeric as selected_score,
      case metric_key
        when 'fourWeekAverage' then (active_habit_count * 7)::numeric
        when 'currentWeekScore' then (active_habit_count * 7)::numeric
        else null
      end as selected_score_max,
      case metric_key
        when 'currentWeekScore' then mm.current_week_qualified_days
        else null
      end as selected_detail_count
    from member_metrics mm
  ),
  ranked as (
    select
      ss.*,
      case
        when ss.selected_score is null then null
        else rank() over (order by ss.selected_score desc nulls last)
      end as selected_rank
    from selected_scores ss
  )
  select
    r.id,
    r.full_name,
    r.profile_picture_url,
    r.group_names,
    r.selected_rank,
    r.selected_score,
    r.selected_score_max,
    r.selected_detail_count,
    r.id = requester_member_profile_id
  from ranked r
  where (r.selected_rank is not null and r.selected_rank <= 5)
     or r.id = requester_member_profile_id
  order by r.selected_rank asc nulls last, r.full_name asc;
end;
$$;

-- Explicit privileges for the public RPCs replaced above.
revoke all on function public.enter_platform_facility_admin(uuid) from public,anon;
grant execute on function public.enter_platform_facility_admin(uuid) to authenticated;
revoke all on function public.save_testing_day(uuid,text,text,date,text,uuid[],uuid[],jsonb) from public,anon;
grant execute on function public.save_testing_day(uuid,text,text,date,text,uuid[],uuid[],jsonb) to authenticated;
revoke all on function public.get_member_habit_leaderboard(text,uuid,date) from public,anon;
grant execute on function public.get_member_habit_leaderboard(text,uuid,date) to authenticated;
commit;
