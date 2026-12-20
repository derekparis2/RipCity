-- Unstarted program occurrences can be customized without changing their program template.
begin;
alter table public.workout_program_launch_workouts add column calendar_override boolean not null default false;

create or replace function public.replace_workout_programming_assignment(check_assignment_id uuid,replacement_workout_id uuid)
returns void language plpgsql security definer set search_path=public,pg_temp as $$
declare a public.workout_assignments%rowtype; original_id uuid; facility uuid; original_owner uuid; linked boolean; final_id uuid;
begin
 select wa.* into a from public.workout_assignments wa where wa.id=check_assignment_id;
 select w.facility_id into facility from public.workouts w where w.id=a.workout_id;
 if auth.uid() is null or a.id is null or not app_private.can_assign_workout(a.workout_id) then
  raise exception 'Only the workout creator or a facility admin can edit this assignment' using errcode='42501';
 end if;
 -- Same facility lock order as program schedule edits/copies, then program and assignment.
 perform pg_advisory_xact_lock(hashtextextended(facility::text,0));
 perform 1 from public.workout_programs p join public.workout_program_launches l on l.program_id=p.id
 join public.workout_program_launch_workouts link on link.launch_id=l.id
 where link.assignment_id=check_assignment_id for update of p;
 select wa.* into a from public.workout_assignments wa where wa.id=check_assignment_id for update;
 if a.id is null or not app_private.can_assign_workout(a.workout_id) then raise exception 'This occurrence changed. Reload its calendar.'; end if;
 original_id:=a.workout_id;
 select w.created_by,w.facility_id into original_owner,facility from public.workouts w where w.id=original_id;
 if not app_private.can_assign_workout(replacement_workout_id) then raise exception 'Not authorized to assign the replacement workout' using errcode='42501'; end if;
 if (select facility_id from public.workouts where id=replacement_workout_id) is distinct from facility then raise exception 'Replacement workout must belong to the same facility'; end if;
 if a.calendar_removed_at is not null then raise exception 'This workout is no longer on the calendar'; end if;
 if exists(select 1 from public.workout_activity_logs where workout_assignment_id=a.id) then raise exception 'Started workouts cannot be edited'; end if;
 if replacement_workout_id=original_id or exists(select 1 from public.workout_assignments where workout_id=replacement_workout_id)
 or exists(select 1 from public.workout_program_items where source_workout_id=replacement_workout_id)
 or exists(select 1 from public.workout_program_launch_workouts where workout_id=replacement_workout_id) then
  raise exception 'Save a fresh workout copy before replacing this occurrence';
 end if;
 linked:=exists(select 1 from public.workout_program_launch_workouts where assignment_id=a.id);
 final_id:=replacement_workout_id;
 -- Keep program snapshot ownership stable even when an admin edits for another coach.
 if linked and original_owner is distinct from (select created_by from public.workouts where id=replacement_workout_id) then
  final_id:=app_private.clone_workout_for_program(replacement_workout_id,original_owner);
 end if;
 update public.workout_assignments set workout_id=final_id where id=a.id;
 update public.workout_program_launch_workouts set workout_id=final_id,calendar_override=true where assignment_id=a.id;
 delete from public.workouts w where w.id in (original_id,case when final_id<>replacement_workout_id then replacement_workout_id end)
 and w.workout_kind='assignment_snapshot'
 and not exists(select 1 from public.workout_assignments where workout_id=w.id)
 and not exists(select 1 from public.workout_program_items where source_workout_id=w.id)
 and not exists(select 1 from public.workout_program_launch_workouts where workout_id=w.id);
end; $$;
revoke all on function public.replace_workout_programming_assignment(uuid,uuid) from public,anon;
grant execute on function public.replace_workout_programming_assignment(uuid,uuid) to authenticated;

create or replace function app_private.refresh_program_workout(
  check_workout_id uuid,
  check_source_workout_id uuid
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  source_row public.workouts%rowtype;
  source_block record;
  new_block_id uuid;
begin
  -- Calendar overrides keep their own prescription when the reusable program changes.
  if exists(select 1 from public.workout_program_launch_workouts where workout_id=check_workout_id and calendar_override) then return; end if;
  select * into source_row from public.workouts where id = check_source_workout_id;
  if source_row.id is null then raise exception 'Source workout not found'; end if;

  update public.workouts
  set title = source_row.title,
      focus = source_row.focus,
      description = source_row.description,
      estimated_minutes = source_row.estimated_minutes
  where id = check_workout_id and facility_id = source_row.facility_id;
  if not found then raise exception 'Linked workout not found in the source facility'; end if;

  delete from public.workout_exercises where workout_id = check_workout_id;
  delete from public.workout_blocks where workout_id = check_workout_id;
  for source_block in
    select * from public.workout_blocks
    where workout_id = check_source_workout_id
    order by block_order, id
  loop
    new_block_id := gen_random_uuid();
    insert into public.workout_blocks (id, workout_id, name, block_order, completion_mode, checklist_rounds)
    values (new_block_id, check_workout_id, source_block.name, source_block.block_order, source_block.completion_mode, source_block.checklist_rounds);

    insert into public.workout_exercises (
      workout_id, block_id, name, description, tempo, sets, reps, percentage,
      rest_time, video_url, coach_note, input_type, exercise_order,
      exercise_template_id, is_unilateral
    )
    select
      check_workout_id, new_block_id, name, description, tempo, sets, reps,
      percentage, rest_time, video_url, coach_note, input_type, exercise_order,
      exercise_template_id, is_unilateral
    from public.workout_exercises
    where block_id = source_block.id
    order by exercise_order, id;
  end loop;
end;
$$;



create or replace function public.get_workout_programming_action_states(
  check_assignment_ids uuid[]
)
returns table (
  assignment_id uuid,
  can_edit boolean,
  can_unassign boolean,
  can_delete_workout boolean,
  is_started boolean,
  is_program_linked boolean,
  other_assignment_count integer,
  reason text
)
language sql
security definer
set search_path = public, pg_temp
as $$
  select
    assignment.id,
    state.can_manage and not state.started and assignment.calendar_removed_at is null as can_edit,
    state.can_manage and not state.started and not state.program_linked as can_unassign,
    state.can_manage
      and not state.started
      and not state.program_linked
      and state.other_assignments = 0
      and not state.program_source as can_delete_workout,
    state.started,
    state.program_linked,
    state.other_assignments,
    case
      when not state.can_manage then 'Only the workout creator or a facility admin can change this assignment.'
      when state.started then 'This workout already has member results.'
      when state.program_linked then 'Calendar edits affect only this occurrence; the reusable program stays unchanged.'
      when state.other_assignments > 0 then 'This workout is assigned elsewhere, so only this occurrence can be unassigned.'
      when state.program_source then 'This workout is used by a program and cannot be deleted.'
      else null
    end
  from public.workout_assignments assignment
  join public.workouts workout on workout.id = assignment.workout_id
  cross join lateral (
    select
      app_private.can_assign_workout(workout.id) as can_manage,
      exists (
        select 1 from public.workout_activity_logs log
        where log.workout_assignment_id = assignment.id
      ) as started,
      exists (
        select 1 from public.workout_program_launch_workouts link
        where link.assignment_id = assignment.id
      ) as program_linked,
      exists (
        select 1 from public.workout_program_items item
        where item.source_workout_id = workout.id
      ) as program_source,
      (
        select count(*)::integer from public.workout_assignments other
        where other.workout_id = workout.id and other.id <> assignment.id
      ) as other_assignments
  ) state
  where assignment.id = any(coalesce(check_assignment_ids, '{}'::uuid[]))
    and app_private.is_facility_coach(workout.facility_id);
$$;


commit;
