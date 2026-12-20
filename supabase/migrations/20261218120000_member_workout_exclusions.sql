-- Member-specific calendar exceptions preserve shared assignments and program links.
begin;
create table public.workout_assignment_exclusions (
 workout_assignment_id uuid not null references public.workout_assignments(id) on delete cascade,
 member_profile_id uuid not null references public.member_profiles(id) on delete cascade,
 removed_by uuid not null references public.profiles(id),
 removed_at timestamptz not null default now(),
 primary key(workout_assignment_id,member_profile_id)
);
create index workout_assignment_exclusions_member_idx on public.workout_assignment_exclusions(member_profile_id);
alter table public.workout_assignment_exclusions enable row level security;
grant select on public.workout_assignment_exclusions to authenticated;
create policy "Members and facility staff can read assignment exceptions"
on public.workout_assignment_exclusions for select to authenticated
using(app_private.can_view_member_profile(member_profile_id));

create function public.unassign_member_workout_occurrences(p_member_id uuid,p_assignment_ids uuid[],p_force_started boolean)
returns void language plpgsql security definer set search_path=public,pg_temp as $$
declare a public.workout_assignments%rowtype; facility uuid; member_facility uuid;
 workout_title text; reason text; blockers text[] := array[]::text[]; missing_count integer; forceable boolean := true;
begin
 if auth.uid() is null then raise exception 'Sign in required.' using errcode='42501'; end if;
 if coalesce(cardinality(p_assignment_ids),0) not between 1 and 500 then raise exception 'Choose between 1 and 500 workouts.'; end if;
 select fm.facility_id into member_facility from public.member_profiles mp
 join public.facility_members fm on fm.id=mp.facility_member_id where mp.id=p_member_id and fm.status='approved';
 if member_facility is null or not app_private.is_facility_coach(member_facility) then
 raise exception 'Facility staff access required.' using errcode='42501'; end if;
 -- Stable lock order also serializes against member logging, including checklist blocks.
 for a in select * from public.workout_assignments where id=any(p_assignment_ids) order by id for update loop
  select facility_id,title into facility,workout_title from public.workouts where id=a.workout_id;
  -- Do not disclose titles/dates from another facility, even in a mixed batch.
  if facility is distinct from member_facility then
   raise exception 'A selected workout is outside this facility. Nothing was removed.' using errcode='42501';
  end if;
  reason := null;
  if not app_private.can_assign_workout(a.workout_id) then
   forceable := false;
   reason := 'only its creator or a facility admin can unassign it';
  end if;
  if a.calendar_removed_at is not null or not (
   (a.target_type='member' and a.target_member_profile_id=p_member_id)
   or (a.target_type='facility' and a.target_facility_id=member_facility)
   or (a.target_type='group' and exists(select 1 from public.group_members gm where gm.group_id=a.target_group_id and gm.member_profile_id=p_member_id))
  ) then forceable := false; reason := concat_ws('; ',reason,'it is no longer assigned to this member'); end if;
  if not coalesce(p_force_started,false) and exists(select 1 from public.workout_activity_logs l where l.workout_assignment_id=a.id and l.member_profile_id=p_member_id) then
   reason := concat_ws('; ',reason,'this member has saved activity; started workouts are protected');
  end if;
  if reason is not null then
   blockers := array_append(blockers,format('%s — %s: %s.',workout_title,to_char(a.assigned_date,'Mon DD, YYYY'),reason));
  end if;
 end loop;
 select count(distinct x) into missing_count from unnest(p_assignment_ids) x
 where x is not null and not exists(select 1 from public.workout_assignments existing where existing.id=x);
 if missing_count>0 then
  forceable := false;
  blockers := array_append(blockers,format('%s selected workout(s) no longer exist. Refresh the calendar.',missing_count));
 end if;
 if array_position(p_assignment_ids,null) is not null then
  forceable := false;
  blockers := array_append(blockers,'A selected workout has no assignment ID. Refresh the calendar.');
 end if;
 if cardinality(blockers)>0 then
  raise exception using message = 'Could not unassign the selected workouts. Nothing was removed.' || chr(10) ||
   array_to_string(blockers,chr(10)) || chr(10) || 'Deselect the blocked workouts and try again.',
   hint = case when forceable then 'force_unassign_started' else 'resolve_selection' end;
 end if;
 insert into public.workout_assignment_exclusions(workout_assignment_id,member_profile_id,removed_by)
 select id,p_member_id,auth.uid() from public.workout_assignments where id=any(p_assignment_ids)
 on conflict do nothing;
end; $$;
revoke all on function public.unassign_member_workout_occurrences(uuid,uuid[],boolean) from public,anon;
grant execute on function public.unassign_member_workout_occurrences(uuid,uuid[],boolean) to authenticated;
-- Keep older clients on the safe, non-force path.
create function public.unassign_member_workout_occurrences(p_member_id uuid,p_assignment_ids uuid[])
returns void language sql security definer set search_path=public,pg_temp as $$
 select public.unassign_member_workout_occurrences(p_member_id,p_assignment_ids,false);
$$;
revoke all on function public.unassign_member_workout_occurrences(uuid,uuid[]) from public,anon;
grant execute on function public.unassign_member_workout_occurrences(uuid,uuid[]) to authenticated;

-- Do not hide assignment/log rows with RLS: existing history must stay readable.
-- Prevent a stale open member session from submitting new results after unassignment.
create function app_private.guard_excluded_workout_activity()
returns trigger language plpgsql security definer set search_path=public,pg_temp as $$
begin
 perform 1 from public.workout_assignments where id=new.workout_assignment_id for update;
 if exists(select 1 from public.workout_assignment_exclusions e where e.workout_assignment_id=new.workout_assignment_id and e.member_profile_id=new.member_profile_id) then
 raise exception 'This workout was unassigned from your calendar. Refresh your schedule.';
 end if;
 return new;
end; $$;
revoke all on function app_private.guard_excluded_workout_activity() from public,anon,authenticated;
create trigger guard_excluded_set_activity before insert or update on public.exercise_set_logs
for each row execute function app_private.guard_excluded_workout_activity();
create trigger guard_excluded_checklist_activity before insert or update on public.workout_block_completions
for each row execute function app_private.guard_excluded_workout_activity();
commit;
