-- Checklist blocks are one completion action, separate from exercise results.
begin;
alter table public.workout_blocks add column completion_mode text not null default 'tracked' check(completion_mode in ('tracked','checklist'));
alter table public.workout_blocks add column checklist_rounds integer not null default 1 check(checklist_rounds between 1 and 20);
create table public.workout_block_completions (
 id uuid primary key default gen_random_uuid(),
 workout_assignment_id uuid not null references public.workout_assignments(id) on delete cascade,
 member_profile_id uuid not null references public.member_profiles(id) on delete cascade,
 block_id uuid not null references public.workout_blocks(id) on delete cascade,
 logged_at timestamptz not null default now(),
 unique(workout_assignment_id,member_profile_id,block_id)
);
alter table public.workout_block_completions enable row level security;
grant select on public.workout_block_completions to authenticated;
create policy "View own or authorized facility block completions" on public.workout_block_completions for select to authenticated
using(app_private.can_view_member_profile(member_profile_id) and app_private.can_view_workout_assignment(workout_assignment_id));

-- Same shape as set logs so calendar progress and staff activity checks include
-- checklist completion without fabricating exercise results.
create view public.workout_activity_logs with (security_invoker=true) as
select id,workout_assignment_id,member_profile_id,exercise_id,set_number,completed,weight,reps_completed,band_color,time_value,distance_value,difficulty_rating,athlete_note,logged_at from public.exercise_set_logs
union all
select id,workout_assignment_id,member_profile_id,block_id,1,true,null::numeric,null::integer,null::text,null::text,null::text,null::integer,null::text,logged_at from public.workout_block_completions;
grant select on public.workout_activity_logs to authenticated;

create function public.complete_workout_checklist(p_assignment_id uuid,p_member_id uuid,p_block_id uuid)
returns void language plpgsql security definer set search_path=public,app_private,pg_temp as $$
begin
 if auth.uid() is null or not app_private.owns_member_profile(p_member_id) then raise exception 'Member access required.' using errcode='42501'; end if;
 perform 1 from public.workout_assignments where id=p_assignment_id for update;
 if not exists (
 select 1 from public.workout_assignments a
 join public.workout_blocks b on b.workout_id=a.workout_id
 join public.workouts w on w.id=a.workout_id
 join public.member_profiles mp on mp.id=p_member_id
 join public.facility_members fm on fm.id=mp.facility_member_id
 where a.id=p_assignment_id and b.id=p_block_id and b.completion_mode='checklist'
 and a.calendar_removed_at is null and fm.facility_id=w.facility_id and fm.status='approved'
 and app_private.is_approved_facility_member(w.facility_id)
 and app_private.can_view_workout_assignment(a.id)
 and ((a.target_type='member' and a.target_member_profile_id=p_member_id)
 or (a.target_type='facility' and a.target_facility_id=fm.facility_id)
 or (a.target_type='group' and exists(select 1 from public.group_members gm where gm.group_id=a.target_group_id and gm.member_profile_id=p_member_id)))
 and exists(select 1 from public.workout_exercises e where e.block_id=b.id)
 ) then raise exception 'Checklist is not available to this member.' using errcode='42501'; end if;
 insert into public.workout_block_completions(workout_assignment_id,member_profile_id,block_id)
 values(p_assignment_id,p_member_id,p_block_id) on conflict do nothing;
end $$;
revoke all on function public.complete_workout_checklist(uuid,uuid,uuid) from public;
grant execute on function public.complete_workout_checklist(uuid,uuid,uuid) to authenticated;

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


create or replace function app_private.clone_workout_for_program(
  check_source_workout_id uuid,
  check_created_by uuid
)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  source_row public.workouts%rowtype;
  new_workout_id uuid := gen_random_uuid();
  source_block record;
  new_block_id uuid;
begin
  select * into source_row
  from public.workouts
  where id = check_source_workout_id;

  if source_row.id is null then
    raise exception 'Source workout not found';
  end if;

  insert into public.workouts (
    id, facility_id, title, focus, description, estimated_minutes, created_by, workout_kind, source_workout_id
  ) values (
    new_workout_id, source_row.facility_id, source_row.title, source_row.focus,
    source_row.description, source_row.estimated_minutes, check_created_by, 'assignment_snapshot', source_row.id
  );

  for source_block in
    select * from public.workout_blocks
    where workout_id = check_source_workout_id
    order by block_order, id
  loop
    new_block_id := gen_random_uuid();
    insert into public.workout_blocks (id, workout_id, name, block_order, completion_mode, checklist_rounds)
    values (new_block_id, new_workout_id, source_block.name, source_block.block_order, source_block.completion_mode, source_block.checklist_rounds);

    insert into public.workout_exercises (
      workout_id, block_id, name, description, tempo, sets, reps, percentage,
      rest_time, video_url, coach_note, input_type, exercise_order,
      exercise_template_id, is_unilateral
    )
    select
      new_workout_id, new_block_id, name, description, tempo, sets, reps,
      percentage, rest_time, video_url, coach_note, input_type, exercise_order,
      exercise_template_id, is_unilateral
    from public.workout_exercises
    where block_id = source_block.id
    order by exercise_order, id;
  end loop;

  return new_workout_id;
end;
$$;


create or replace function public.save_ai_program_draft(p_facility_id uuid, p_group_id uuid, p_import_id uuid, p_draft jsonb)
returns uuid language plpgsql security definer
set search_path = public, app_private, pg_temp as $$
declare
  configuration jsonb;
  group_program text;
  program_id uuid;
  old_import app_private.ai_program_imports%rowtype;
  workout jsonb; block jsonb; exercise jsonb; slot jsonb; day_json jsonb;
  template public.exercise_templates%rowtype;
  proposal jsonb; proposed_name text;
  workout_id uuid; block_id uuid;
  workout_ids uuid[] := '{}'; used_indices integer[] := '{}'; selected_days integer[] := '{}';
  schedule_keys text[] := '{}'; item_rows jsonb := '[]'::jsonb;
  weeks integer; day_number integer; slot_week integer; slot_day integer; slot_index integer;
  block_number integer; exercise_number integer; exercise_total integer := 0; workout_total integer;
  digest text; target text; each_side boolean;
begin
  if auth.uid() is null or not app_private.is_facility_coach(p_facility_id) then
    raise exception 'Current facility coach or admin access is required.' using errcode='42501';
  end if;
  if p_import_id is null or p_draft is null then raise exception 'Program approval details are required.'; end if;
  configuration := public.get_facility_configuration(p_facility_id);
  if not exists(select 1 from public.facility_modules where facility_id=p_facility_id and module_key='workouts' and enabled) then
    raise exception 'Workouts are disabled for this facility.' using errcode='42501';
  end if;
  if p_group_id is not null then
  select program_key into group_program from public.groups where id=p_group_id and facility_id=p_facility_id;
  if not found then raise exception 'Choose a group in the current facility.' using errcode='42501'; end if;
  if group_program is not null and not exists (
    select 1 from public.facility_programs where facility_id=p_facility_id and program_key=group_program
      and enabled and coalesce((module_overrides->>'workouts')::boolean,true)
  ) then raise exception 'Workouts are disabled for this program.' using errcode='42501'; end if;
  end if;
  if octet_length(p_draft::text)>5000000 then raise exception 'Program draft is too large.'; end if;
  digest := md5(p_facility_id::text || coalesce(p_group_id::text,'unassigned') || p_draft::text);
  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text || p_import_id::text,0));
  select * into old_import from app_private.ai_program_imports where profile_id=auth.uid() and import_id=p_import_id;
  if found then
    if old_import.payload_hash<>digest then raise exception 'This approval was already used for a different draft.'; end if;
    return old_import.program_id;
  end if;
  if jsonb_typeof(p_draft) is distinct from 'object' or jsonb_typeof(p_draft->'name') is distinct from 'string'
    or length(btrim(p_draft->>'name')) not between 1 and 120 or coalesce(length(p_draft->>'description'),0)>2000
    then raise exception 'Invalid program name or description.'; end if;
  weeks := (p_draft->>'duration_weeks')::integer;
  if weeks is null or weeks not between 1 and 12 then raise exception 'Choose 1–12 weeks.'; end if;
  if jsonb_typeof(p_draft->'days') is distinct from 'array' or jsonb_array_length(p_draft->'days') not between 1 and 7 then raise exception 'Choose training days.'; end if;
  for day_json in select value from jsonb_array_elements(p_draft->'days') loop
    day_number := (day_json#>>'{}')::integer;
    if day_number is null or day_number not between 1 and 7 or day_number=any(selected_days) then raise exception 'Invalid training days.'; end if;
    selected_days := array_append(selected_days,day_number);
  end loop;
  if weeks*cardinality(selected_days)>84 then raise exception 'Preview supports up to 84 scheduled sessions.'; end if;
  if jsonb_typeof(p_draft->'workouts') is distinct from 'array' or jsonb_array_length(p_draft->'workouts') not between 1 and 84 then raise exception 'Choose 1–84 workouts.'; end if;
  perform pg_advisory_xact_lock(hashtextextended('ai-library:'||p_facility_id::text,0));
  for workout in select value from jsonb_array_elements(p_draft->'workouts') loop
    if jsonb_typeof(workout->'title') is distinct from 'string' or length(btrim(workout->>'title')) not between 1 and 120
      or jsonb_typeof(workout->'focus') is distinct from 'string' or length(btrim(workout->>'focus')) not between 1 and 120
      or coalesce(length(workout->>'description'),0)>2000
      or (workout->>'estimated_minutes')::integer is null or (workout->>'estimated_minutes')::integer not between 5 and 180
      then raise exception 'Invalid workout details.'; end if;
    if jsonb_typeof(workout->'blocks') is distinct from 'array' or jsonb_array_length(workout->'blocks') not between 1 and 8 then raise exception 'Invalid workout blocks.'; end if;
    insert into public.workouts(facility_id,title,focus,description,estimated_minutes,created_by,workout_kind)
    values(p_facility_id,btrim(workout->>'title'),workout->>'focus',workout->>'description',(workout->>'estimated_minutes')::integer,auth.uid(),'saved') returning id into workout_id;
    workout_ids := array_append(workout_ids,workout_id);
    block_number := 0; workout_total := 0;
    for block in select value from jsonb_array_elements(workout->'blocks') loop
      if jsonb_typeof(block->'name') is distinct from 'string' or length(btrim(block->>'name')) not between 1 and 80 then raise exception 'Invalid block name.'; end if;
      if jsonb_typeof(block->'exercises') is distinct from 'array' or jsonb_array_length(block->'exercises') not between 1 and 10 then raise exception 'Invalid block exercises.'; end if;
      insert into public.workout_blocks(workout_id,name,block_order,completion_mode,checklist_rounds) values(workout_id,btrim(block->>'name'),block_number,coalesce(block->>'completion_mode','tracked'),coalesce((block->>'checklist_rounds')::integer,1)) returning id into block_id;
      block_number := block_number+1; exercise_number := 0;
      for exercise in select value from jsonb_array_elements(block->'exercises') loop
        exercise_total := exercise_total+1; workout_total := workout_total+1;
        if exercise_total>2520 or workout_total>30 then raise exception 'Too many exercises in this draft.'; end if;
        if nullif(exercise->>'template_id','') is not null then
          if exercise ? 'new_exercise' then raise exception 'Choose a library exercise or a new exercise, not both.'; end if;
          select * into template from public.exercise_templates where id=(exercise->>'template_id')::uuid and facility_id=p_facility_id and active for share;
          if not found then raise exception 'An exercise is no longer available in this facility. Revise the draft.'; end if;
        else
          proposal := exercise->'new_exercise';
          proposed_name := btrim(proposal->>'name');
          if jsonb_typeof(proposal) is distinct from 'object' or jsonb_typeof(proposal->'name') is distinct from 'string'
            or length(proposed_name) not between 1 and 120
            or coalesce(proposal->>'input_type','') not in ('weight_reps','band_color','completion','time','distance','custom')
            or coalesce(length(proposal->>'description'),0)>1000 or coalesce(length(proposal->>'equipment'),0)>120 or coalesce(length(proposal->>'category'),0)>80
            then raise exception 'Invalid proposed library exercise.'; end if;
          insert into public.exercise_templates(facility_id,created_by,name,input_type,description,equipment,category,active)
          values(p_facility_id,auth.uid(),proposed_name,proposal->>'input_type',proposal->>'description',proposal->>'equipment',proposal->>'category',true)
          on conflict do nothing;
          select * into template from public.exercise_templates
          where facility_id=p_facility_id and lower(name)=lower(proposed_name) and active for share;
          if not found then raise exception 'A matching exercise is inactive. Restore it in the library or revise the draft.'; end if;
        end if;
        if (exercise->>'sets')::integer is null or (exercise->>'sets')::integer not between 1 and 10
          or jsonb_typeof(exercise->'reps') is distinct from 'string' or length(btrim(exercise->>'reps')) not between 1 and 120
          or coalesce(length(exercise->>'tempo'),0)>80
          or (exercise ? 'tempo' and jsonb_typeof(exercise->'tempo') not in ('string','null'))
          or coalesce(length(exercise->>'rest_time'),0)>80 or coalesce(length(exercise->>'coach_note'),0)>500
          then raise exception 'Invalid exercise prescription.'; end if;
        if exercise ? 'is_unilateral' and jsonb_typeof(exercise->'is_unilateral') is distinct from 'boolean' then
          raise exception 'Invalid each-side setting.';
        end if;
        target := btrim(exercise->>'reps');
        each_side := coalesce((exercise->>'is_unilateral')::boolean,template.is_unilateral,false)
          or target ~* '(?:(?:^|[[:space:]]+)(?:per|each)[[:space:]]+side|[[:space:]]*/[[:space:]]*side)[[:space:]]*$';
        target := btrim(regexp_replace(target,'(?:(?:^|[[:space:]]+)(?:per|each)[[:space:]]+side|[[:space:]]*/[[:space:]]*side)[[:space:]]*$','','i'));
        if target='' then raise exception 'An each-side exercise needs a target.'; end if;
        insert into public.workout_exercises(workout_id,block_id,exercise_template_id,name,description,video_url,input_type,sets,reps,rest_time,coach_note,exercise_order,is_unilateral,tempo)
        values(workout_id,block_id,template.id,template.name,template.description,template.video_url,template.input_type,
          (exercise->>'sets')::integer,target,exercise->>'rest_time',exercise->>'coach_note',exercise_number,each_side,nullif(btrim(exercise->>'tempo'),''));
        exercise_number := exercise_number+1;
      end loop;
    end loop;
  end loop;
  if jsonb_typeof(p_draft->'schedule') is distinct from 'array' or jsonb_array_length(p_draft->'schedule')<>weeks*cardinality(selected_days) then raise exception 'Preview every selected week and day before saving.'; end if;
  for slot in select value from jsonb_array_elements(p_draft->'schedule') loop
    slot_week := (slot->>'week_number')::integer; slot_day := (slot->>'day_of_week')::integer; slot_index := (slot->>'workout_index')::integer;
    if slot_week is null or slot_week not between 1 and weeks or slot_day is null or not(slot_day=any(selected_days))
      or slot_index is null or slot_index<0 or slot_index>=cardinality(workout_ids) or (slot_week::text||':'||slot_day::text)=any(schedule_keys)
      then raise exception 'Invalid or duplicate schedule slot.'; end if;
    schedule_keys := array_append(schedule_keys,slot_week::text||':'||slot_day::text);
    if not(slot_index=any(used_indices)) then used_indices := array_append(used_indices,slot_index); end if;
    item_rows := item_rows || jsonb_build_array(jsonb_build_object('source_workout_id',workout_ids[slot_index+1],
      'week_number',slot_week,'day_of_week',slot_day,'item_order',jsonb_array_length(item_rows)));
  end loop;
  if cardinality(used_indices)<>cardinality(workout_ids) then raise exception 'Every workout must be scheduled.'; end if;
  program_id := public.save_workout_program(null,p_facility_id,btrim(p_draft->>'name'),p_draft->>'description',weeks,item_rows);
  insert into app_private.ai_program_imports(profile_id,import_id,facility_id,program_id,payload_hash)
  values(auth.uid(),p_import_id,p_facility_id,program_id,digest);
  return program_id;
end;
$$;
revoke all on function app_private.clone_workout_for_program(uuid,uuid),app_private.refresh_program_workout(uuid,uuid) from public;
revoke all on function public.save_ai_program_draft(uuid,uuid,uuid,jsonb) from public;
grant execute on function public.save_ai_program_draft(uuid,uuid,uuid,jsonb) to authenticated;

do $upgrade$
declare r record; definition text;
begin
 for r in select p.oid from pg_proc p join pg_namespace n on n.oid=p.pronamespace
 where n.nspname='public' and p.prokind='f'
 and p.proname in ('save_workout_program','remove_workout_programming_assignment',
 'get_workout_programming_action_states','remove_workout_programming_assignments',
 'replace_workout_programming_assignment','replace_workout_program_item_source',
 'get_program_schedule_edit_summary','edit_program_launch_schedule')
 and p.prosrc like '%from public.exercise_set_logs%'
 loop
  definition:=pg_get_functiondef(r.oid);
  -- No result-writing functions are changed; these are activity reads.
  if definition !~* '(insert into|update|delete from) public.exercise_set_logs' then
   execute replace(definition,'from public.exercise_set_logs','from public.workout_activity_logs');
  end if;
 end loop;
end $upgrade$;
commit;
