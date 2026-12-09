-- Generation jobs are private coach drafts, never assignments or saved programs.
begin;
create table app_private.ai_generation_jobs (
  id uuid primary key,
  profile_id uuid not null references public.profiles(id) on delete cascade,
  facility_id uuid not null references public.facilities(id) on delete cascade,
  mode text not null check (mode in ('program','workout')),
  status text not null default 'queued' check (status in ('queued','running','ready','failed','paused','consumed')),
  input jsonb not null,
  checkpoint jsonb not null default '{}',
  result jsonb,
  message text not null default '',
  worker_id uuid,
  lease_until timestamptz,
  seen_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index ai_generation_jobs_owner on app_private.ai_generation_jobs(profile_id,updated_at desc);
alter table app_private.ai_generation_jobs enable row level security;
revoke all on app_private.ai_generation_jobs from public,anon,authenticated;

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
        'total',case when mode='workout' then 1 else coalesce(jsonb_array_length(checkpoint->'plan'->'sessions'),0) end,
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
      if (options->>'weeks')::numeric <> trunc((options->>'weeks')::numeric) or (options->>'weeks')::integer not between 1 and 8
        or day_count not between 1 and 7 or (options->>'weeks')::integer*day_count>32
        or exists(select 1 from jsonb_array_elements(options->'days') d where jsonb_typeof(d) <> 'number' or d::text::numeric <> trunc(d::text::numeric) or d::text::integer not between 1 and 7)
        or (select count(distinct d) from jsonb_array_elements(options->'days') d)<>day_count then raise exception 'Invalid program schedule.'; end if;
    end if;
    clean_input := jsonb_build_object('mode',requested_mode,'prompt',p_payload->'prompt','options',p_payload->'options','draft',p_payload->'draft');
    if octet_length(clean_input::text)>2000000 then raise exception 'AI draft request is too large.'; end if;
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
      or octet_length(p_payload::text)>6000000 or jsonb_typeof(p_payload->'checkpoint') is distinct from 'object'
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
