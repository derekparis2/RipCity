-- STAGING ONLY, after 20261207220000_ai_generation_jobs.sql and 20261207230000_ai_job_progress_totals.sql. All fixtures roll back.
begin;
do $$
declare
  coach uuid; member_id uuid; facility uuid; other_facility uuid;
  job_id uuid := gen_random_uuid(); lease uuid := gen_random_uuid();
  payload jsonb := '{"mode":"program","prompt":"QA background draft","options":{"weeks":1,"days":[1,2]}}';
  state jsonb := '{"prompt":"QA background draft","sessions":[{"draft":{"title":"QA session"}}]}';
  result jsonb; denied boolean; before_workouts bigint; before_programs bigint;
begin
  select p.id,fm.facility_id into coach,facility from public.profiles p
    join public.facility_members fm on fm.profile_id=p.id join public.facilities f on f.id=fm.facility_id
    where p.email='rcadmin@example.com' and fm.role='admin' and fm.status='approved' and f.slug='rip-city';
  select id into member_id from public.profiles where email='rcathlete@example.com';
  select f.id into other_facility from public.facilities f where f.id<>facility and f.status='active'
    and not exists(select 1 from public.facility_members fm where fm.facility_id=f.id and fm.profile_id=coach and fm.status='approved' and fm.role in ('coach','admin')) limit 1;
  if coach is null or member_id is null or other_facility is null then raise exception 'Fake staging fixtures missing'; end if;
  if has_function_privilege('anon','public.ai_generation_job(text,uuid,uuid,jsonb,uuid)','execute') then raise exception 'Anonymous jobs access'; end if;
  if has_table_privilege('authenticated','app_private.ai_generation_jobs','select') then raise exception 'Private jobs exposed'; end if;
  select count(*) into before_workouts from public.workouts;
  select count(*) into before_programs from public.workout_programs;
  perform set_config('request.jwt.claim.sub',member_id::text,true);
  denied:=false;
  begin perform public.ai_generation_job('create',job_id,facility,payload); exception when insufficient_privilege then denied:=true; end;
  if not denied then raise exception 'Member created staff job'; end if;
  perform set_config('request.jwt.claim.sub',coach::text,true);
  denied:=false;
  begin perform public.ai_generation_job('create',job_id,other_facility,payload); exception when insufficient_privilege then denied:=true; end;
  if not denied then raise exception 'Cross-facility job accepted'; end if;
  perform public.ai_generation_job('create',job_id,facility,payload);
  perform public.ai_generation_job('create',job_id,facility,payload);
  if not exists(select 1 from jsonb_array_elements(public.ai_generation_job('list')) item where item->>'id'=job_id::text and (item->>'total')::integer=2 and item->>'phase'='queued') then raise exception 'Queued job is missing its selected session total'; end if;
  if (select count(*) from app_private.ai_generation_jobs where id=job_id)<>1 then raise exception 'Duplicate job created'; end if;
  result:=public.ai_generation_job('claim',job_id,null,'{}',lease);
  if result is null then raise exception 'Worker could not claim'; end if;
  if public.ai_generation_job('claim',job_id,null,'{}',gen_random_uuid()) is not null then raise exception 'Concurrent claim accepted'; end if;
  denied:=false;
  begin perform public.ai_generation_job('checkpoint',job_id,null,jsonb_build_object('status','running','checkpoint',state),gen_random_uuid()); exception when insufficient_privilege then denied:=true; end;
  if not denied then raise exception 'Wrong lease wrote progress'; end if;
  perform public.ai_generation_job('checkpoint',job_id,null,jsonb_build_object('status','running','checkpoint',state),lease);
  perform public.ai_generation_job('pause',job_id);
  if public.ai_generation_job('claim',job_id,null,'{}',lease) is not null then raise exception 'Duplicate delivery restarted paused work'; end if;
  denied:=false;
  begin perform public.ai_generation_job('checkpoint',job_id,null,jsonb_build_object('status','ready','checkpoint',state),lease); exception when insufficient_privilege then denied:=true; end;
  if not denied then raise exception 'Revoked worker published result'; end if;
  perform public.ai_generation_job('enqueue',job_id);
  lease:=gen_random_uuid();
  result:=public.ai_generation_job('claim',job_id,null,'{}',lease);
  if jsonb_array_length(result->'checkpoint'->'sessions')<>1 then raise exception 'Resume lost completed sessions'; end if;
  perform public.ai_generation_job('checkpoint',job_id,null,jsonb_build_object('status','ready','checkpoint',state,'result','{"draft":{"name":"QA result"}}'::jsonb),lease);
  if public.ai_generation_job('claim',job_id,null,'{}',gen_random_uuid()) is not null then raise exception 'Ready job regenerated'; end if;
  perform set_config('request.jwt.claim.sub',member_id::text,true);
  denied:=false;
  begin perform public.ai_generation_job('read',job_id); exception when insufficient_privilege then denied:=true; end;
  if not denied then raise exception 'Another account read draft'; end if;
  perform set_config('request.jwt.claim.sub',coach::text,true);
  perform public.ai_generation_job('ack',job_id);
  perform public.ai_generation_job('consume',job_id);
  if (select j.result is not null or j.input<>'{}'::jsonb or j.checkpoint<>'{}'::jsonb from app_private.ai_generation_jobs j where j.id=job_id) then raise exception 'Discard retained prompt/results'; end if;
  if (select count(*) from public.workouts)<>before_workouts or (select count(*) from public.workout_programs)<>before_programs then raise exception 'Generation auto-saved workout or program'; end if;
end;
$$;
select 'PASS: private jobs, staff/facility isolation, leases, pause/resume, duplicate delivery, cleanup, and no auto-save (rolled back)' as result;
rollback;
