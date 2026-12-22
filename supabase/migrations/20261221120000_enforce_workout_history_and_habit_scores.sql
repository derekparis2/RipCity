-- Lifecycle mutations must use the guarded RPCs, including for facility admins.
-- History stays readable; removed activity is immutable for application users.
begin;

revoke update, delete on public.workout_assignments from authenticated, anon, public;
revoke delete on public.workouts from authenticated, anon, public;
revoke update, delete on public.workout_blocks, public.workout_exercises from authenticated, anon, public;

-- Direct browser writes are only used while assembling a new draft. Program
-- maintenance runs in SECURITY DEFINER functions with their own authorization.
create function app_private.can_write_workout_draft(check_workout_id uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select app_private.can_assign_workout(check_workout_id)
    and not exists (select 1 from public.workout_assignments where workout_id = check_workout_id)
    and not exists (select 1 from public.workout_program_items where source_workout_id = check_workout_id)
    and not exists (select 1 from public.workout_program_launch_workouts where workout_id = check_workout_id);
$$;
revoke all on function app_private.can_write_workout_draft(uuid) from public, anon;
grant execute on function app_private.can_write_workout_draft(uuid) to authenticated;

drop policy "workouts coaches can update facility workouts" on public.workouts;
create policy "workouts coaches can update facility workouts" on public.workouts
for update to authenticated
using (app_private.can_write_workout_draft(id))
with check (app_private.can_write_workout_draft(id));

drop policy "workout_blocks coaches can insert blocks" on public.workout_blocks;
create policy "workout_blocks coaches can insert blocks" on public.workout_blocks
for insert to authenticated with check (app_private.can_write_workout_draft(workout_id));

drop policy "workout_exercises coaches can insert exercises" on public.workout_exercises;
create policy "workout_exercises coaches can insert exercises" on public.workout_exercises
for insert to authenticated with check (
  app_private.can_write_workout_draft(workout_id)
  and app_private.block_belongs_to_workout(block_id, workout_id)
);

-- RPCs bypass table grants/RLS. Guard their destructive cascades too, so a
-- member logging during a program refresh cannot lose newly saved activity.
create function app_private.protect_started_workout_graph()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
declare workout_ids uuid[];
begin
  if auth.uid() is null then
    if tg_op = 'DELETE' then return old; end if;
    return new;
  end if;
  if tg_table_name = 'workouts' then workout_ids := array[old.id];
  elsif tg_op = 'UPDATE' then workout_ids := array[old.workout_id, new.workout_id];
  else workout_ids := array[old.workout_id]; end if;
  perform 1 from public.workout_assignments where workout_id = any(workout_ids) order by id for update;
  if exists (
    select 1 from public.workout_assignments a join public.workout_activity_logs l on l.workout_assignment_id = a.id
    where a.workout_id = any(workout_ids)
  ) then
    raise exception 'Started workout prescriptions and saved results cannot be changed or deleted.' using errcode = '42501';
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$$;
revoke all on function app_private.protect_started_workout_graph() from public, anon, authenticated;
create trigger protect_started_workout_graph before delete on public.workouts
for each row execute function app_private.protect_started_workout_graph();
create trigger protect_started_block_graph before update or delete on public.workout_blocks
for each row execute function app_private.protect_started_workout_graph();
create trigger protect_started_exercise_graph before update or delete on public.workout_exercises
for each row execute function app_private.protect_started_workout_graph();

create function app_private.protect_started_assignment_history()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  -- The UPDATE/DELETE has already locked this assignment against logging.
  if auth.uid() is not null and (
    tg_op = 'DELETE' or
    (to_jsonb(new) - 'calendar_removed_at') is distinct from (to_jsonb(old) - 'calendar_removed_at')
  ) and exists (select 1 from public.workout_activity_logs where workout_assignment_id = old.id) then
    raise exception 'Started assignments and saved results cannot be changed or deleted.' using errcode = '42501';
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$$;
revoke all on function app_private.protect_started_assignment_history() from public, anon, authenticated;
create trigger protect_started_assignment_history before update or delete on public.workout_assignments
for each row execute function app_private.protect_started_assignment_history();

-- Shared by library deletion and failed draft cleanup. Never delete an assigned
-- workout during cleanup: a lost response may have followed a successful save.
create function public.delete_workout_draft(p_workout_id uuid)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare facility uuid;
begin
  select facility_id into facility from public.workouts where id = p_workout_id;
  if auth.uid() is null or facility is null or not app_private.can_assign_workout(p_workout_id) then
    raise exception 'Only the workout creator or a facility admin can delete this draft.' using errcode = '42501';
  end if;
  -- Match the calendar/program lock order before locking the workout itself.
  perform pg_advisory_xact_lock(hashtextextended(facility::text, 0));
  perform 1 from public.workouts where id = p_workout_id for update;
  if not app_private.can_assign_workout(p_workout_id) then
    raise exception 'This workout changed. Refresh its library.' using errcode = '42501';
  end if;
  if not app_private.can_write_workout_draft(p_workout_id) then
    raise exception 'This workout is assigned or used by a program. Remove its unstarted assignments through the calendar first. Saved results cannot be deleted.';
  end if;
  delete from public.workouts where id = p_workout_id;
end;
$$;
revoke all on function public.delete_workout_draft(uuid) from public, anon;
grant execute on function public.delete_workout_draft(uuid) to authenticated;

-- Lock before checking activity, using the same row lock as member logging.
create or replace function public.remove_workout_programming_assignment(
  check_assignment_id uuid, check_delete_workout boolean default false
)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare assignment_row public.workout_assignments%rowtype; facility uuid;
begin
  select w.facility_id into facility from public.workout_assignments a join public.workouts w on w.id = a.workout_id
  where a.id = check_assignment_id;
  if auth.uid() is null or facility is null or not app_private.is_facility_coach(facility) then
    raise exception 'Facility staff access required.' using errcode = '42501';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(facility::text, 0));
  select * into assignment_row from public.workout_assignments where id = check_assignment_id for update;
  if assignment_row.id is null or not app_private.can_assign_workout(assignment_row.workout_id) then
    raise exception 'Only the workout creator or a facility admin can change this assignment' using errcode = '42501';
  end if;
  if exists (select 1 from public.workout_activity_logs where workout_assignment_id = check_assignment_id) then
    raise exception 'Started workouts cannot be unassigned or deleted';
  end if;
  if exists (select 1 from public.workout_program_launch_workouts where assignment_id = check_assignment_id) then
    raise exception 'Linked program workouts must be changed from the program';
  end if;
  delete from public.workout_assignments where id = check_assignment_id;
  if check_delete_workout then
    -- An exception rolls back the assignment removal as well.
    perform public.delete_workout_draft(assignment_row.workout_id);
  end if;
end;
$$;

create or replace function public.remove_workout_programming_assignments(check_assignment_ids uuid[])
returns integer language plpgsql security definer set search_path = public, pg_temp as $$
declare requested_count integer; available_count integer; removed_count integer; facility uuid;
begin
  select count(distinct id) into requested_count from unnest(check_assignment_ids) id;
  if auth.uid() is null or requested_count not between 1 and 500 or array_position(check_assignment_ids, null) is not null then
    raise exception 'Choose between 1 and 500 valid workouts.';
  end if;
  -- Acquire facility locks before assignment rows, in stable order for batches.
  for facility in select distinct w.facility_id from public.workout_assignments a
    join public.workouts w on w.id = a.workout_id where a.id = any(check_assignment_ids) order by w.facility_id loop
    if not app_private.is_facility_coach(facility) then raise exception 'Facility staff access required.' using errcode = '42501'; end if;
    perform pg_advisory_xact_lock(hashtextextended(facility::text, 0));
  end loop;
  perform 1 from public.workout_assignments where id = any(check_assignment_ids) order by id for update;
  select count(*) into available_count from public.workout_assignments
    where id = any(check_assignment_ids) and app_private.can_assign_workout(workout_id);
  if available_count <> requested_count then
    raise exception 'Only the workout creator or a facility admin can change every selected assignment' using errcode = '42501';
  end if;
  if exists (select 1 from public.workout_activity_logs where workout_assignment_id = any(check_assignment_ids)) then
    raise exception 'Started workouts cannot be unassigned';
  end if;
  if exists (select 1 from public.workout_program_launch_workouts where assignment_id = any(check_assignment_ids)) then
    raise exception 'Linked program workouts must be changed from the program';
  end if;
  delete from public.workout_assignments where id = any(check_assignment_ids);
  get diagnostics removed_count = row_count;
  return removed_count;
end;
$$;

create or replace function app_private.guard_excluded_workout_activity()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
declare assignment_ids uuid[]; member_ids uuid[];
begin
  -- Database-owner retention/repair is intentional. Application users, including
  -- staff calling RPCs, must preserve removed history.
  if auth.uid() is null then
    if tg_op = 'DELETE' then return old; end if;
    return new;
  end if;
  if tg_op = 'INSERT' then
    assignment_ids := array[new.workout_assignment_id];
    member_ids := array[new.member_profile_id];
  elsif tg_op = 'DELETE' then
    assignment_ids := array[old.workout_assignment_id];
    member_ids := array[old.member_profile_id];
  else
    -- An update cannot move a historical log to an active assignment to evade
    -- the guard. Check both the original and replacement identities.
    assignment_ids := array[old.workout_assignment_id, new.workout_assignment_id];
    member_ids := array[old.member_profile_id, new.member_profile_id];
  end if;
  perform 1 from public.workout_assignments where id = any(assignment_ids) order by id for update;
  if exists (select 1 from public.workout_assignments where id = any(assignment_ids) and calendar_removed_at is not null)
     or exists (
       select 1 from unnest(assignment_ids, member_ids) as requested(assignment_id, member_id)
       join public.workout_assignment_exclusions e
         on e.workout_assignment_id = requested.assignment_id and e.member_profile_id = requested.member_id
     ) then
    raise exception 'This workout was unassigned. Saved results are read-only. Refresh your schedule.' using errcode = '42501';
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$$;
drop trigger guard_excluded_set_activity on public.exercise_set_logs;
create trigger guard_excluded_set_activity before insert or update or delete on public.exercise_set_logs
for each row execute function app_private.guard_excluded_workout_activity();
drop trigger guard_excluded_checklist_activity on public.workout_block_completions;
create trigger guard_excluded_checklist_activity before insert or update or delete on public.workout_block_completions
for each row execute function app_private.guard_excluded_workout_activity();

-- Existing clients may still send points_earned. Ignore that value and derive
-- it from the facility's catalog, preserving the configured per-habit score.
create function app_private.derive_habit_log_points()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
declare habit_points integer;
begin
  select h.points_per_day into habit_points from public.habits h
  where h.id = new.habit_id and h.facility_id = app_private.member_profile_facility_id(new.member_profile_id);
  if not found then raise exception 'Habit does not belong to this member facility.' using errcode = '42501'; end if;
  new.points_earned := case when new.completed then greatest(habit_points, 0) else 0 end;
  return new;
end;
$$;
revoke all on function app_private.derive_habit_log_points() from public, anon, authenticated;
create trigger derive_habit_log_points before insert or update on public.habit_logs
for each row execute function app_private.derive_habit_log_points();
-- Repair pre-existing forged/inconsistent totals using the same catalog rules.
update public.habit_logs l set points_earned = case when l.completed then greatest(h.points_per_day, 0) else 0 end
from public.habits h where h.id = l.habit_id
  and h.facility_id = app_private.member_profile_facility_id(l.member_profile_id)
  and l.points_earned is distinct from case when l.completed then greatest(h.points_per_day, 0) else 0 end;

commit;
