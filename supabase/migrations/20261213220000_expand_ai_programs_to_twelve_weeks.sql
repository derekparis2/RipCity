-- Expand AI generation and atomic approval together: 12 weeks, 84 sessions.
-- Retain facility access, leases, explicit approval, tempo and each-side fields.
begin;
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
      insert into public.workout_blocks(workout_id,name,block_order) values(workout_id,btrim(block->>'name'),block_number) returning id into block_id;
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
revoke all on function public.save_ai_program_draft(uuid,uuid,uuid,jsonb) from public,anon;
grant execute on function public.save_ai_program_draft(uuid,uuid,uuid,jsonb) to authenticated;

create or replace function public.ai_generation_job(
  p_action text, p_job_id uuid default null, p_facility_id uuid default null,
  p_payload jsonb default '{}', p_worker_id uuid default null
) returns jsonb language plpgsql security definer
set search_path = public, app_private, pg_temp as $$
declare
  job app_private.ai_generation_jobs%rowtype;
  clean_input jsonb;
  output jsonb;
  next_status text;
  requested_mode text;
  options jsonb;
  day_count integer;
begin
  if auth.uid() is null then raise exception 'Sign in to access AI drafts.' using errcode='42501'; end if;
  if p_action = 'list' then
    delete from app_private.ai_generation_jobs where profile_id=auth.uid() and updated_at<now()-interval '7 days';
    -- Expired leases become resumable failures, including unexpected worker termination.
    update app_private.ai_generation_jobs set status='failed',worker_id=null,lease_until=null,
      message='Generation stopped unexpectedly. Resume to continue from the last completed workout.', updated_at=now()
    where profile_id=auth.uid() and status in ('queued','running')
      and coalesce(lease_until, updated_at + interval '3 minutes') < now()
      and app_private.is_facility_coach(facility_id);
    select coalesce(jsonb_agg(item),'[]'::jsonb) into output from (
      select jsonb_build_object('id',id,'facility_id',facility_id,'mode',mode,'status',status,
        'completed',coalesce(jsonb_array_length(checkpoint->'sessions'),0),
        'total',case when mode='workout' then 1 else coalesce(jsonb_array_length(checkpoint->'plan'->'sessions'),
          (input->'options'->>'weeks')::integer * jsonb_array_length(input->'options'->'days'),0) end,
        'phase',case when status='queued' then 'queued'
          when status='running' and (checkpoint->'plan' is null or checkpoint->'plan'='null'::jsonb) and mode='program' then 'planning'
          when status='running' then 'sessions' else status end,
        'message',message,'updated_at',updated_at,'unread',seen_at is null or seen_at < updated_at) as item
      from app_private.ai_generation_jobs
      where profile_id=auth.uid() and app_private.is_facility_coach(facility_id)
        and status <> 'consumed' and updated_at > now()-interval '7 days'
      order by updated_at desc limit 20
    ) summaries;
    return output;
  end if;
  if p_job_id is null then raise exception 'An AI job ID is required.'; end if;
  if p_action = 'create' then
    if p_facility_id is null or not app_private.is_facility_coach(p_facility_id) then
      raise exception 'Current facility staff access is required.' using errcode='42501'; end if;
    perform public.get_facility_configuration(p_facility_id);
    if not exists(select 1 from public.facility_modules where facility_id=p_facility_id and module_key='workouts' and enabled) then
      raise exception 'Workouts are disabled.' using errcode='42501'; end if;
    requested_mode := p_payload->>'mode';
    if requested_mode is null or requested_mode not in ('program','workout') or jsonb_typeof(p_payload->'prompt') is distinct from 'string'
      or length(btrim(p_payload->>'prompt'))=0 or length(p_payload->>'prompt')>150000 then raise exception 'Invalid AI draft instructions.'; end if;
    if requested_mode='program' then
      options := p_payload->'options';
      if jsonb_typeof(options->'days') is distinct from 'array' or jsonb_typeof(options->'weeks') is distinct from 'number'
        then raise exception 'Choose weeks and training days.'; end if;
      day_count := jsonb_array_length(options->'days');
      if (options->>'weeks')::numeric <> trunc((options->>'weeks')::numeric) or (options->>'weeks')::integer not between 1 and 12
        or day_count not between 1 and 7 or (options->>'weeks')::integer*day_count>84
        or exists(select 1 from jsonb_array_elements(options->'days') d where jsonb_typeof(d) <> 'number' or d::text::numeric <> trunc(d::text::numeric) or d::text::integer not between 1 and 7)
        or (select count(distinct d) from jsonb_array_elements(options->'days') d)<>day_count then raise exception 'Invalid program schedule.'; end if;
    end if;
    clean_input := jsonb_build_object('mode',requested_mode,'prompt',p_payload->'prompt','options',p_payload->'options','draft',p_payload->'draft');
    if octet_length(clean_input::text)>5000000 then raise exception 'AI draft request is too large.'; end if;
    perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text,0));
    select * into job from app_private.ai_generation_jobs where id=p_job_id;
    if found then
      if job.profile_id<>auth.uid() or job.facility_id<>p_facility_id or job.input<>clean_input then
        raise exception 'Draft request ID is already in use.' using errcode='42501'; end if;
      return jsonb_build_object('id',job.id,'status',job.status);
    end if;
    if exists(select 1 from app_private.ai_generation_jobs where profile_id=auth.uid() and status in ('queued','running')
      and coalesce(lease_until,updated_at+interval '3 minutes')>now()) then
      raise exception 'An AI draft is already generating. Open it from AI Drafts before starting another.'; end if;
    insert into app_private.ai_generation_jobs(id,profile_id,facility_id,mode,input)
      values(p_job_id,auth.uid(),p_facility_id,requested_mode,clean_input) returning * into job;
    return jsonb_build_object('id',job.id,'status',job.status);
  end if;
  perform pg_advisory_xact_lock(hashtextextended(auth.uid()::text,0));
  select * into job from app_private.ai_generation_jobs where id=p_job_id for update;
  if not found or job.profile_id<>auth.uid() or not app_private.is_facility_coach(job.facility_id) then
    raise exception 'This AI draft is unavailable.' using errcode='42501'; end if;
  if p_action='read' then
    return jsonb_build_object('id',job.id,'facility_id',job.facility_id,'mode',job.mode,'status',job.status,
      'input',job.input,'result',job.result,'message',job.message,'updated_at',job.updated_at,
      'completed',coalesce(jsonb_array_length(job.checkpoint->'sessions'),0));
  elsif p_action='claim' then
    if p_worker_id is null then raise exception 'Worker ID is required.'; end if;
    if job.status not in ('queued','running') or (job.status='running' and job.lease_until>now()) then return null; end if;
    update app_private.ai_generation_jobs set status='running',worker_id=p_worker_id,
      lease_until=now()+interval '3 minutes',updated_at=now(),message='Generating draft…' where id=job.id;
    return jsonb_build_object('id',job.id,'facility_id',job.facility_id,'mode',job.mode,'input',job.input,'checkpoint',job.checkpoint);
  elsif p_action='checkpoint' then
    if p_worker_id is null or job.worker_id is distinct from p_worker_id or job.status <> 'running' or job.lease_until<now() then
      raise exception 'Generation lease ended.' using errcode='42501'; end if;
    next_status := p_payload->>'status';
    if next_status is null or next_status not in ('running','queued','ready','failed','paused')
      or octet_length(p_payload::text)>12000000 or jsonb_typeof(p_payload->'checkpoint') is distinct from 'object'
      or jsonb_typeof(p_payload->'checkpoint'->'sessions') is distinct from 'array' then
      raise exception 'Invalid generation checkpoint.'; end if;
    update app_private.ai_generation_jobs set status=next_status,checkpoint=p_payload->'checkpoint',
      result=case when next_status='ready' then p_payload->'result' else result end,
      message=left(coalesce(p_payload->>'message',''),1000),updated_at=now(),
      worker_id=case when next_status='running' then p_worker_id else null end,
      lease_until=case when next_status='running' then now()+interval '3 minutes' else null end where id=job.id;
    return jsonb_build_object('id',job.id,'status',next_status);
  elsif p_action='enqueue' then
    if job.status in ('ready','consumed') or (job.status='running' and job.lease_until>now()) then
      return jsonb_build_object('id',job.id,'dispatch',false); end if;
    if exists(select 1 from app_private.ai_generation_jobs where profile_id=auth.uid() and id<>job.id
      and status in ('queued','running') and coalesce(lease_until,updated_at+interval '3 minutes')>now()) then
      raise exception 'Another AI draft is already generating. Pause it first.'; end if;
    update app_private.ai_generation_jobs set status='queued',worker_id=null,lease_until=null,
      message='Waiting to generate…',updated_at=now() where id=job.id;
    return jsonb_build_object('id',job.id,'dispatch',true);
  elsif p_action='pause' then
    if job.status in ('queued','running','failed') then
      update app_private.ai_generation_jobs set status='paused',worker_id=null,lease_until=null,
        message='Generation paused. Resume when ready.',updated_at=now() where id=job.id;
    end if;
  elsif p_action='consume' then
    if job.status not in ('ready','failed','paused') then raise exception 'Pause generation before discarding it.'; end if;
    update app_private.ai_generation_jobs set status='consumed',input='{}',checkpoint='{}',result=null,
      worker_id=null,lease_until=null,updated_at=now() where id=job.id;
  elsif p_action='ack' then
    update app_private.ai_generation_jobs set seen_at=now() where id=job.id;
  else raise exception 'Invalid AI job action.';
  end if;
  return jsonb_build_object('id',job.id);
end;
$$;
revoke all on function public.ai_generation_job(text,uuid,uuid,jsonb,uuid) from public,anon;
grant execute on function public.ai_generation_job(text,uuid,uuid,jsonb,uuid) to authenticated;

commit;
