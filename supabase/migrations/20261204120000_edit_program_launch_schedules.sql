begin;

-- Keep logged assignments available to history without retaining calendar entries.
alter table public.workout_assignments add column calendar_removed_at timestamptz;

create function public.get_program_schedule_edit_summary(check_launch_id uuid)
returns jsonb language plpgsql stable security definer
set search_path = public, app_private, pg_temp as $$
declare l public.workout_program_launches%rowtype; p public.workout_programs%rowtype; result jsonb;
begin
  select * into l from public.workout_program_launches where id = check_launch_id;
  select * into p from public.workout_programs where id = l.program_id;
  if l.id is null or not app_private.is_facility_coach(l.facility_id)
     or (p.created_by is distinct from auth.uid() and not app_private.is_facility_admin(l.facility_id)) then
    raise exception 'Not authorized to edit this program schedule';
  end if;
  select jsonb_build_object('workouts', count(*), 'with_activity', count(*) filter (where exists (
    select 1 from public.exercise_set_logs log where log.workout_assignment_id = link.assignment_id
  ))) into result from public.workout_program_launch_workouts link where link.launch_id = l.id;
  return result;
end; $$;

create function public.edit_program_launch_schedule(
  check_launch_id uuid, check_target_type text, check_target_id uuid,
  check_start_date date, check_remove boolean, check_expected_activity integer
) returns void language plpgsql security definer
set search_path = public, app_private, pg_temp as $$
declare l public.workout_program_launches%rowtype; p public.workout_programs%rowtype;
  link record; a public.workout_assignments%rowtype; delta integer;
  activity integer; target_changed boolean; new_workout uuid; new_assignment uuid;
begin
  -- Same lock as calendar copy: serialize destination checks within this facility.
  select * into l from public.workout_program_launches where id = check_launch_id;
  if l.id is null then raise exception 'Program schedule not found'; end if;
  perform pg_advisory_xact_lock(hashtextextended(l.facility_id::text, 0));
  select * into p from public.workout_programs where id = l.program_id for update;
  select * into l from public.workout_program_launches where id = check_launch_id for update;
  if l.id is null or not app_private.is_facility_coach(l.facility_id)
     or (p.created_by is distinct from auth.uid() and not app_private.is_facility_admin(l.facility_id)) then
    raise exception 'Not authorized to edit this program schedule';
  end if;
  -- Prevent new set logs racing the confirmed activity count (their FK needs a key-share lock).
  perform 1 from public.workout_assignments wa join public.workout_program_launch_workouts w on w.assignment_id = wa.id
    where w.launch_id = l.id order by wa.id for update of wa;
  select count(*) into activity from public.workout_program_launch_workouts w
    where w.launch_id = l.id and exists (select 1 from public.exercise_set_logs e where e.workout_assignment_id = w.assignment_id);
  if check_expected_activity is distinct from activity then
    raise exception 'Workout activity changed. Review the schedule and confirm again.';
  end if;
  if check_remove is null then raise exception 'Choose a schedule action'; end if;
  if not check_remove then
    if check_start_date is null or extract(isodow from check_start_date) <> 1 then raise exception 'Choose a starting week (Monday)'; end if;
    if check_target_type = 'group' then
      if not exists (select 1 from public.groups where id = check_target_id and facility_id = l.facility_id) then raise exception 'Group not found in this facility'; end if;
    elsif check_target_type = 'member' then
      if not exists (select 1 from public.member_profiles mp join public.facility_members fm on fm.id = mp.facility_member_id
        where mp.id = check_target_id and fm.facility_id = l.facility_id and fm.status = 'approved') then raise exception 'Member not found in this facility'; end if;
    else raise exception 'Choose a group or member'; end if;
    delta := check_start_date - l.start_date;
    target_changed := check_target_type is distinct from l.target_type or check_target_id is distinct from coalesce(l.target_group_id,l.target_member_profile_id);
    if exists (
      select 1 from public.workout_program_launch_workouts w join public.workout_assignments source on source.id = w.assignment_id
      join public.workout_assignments occupied on occupied.assigned_date = source.assigned_date + delta
      join public.workouts ow on ow.id = occupied.workout_id
      where w.launch_id = l.id and ow.facility_id = l.facility_id and occupied.calendar_removed_at is null
      and occupied.target_type = check_target_type
      and coalesce(occupied.target_group_id,occupied.target_member_profile_id) = check_target_id
      and not exists (select 1 from public.workout_program_launch_workouts own where own.launch_id = l.id and own.assignment_id = occupied.id)
    ) then raise exception 'The destination already has workouts. Choose another starting week or resolve the conflicts first.'; end if;
  end if;
  for link in select * from public.workout_program_launch_workouts where launch_id = l.id order by assigned_date,workout_id
  loop
    select * into a from public.workout_assignments where id = link.assignment_id;
    if a.id is null then continue; end if;
    if check_remove and not exists (select 1 from public.exercise_set_logs where workout_assignment_id=a.id) then
      delete from public.workout_assignments where id=a.id;
      delete from public.workouts w where w.id=a.workout_id and w.workout_kind='assignment_snapshot'
        and not exists (select 1 from public.workout_assignments where workout_id=w.id)
        and not exists (select 1 from public.workout_program_items where source_workout_id=w.id)
        and not exists (select 1 from public.workout_program_launch_workouts where workout_id=w.id);
    elsif check_remove or (target_changed and exists (select 1 from public.exercise_set_logs where workout_assignment_id = a.id)) then
      -- Retain original targeting and exercise snapshots for historical log access.
      update public.workout_assignments set calendar_removed_at = now() where id = a.id;
      if not check_remove then
        new_workout := app_private.clone_workout_for_program(a.workout_id, p.created_by);
        insert into public.workout_assignments (workout_id,assigned_by,target_type,target_facility_id,target_group_id,target_member_profile_id,assigned_date,due_date)
          values (new_workout,auth.uid(),check_target_type,l.facility_id,
            case when check_target_type='group' then check_target_id end,case when check_target_type='member' then check_target_id end,
            a.assigned_date+delta,coalesce(a.due_date,a.assigned_date)+delta) returning id into new_assignment;
        update public.workout_program_launch_workouts set workout_id=new_workout,assignment_id=new_assignment,assigned_date=a.assigned_date+delta
          where launch_id=l.id and workout_id=link.workout_id;
      end if;
    else
      update public.workout_assignments set assigned_date=a.assigned_date+delta,due_date=coalesce(a.due_date,a.assigned_date)+delta,
        target_type=check_target_type,target_group_id=case when check_target_type='group' then check_target_id end,
        target_member_profile_id=case when check_target_type='member' then check_target_id end where id=a.id;
      update public.workout_program_launch_workouts set assigned_date=a.assigned_date+delta where launch_id=l.id and workout_id=link.workout_id;
    end if;
  end loop;
  if check_remove then
    delete from public.workout_program_launches where id=l.id;
  else
    update public.workout_program_launches set start_date=check_start_date,target_type=check_target_type,
      target_group_id=case when check_target_type='group' then check_target_id end,
      target_member_profile_id=case when check_target_type='member' then check_target_id end where id=l.id;
  end if;
end; $$;
revoke all on function public.get_program_schedule_edit_summary(uuid) from public,anon;
revoke all on function public.edit_program_launch_schedule(uuid,text,uuid,date,boolean,integer) from public,anon;
grant execute on function public.get_program_schedule_edit_summary(uuid) to authenticated;
grant execute on function public.edit_program_launch_schedule(uuid,text,uuid,date,boolean,integer) to authenticated;
-- Removed history never occupies a copy destination or acts as a copy source.
create or replace function public.copy_workout_programming_assignments(
  check_assignment_ids uuid[],
  check_source_start date,
  check_destinations jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  assignment_row record;
  destination jsonb;
  source_facility_id uuid;
  destination_type text;
  destination_id uuid;
  destination_start date;
  copied_date date;
  copied_workout_id uuid;
  copied_count integer := 0;
  expected_count integer;
begin
  if coalesce(cardinality(check_assignment_ids), 0) = 0 then raise exception 'Choose at least one workout assignment to copy'; end if;
  if check_source_start is null then raise exception 'Source start is required'; end if;
  if jsonb_typeof(coalesce(check_destinations, '[]'::jsonb)) <> 'array'
     or jsonb_array_length(coalesce(check_destinations, '[]'::jsonb)) = 0 then
    raise exception 'Choose at least one destination';
  end if;

  select count(distinct selected_id) into expected_count from unnest(check_assignment_ids) selected(selected_id);
  select w.facility_id into source_facility_id
  from public.workout_assignments wa join public.workouts w on w.id = wa.workout_id
  where wa.id = check_assignment_ids[1];
  if source_facility_id is null or not app_private.is_facility_coach(source_facility_id) then
    raise exception 'Not authorized to copy these workout assignments';
  end if;
  if (select count(*) from public.workout_assignments wa join public.workouts w on w.id = wa.workout_id
      where wa.calendar_removed_at is null and wa.id = any(check_assignment_ids) and w.facility_id = source_facility_id) <> expected_count then
    raise exception 'One or more selected workout assignments were not available';
  end if;

  -- One transaction lock per facility serializes overlapping destination checks.
  -- Acquired before checking occupancy, including when no assignment exists yet.
  perform pg_advisory_xact_lock(hashtextextended(source_facility_id::text, 0));

  for destination in select value from jsonb_array_elements(check_destinations)
  loop
    destination_type := destination->>'target_type';
    destination_id := (destination->>'target_id')::uuid;
    destination_start := (destination->>'destination_start')::date;
    if destination_start is null then raise exception 'Destination date is required'; end if;
    if destination_type = 'group' then
      if not exists (select 1 from public.groups where id = destination_id and facility_id = source_facility_id) then
        raise exception 'Destination group is not in this facility';
      end if;
    elsif destination_type = 'member' then
      if not exists (
        select 1 from public.member_profiles mp join public.facility_members fm on fm.id = mp.facility_member_id
        where mp.id = destination_id and fm.facility_id = source_facility_id and fm.status = 'approved'
      ) then raise exception 'Destination member is not in this facility'; end if;
    else
      raise exception 'Calendar copies may target a group or member';
    end if;

    for assignment_row in
      select wa.*, w.facility_id from public.workout_assignments wa
      join public.workouts w on w.id = wa.workout_id
      where wa.id = any(check_assignment_ids)
      order by wa.assigned_date, wa.created_at, wa.id
    loop
      if assignment_row.assigned_date < check_source_start then raise exception 'The source start cannot be after a selected workout'; end if;
      copied_date := destination_start + (assignment_row.assigned_date - check_source_start);
      if exists (
        select 1 from public.workout_assignments existing
        where existing.calendar_removed_at is null and existing.assigned_date = copied_date
          and existing.target_type = destination_type
          and ((destination_type = 'group' and existing.target_group_id = destination_id)
            or (destination_type = 'member' and existing.target_member_profile_id = destination_id))
      ) then
        raise exception 'A destination already has a workout on %. Nothing was copied.', copied_date;
      end if;
      copied_workout_id := app_private.clone_workout_for_program(assignment_row.workout_id, auth.uid());
      insert into public.workout_assignments (
        workout_id, assigned_by, target_type, target_facility_id, target_group_id,
        target_member_profile_id, assigned_date, due_date
      ) values (
        copied_workout_id, auth.uid(), destination_type, source_facility_id,
        case when destination_type = 'group' then destination_id end,
        case when destination_type = 'member' then destination_id end,
        copied_date, copied_date
      );
      copied_count := copied_count + 1;
    end loop;
  end loop;
  return jsonb_build_object('copied_count', copied_count);
end;
$$;


commit;
