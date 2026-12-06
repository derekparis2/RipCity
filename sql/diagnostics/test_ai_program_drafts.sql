-- STAGING ONLY, after 20261206120000, 20261206140000, and 20261206160000.
-- Fake fixtures only; all created programs, workouts, and exercises roll back.
begin;
do $$
declare
  admin_id uuid; member_user uuid; facility uuid; group_id uuid; other_facility uuid;
  foreign_template uuid := gen_random_uuid(); import_key uuid := gen_random_uuid();
  saved_program uuid; retried_id uuid; draft jsonb; invalid_draft jsonb; large_draft jsonb; large_workout jsonb;
  before_workouts bigint; before_templates bigint; denied boolean;
  exercise_name text := 'QA AI '||gen_random_uuid()::text;
begin
  select p.id,fm.facility_id into admin_id,facility from public.profiles p
    join public.facility_members fm on fm.profile_id=p.id join public.facilities f on f.id=fm.facility_id
    where p.email='rcadmin@example.com' and fm.role='admin' and fm.status='approved' and f.slug='rip-city';
  select id into member_user from public.profiles where email='rcathlete@example.com';
  select g.id into group_id from public.groups g where g.facility_id=facility and (g.program_key is null or exists(
    select 1 from public.facility_programs fp where fp.facility_id=facility and fp.program_key=g.program_key and fp.enabled and coalesce((fp.module_overrides->>'workouts')::boolean,true))) limit 1;
  select id into other_facility from public.facilities where id<>facility and status='active' limit 1;
  if admin_id is null or member_user is null or group_id is null or other_facility is null then raise exception 'Required fake staging fixtures missing.'; end if;
  if has_function_privilege('anon','public.save_ai_program_draft(uuid,uuid,uuid,jsonb)','execute') then raise exception 'Anonymous RPC grant'; end if;
  if has_table_privilege('authenticated','app_private.ai_program_imports','select') then raise exception 'Private import receipts exposed'; end if;
  insert into public.exercise_templates(id,facility_id,name,input_type) values(foreign_template,other_facility,'QA foreign AI lift','weight_reps');
  draft := jsonb_build_object('name','QA AI approved program','description','Rollback fixture','duration_weeks',2,'days',jsonb_build_array(1),
    'workouts',jsonb_build_array(jsonb_build_object('title','QA AI session','focus','Strength','description','Review','estimated_minutes',30,
      'blocks',jsonb_build_array(jsonb_build_object('name','Main','exercises',jsonb_build_array(jsonb_build_object(
        'new_exercise',jsonb_build_object('name',exercise_name,'input_type','weight_reps','description','QA form note','equipment','Dumbbells','category','Pull'),
        'sets',3,'reps','8','rest_time','60 sec','coach_note','Controlled')))))),
    'schedule',jsonb_build_array(jsonb_build_object('week_number',1,'day_of_week',1,'workout_index',0),jsonb_build_object('week_number',2,'day_of_week',1,'workout_index',0)));
  select count(*) into before_workouts from public.workouts;
  select count(*) into before_templates from public.exercise_templates;
  perform set_config('request.jwt.claim.sub',member_user::text,true);
  denied:=false;
  begin perform public.save_ai_program_draft(facility,group_id,import_key,draft); exception when insufficient_privilege then denied:=true; end;
  if not denied then raise exception 'Member saved staff program'; end if;
  perform set_config('request.jwt.claim.sub',admin_id::text,true);
  denied:=false;
  begin perform public.save_ai_program_draft(other_facility,group_id,import_key,draft); exception when insufficient_privilege then denied:=true; end;
  if not denied then raise exception 'Cross-facility group accepted'; end if;
  -- Failure after workout/exercise insertion must roll back the entire package.
  invalid_draft := jsonb_set(draft,'{schedule}',jsonb_build_array(draft#>'{schedule,0}',draft#>'{schedule,0}'));
  denied:=false;
  begin perform public.save_ai_program_draft(facility,group_id,import_key,invalid_draft); exception when others then if sqlerrm like '%duplicate schedule%' then denied:=true; else raise; end if; end;
  if not denied then raise exception 'Duplicate schedule accepted'; end if;
  if (select count(*) from public.workouts)<>before_workouts or (select count(*) from public.exercise_templates)<>before_templates then raise exception 'Failed approval left orphan records'; end if;
  invalid_draft := jsonb_set(draft,'{workouts,0,blocks,0,exercises,0}',jsonb_build_object('template_id',foreign_template,'sets',3,'reps','8','rest_time','','coach_note',''));
  denied:=false;
  begin perform public.save_ai_program_draft(facility,group_id,import_key,invalid_draft); exception when others then if sqlerrm like '%no longer available%' then denied:=true; else raise; end if; end;
  if not denied then raise exception 'Foreign exercise accepted'; end if;
  saved_program := public.save_ai_program_draft(facility,group_id,import_key,draft);
  retried_id := public.save_ai_program_draft(facility,group_id,import_key,draft);
  if saved_program<>retried_id then raise exception 'Retry duplicated program'; end if;
  if (select count(*) from public.workouts)<>before_workouts+1 or (select count(*) from public.exercise_templates)<>before_templates+1 then raise exception 'Unexpected workout/template count'; end if;
  if (select count(*) from public.workout_program_items wi where wi.program_id=saved_program)<>2 then raise exception 'Incomplete schedule'; end if;
  if exists(select 1 from public.workout_program_launches wl where wl.program_id=saved_program) then raise exception 'Approval launched automatically'; end if;
  if not exists(select 1 from public.workout_exercises e join public.workout_program_items wi on wi.source_workout_id=e.workout_id where wi.program_id=saved_program and e.exercise_template_id is not null and e.name=exercise_name) then raise exception 'New exercise not linked'; end if;
  denied:=false;
  begin perform public.save_ai_program_draft(facility,group_id,import_key,jsonb_set(draft,'{name}','"Changed"')); exception when others then if sqlerrm like '%different draft%' then denied:=true; else raise; end if; end;
  if not denied then raise exception 'Reused approval accepted changed payload'; end if;
  -- Regress the user's 4 weeks x 4 separate sessions, beyond both old caps.
  large_workout := jsonb_set(draft#>'{workouts,0}','{blocks,0,exercises}',
    (select jsonb_agg(draft#>'{workouts,0,blocks,0,exercises,0}') from generate_series(1,10)));
  large_draft := jsonb_set(jsonb_set(draft,'{duration_weeks}','4'),'{days}','[1,2,4,5]');
  large_draft := jsonb_set(large_draft,'{workouts}',(select jsonb_agg(large_workout) from generate_series(1,16)));
  large_draft := jsonb_set(large_draft,'{schedule}',(
    select jsonb_agg(jsonb_build_object('week_number',w,'day_of_week',d,'workout_index',(w-1)*4+ord-1) order by w,ord)
    from generate_series(1,4) w cross join unnest(array[1,2,4,5]) with ordinality as days(d,ord)));
  saved_program := public.save_ai_program_draft(facility,group_id,gen_random_uuid(),large_draft);
  if (select count(*) from public.workout_program_items wi where wi.program_id=saved_program)<>16 then raise exception '16 distinct sessions did not save'; end if;
  if (select count(distinct source_workout_id) from public.workout_program_items wi where wi.program_id=saved_program)<>16 then raise exception 'Sessions were collapsed into reused workouts'; end if;
  if (select count(*) from public.exercise_templates)<>before_templates+1 then raise exception 'Shared new exercise was duplicated'; end if;
  -- Reusable programs no longer require a group; launch still chooses recipients.
  import_key := gen_random_uuid();
  saved_program := public.save_ai_program_draft(facility,null,import_key,draft);
  retried_id := public.save_ai_program_draft(facility,null,import_key,draft);
  if saved_program<>retried_id then raise exception 'Unassigned approval retry duplicated the program'; end if;
  if exists(select 1 from public.workout_program_launches wl where wl.program_id=saved_program) then raise exception 'Unassigned approval created a launch'; end if;


end;
$$;
select 'PASS: AI program authorization, isolation, atomic rollback, new exercises, schedule coverage, idempotent retry and no auto-launch (fixtures rolled back)' as result;
rollback;
