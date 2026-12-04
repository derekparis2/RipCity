-- STAGING ONLY: run in SQL Editor after 20261204120000. Every fixture rolls back.
begin;
do $$
declare admin_id uuid; coach_id uuid; member_id uuid; member_user uuid;
 facility uuid; group_id uuid; source uuid := gen_random_uuid(); block uuid := gen_random_uuid();
 program uuid := gen_random_uuid(); item uuid := gen_random_uuid(); launch uuid;
 assignment uuid; old_workout uuid; exercise uuid; log_id uuid := gen_random_uuid();
 new_assignment uuid; new_workout uuid; start_day date := date '2030-01-07'; denied boolean;
begin
 select p.id,fm.facility_id into admin_id,facility from public.profiles p join public.facility_members fm on fm.profile_id=p.id
 where p.email='rcadmin@example.com' and fm.role='admin' and fm.status='approved';
 select p.id into coach_id from public.profiles p where p.email='rccoach@example.com';
 select mp.id,p.id into member_id,member_user from public.profiles p join public.facility_members fm on fm.profile_id=p.id
 join public.member_profiles mp on mp.facility_member_id=fm.id where p.email='rcathlete@example.com' and fm.facility_id=facility;
 select id into group_id from public.groups where facility_id=facility order by id limit 1;
 if admin_id is null or coach_id is null or member_id is null or group_id is null then raise exception 'Required fake Rip City staging fixtures are missing'; end if;
 perform set_config('request.jwt.claim.sub',admin_id::text,true);
 insert into public.workouts(id,facility_id,title,created_by) values(source,facility,'QA rollback program schedule',admin_id);
 insert into public.workout_blocks(id,workout_id,name) values(block,source,'QA block');
 insert into public.workout_exercises(workout_id,block_id,name,sets,reps,input_type) values(source,block,'QA lift',1,'8','weight_reps');
 insert into public.workout_programs(id,facility_id,name,duration_weeks,created_by) values(program,facility,'QA rollback schedule',1,admin_id);
 insert into public.workout_program_items(id,program_id,source_workout_id,week_number,day_of_week,item_order) values(item,program,source,1,1,0);
 launch := public.launch_workout_program(program,'member',member_id,start_day);
 select assignment_id,workout_id into assignment,old_workout from public.workout_program_launch_workouts where launch_id=launch;
 select id into exercise from public.workout_exercises where workout_id=old_workout limit 1;
 insert into public.exercise_set_logs(id,workout_assignment_id,member_profile_id,exercise_id,set_number,completed,weight,reps_completed)
 values(log_id,assignment,member_id,exercise,1,true,100,8);
 if (public.get_program_schedule_edit_summary(launch)->>'with_activity')::integer <> 1 then raise exception 'Activity summary failed'; end if;

 perform set_config('request.jwt.claim.sub',coach_id::text,true);
 denied:=false;
 begin perform public.edit_program_launch_schedule(launch,'member',member_id,start_day+7,false,1);
 exception when others then if sqlerrm like '%Not authorized%' then denied:=true; else raise; end if; end;
 if not denied then raise exception 'Non-owner coach changed a program schedule'; end if;
 perform set_config('request.jwt.claim.sub',member_user::text,true);
 denied:=false;
 begin perform public.get_program_schedule_edit_summary(launch);
 exception when others then if sqlerrm like '%Not authorized%' then denied:=true; else raise; end if; end;
 if not denied then raise exception 'Member inspected staff summary'; end if;
 perform set_config('request.jwt.claim.sub',admin_id::text,true);
 denied:=false;
 begin perform public.edit_program_launch_schedule(launch,'member',member_id,start_day+7,false,0);
 exception when others then if sqlerrm like '%activity changed%' then denied:=true; else raise; end if; end;
 if not denied then raise exception 'Stale confirmation accepted'; end if;
 perform public.edit_program_launch_schedule(launch,'member',member_id,start_day+7,false,1);
 if not exists(select 1 from public.workout_assignments where id=assignment and assigned_date=start_day+7) then raise exception 'Completed assignment did not move'; end if;
 if not exists(select 1 from public.exercise_set_logs where id=log_id and weight=100 and completed) then raise exception 'Move changed logged results'; end if;

 -- Exact destination conflicts must fail atomically.
 insert into public.workout_assignments(workout_id,assigned_by,target_type,target_facility_id,target_member_profile_id,assigned_date)
 values(source,admin_id,'member',facility,member_id,start_day+14);
 denied:=false;
 begin perform public.edit_program_launch_schedule(launch,'member',member_id,start_day+14,false,1);
 exception when others then if sqlerrm like '%destination already has%' then denied:=true; else raise; end if; end;
 if not denied then raise exception 'Occupied destination accepted'; end if;
 if not exists(select 1 from public.workout_assignments where id=assignment and assigned_date=start_day+7) then raise exception 'Conflict partially moved schedule'; end if;

 perform public.edit_program_launch_schedule(launch,'group',group_id,start_day+7,false,1);
 select assignment_id,workout_id into new_assignment,new_workout from public.workout_program_launch_workouts where launch_id=launch;
 if new_assignment=assignment or new_workout=old_workout then raise exception 'Reassignment reused logged snapshot'; end if;
 if not exists(select 1 from public.workout_assignments where id=assignment and calendar_removed_at is not null and target_member_profile_id=member_id) then raise exception 'Original history targeting was not preserved'; end if;
 if not exists(select 1 from public.exercise_set_logs where id=log_id and workout_assignment_id=assignment) then raise exception 'Reassignment moved results to another recipient'; end if;
 perform public.edit_program_launch_schedule(launch,'group',group_id,start_day+7,true,0);
 if exists(select 1 from public.workout_program_launches where id=launch) then raise exception 'Removed launch still active'; end if;
 if exists(select 1 from public.workout_assignments where id=new_assignment and calendar_removed_at is null) then raise exception 'Removed assignment still scheduled'; end if;
 if not exists(select 1 from public.exercise_set_logs where id=log_id) or not exists(select 1 from public.workout_programs where id=program) then raise exception 'Removal destroyed results or reusable program'; end if;
 -- Removing a launch directly after completion also retains its log and snapshot.
 launch := public.launch_workout_program(program,'member',member_id,start_day+28);
 select assignment_id,workout_id into assignment,old_workout from public.workout_program_launch_workouts where launch_id=launch;
 select id into exercise from public.workout_exercises where workout_id=old_workout limit 1;
 log_id := gen_random_uuid();
 insert into public.exercise_set_logs(id,workout_assignment_id,member_profile_id,exercise_id,set_number,completed,weight,reps_completed)
 values(log_id,assignment,member_id,exercise,1,true,120,8);
 perform public.edit_program_launch_schedule(launch,'member',member_id,start_day+28,true,1);
 if not exists(select 1 from public.workout_assignments where id=assignment and calendar_removed_at is not null)
    or not exists(select 1 from public.exercise_set_logs where id=log_id and weight=120)
    or not exists(select 1 from public.workout_exercises where id=exercise) then
   raise exception 'Removing a completed launch destroyed history';
 end if;
end $$;
select 'PASS: schedule authorization, activity confirmation, completed moves, conflict rollback, recipient snapshots and removal preservation (fixtures rolled back)' as result;
rollback;
