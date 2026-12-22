// Called by the in-memory fixture; never connects to staging or production.
import fs from 'node:fs';
import assert from 'node:assert/strict';

export async function checkWorkoutProtections({ db, root, baseline, definitions, uuid, as, deny }) {
  await db.exec("reset role; select set_config('request.jwt.claim.sub','',false)");
  for (const name of ['workout_facility_id', 'can_manage_workout', 'can_view_workout', 'can_create_workout',
    'block_belongs_to_workout', 'valid_workout_assignment_scope', 'exercise_belongs_to_assignment_workout',
    'enforce_workout_delete_ownership', 'protect_workout_identity']) {
    await db.exec(definitions.get(`app_private.${name}`));
  }
  // Install the real pre-upgrade policies/grants, not permissive test doubles.
  const tables = ['workouts', 'workout_blocks', 'workout_exercises', 'workout_assignments', 'habit_logs'];
  for (const table of tables) await db.exec(`alter table ${table} enable row level security; grant select,insert,update,delete on ${table} to authenticated;`);
  await db.exec('grant insert,update,delete on exercise_set_logs to authenticated; grant select on habits to authenticated;');
  for (const match of baseline.matchAll(/create policy "[^"]+"\s+on public\.(\w+)[\s\S]*?;/g)) {
    if (tables.includes(match[1]) || match[1] === 'exercise_set_logs') await db.exec(match[0]);
  }
  const ownership = fs.readFileSync(root + 'supabase/migrations/20261115120000_restrict_workout_assignment_ownership.sql', 'utf8');
  for (const match of ownership.matchAll(/create policy "([^"]+)"\s+on public\.(\w+)[\s\S]*?;/g)) {
    await db.exec(`drop policy if exists "${match[1]}" on ${match[2]}; ${match[0]}`);
  }
  await db.exec(`create trigger enforce_workout_delete_ownership before delete on workouts for each row execute function app_private.enforce_workout_delete_ownership();
    create trigger protect_workout_identity before update on workouts for each row execute function app_private.protect_workout_identity();
    grant execute on all functions in schema app_private to authenticated;`);

  const facility = uuid(1), coach = uuid(14), admin = uuid(18), otherCoach = uuid(17), foreignCoach = uuid(15);
  const member = uuid(31), user = uuid(11), foreignUser = uuid(12);
  const workout = uuid(800), block = uuid(801), exercise = uuid(802);
  const active = uuid(803), removed = uuid(804), excluded = uuid(805), pointsHabit = uuid(806);
  const draft = uuid(807), draftBlock = uuid(808), safeAssignment = uuid(809);
  await db.exec(`insert into workouts(id,facility_id,title,created_by) values('${workout}','${facility}','Protected workout','${coach}');
    insert into workout_blocks(id,workout_id,name) values('${block}','${workout}','Strength');
    insert into workout_exercises(id,workout_id,block_id,name,sets,reps) values('${exercise}','${workout}','${block}','Squat',3,'5');
    insert into workout_assignments(id,workout_id,target_type,target_member_profile_id,assigned_date,calendar_removed_at)
    values('${active}','${workout}','member','${member}','2026-12-21',null),
      ('${removed}','${workout}','member','${member}','2026-12-22',now()),
      ('${excluded}','${workout}','member','${member}','2026-12-23',null);
    insert into exercise_set_logs(workout_assignment_id,member_profile_id,exercise_id,set_number,completed)
    values('${active}','${member}','${exercise}',1,true),('${removed}','${member}','${exercise}',1,true),('${excluded}','${member}','${exercise}',1,true);
    insert into workout_assignment_exclusions(workout_assignment_id,member_profile_id,removed_by) values('${excluded}','${member}','${coach}');
    insert into habits(id,facility_id,name,points_per_day) values('${pointsHabit}','${facility}','Weighted habit',2);
    insert into habit_logs(member_profile_id,habit_id,log_date,completed,points_earned) values('${member}','${pointsHabit}','2026-12-20',true,999);
  `);
  await db.exec(fs.readFileSync(root + 'supabase/migrations/20261221120000_enforce_workout_history_and_habit_scores.sql', 'utf8'));
  assert.equal((await db.query(`select points_earned from habit_logs where habit_id='${pointsHabit}'`)).rows[0].points_earned, 2, 'existing inconsistent scores repaired');

  for (const actor of [coach, admin]) {
    await as(actor);
    await deny(`delete from workout_assignments where id='${active}'`);
    await deny(`update workout_assignments set assigned_date='2026-12-30' where id='${active}'`);
    await deny(`delete from workouts where id='${workout}'`);
    await deny(`delete from workout_exercises where id='${exercise}'`);
    await deny(`delete from workout_blocks where id='${block}'`);
    await deny(`update workout_exercises set reps='100' where id='${exercise}'`);
    await deny(`insert into workout_blocks(workout_id,name) values('${workout}','Unexpected extra work')`);
    await deny(`select delete_workout_draft('${workout}')`);
    await deny(`select remove_workout_programming_assignment('${active}',true)`);
    await deny(`select remove_workout_programming_assignments(array['${active}']::uuid[])`);
    assert.equal((await db.query(`update workouts set title='Changed' where id='${workout}' returning id`)).rows.length, 0);
  }
  await as(coach);
  assert.equal((await db.query(`select count(*)::integer as n from exercise_set_logs where workout_assignment_id in ('${active}','${removed}','${excluded}')`)).rows[0].n, 3, 'all saved history survives refused deletions');
  await deny(`select remove_workout_programming_assignment('${uuid(65)}',false)`); // unstarted program occurrence
  // Simulate a SECURITY DEFINER caller: table privileges are bypassed, while
  // the actor's auth.uid() remains set. Destructive cascades must still fail.
  await db.exec('reset role');
  await assert.rejects(db.exec(`delete from workouts where id='${workout}'`), /Started workout prescriptions/);
  await assert.rejects(db.exec(`delete from workout_blocks where id='${block}'`), /Started workout prescriptions/);
  await assert.rejects(db.exec(`delete from workout_exercises where id='${exercise}'`), /Started workout prescriptions/);
  await assert.rejects(db.exec(`update workout_exercises set reps='100' where id='${exercise}'`), /Started workout prescriptions/);
  await assert.rejects(db.exec(`delete from workout_assignments where id='${active}'`), /Started assignments/);
  await assert.rejects(db.exec(`update workout_assignments set assigned_date='2026-12-30' where id='${active}'`), /Started assignments/);

  await as(user);
  for (const assignment of [removed, excluded]) {
    await deny(`insert into exercise_set_logs(workout_assignment_id,member_profile_id,exercise_id,set_number,completed) values('${assignment}','${member}','${exercise}',2,true)`);
    await deny(`update exercise_set_logs set reps_completed=99 where workout_assignment_id='${assignment}'`);
    await deny(`update exercise_set_logs set workout_assignment_id='${active}',set_number=3 where workout_assignment_id='${assignment}'`);
    await deny(`delete from exercise_set_logs where workout_assignment_id='${assignment}'`);
  }
  await deny(`select complete_workout_checklist('${uuid(61)}','${member}','${uuid(51)}')`);
  await db.exec(`update exercise_set_logs set reps_completed=5 where workout_assignment_id='${active}';
    insert into exercise_set_logs(workout_assignment_id,member_profile_id,exercise_id,set_number,completed) values('${active}','${member}','${exercise}',2,true);
    delete from exercise_set_logs where workout_assignment_id='${active}' and set_number=2;`);
  assert.equal((await db.query(`select count(*)::integer as n from exercise_set_logs where workout_assignment_id in ('${removed}','${excluded}')`)).rows[0].n, 2, 'read-only history remains visible');
  await db.exec(`insert into habit_logs(member_profile_id,habit_id,log_date,completed,points_earned) values('${member}','${pointsHabit}','2026-12-21',true,5000);`);
  assert.equal((await db.query(`select points_earned from habit_logs where habit_id='${pointsHabit}' and log_date='2026-12-21'`)).rows[0].points_earned, 2);
  await db.exec(`update habit_logs set points_earned=-999 where habit_id='${pointsHabit}' and log_date='2026-12-21'`);
  assert.equal((await db.query(`select points_earned from habit_logs where habit_id='${pointsHabit}' and log_date='2026-12-21'`)).rows[0].points_earned, 2);
  await db.exec(`update habit_logs set completed=false,points_earned=999 where habit_id='${pointsHabit}' and log_date='2026-12-21'`);
  assert.equal((await db.query(`select points_earned from habit_logs where habit_id='${pointsHabit}' and log_date='2026-12-21'`)).rows[0].points_earned, 0);
  await as(foreignUser);
  await deny(`insert into habit_logs(member_profile_id,habit_id,log_date,completed) values('${uuid(32)}','${pointsHabit}','2026-12-21',true)`);
  assert.equal((await db.query(`delete from exercise_set_logs where workout_assignment_id='${removed}' returning id`)).rows.length, 0);

  // Browser draft assembly and normal unstarted removal still work after revokes.
  await as(coach);
  await db.exec(`insert into workouts(id,facility_id,title,created_by) values('${draft}','${facility}','Fresh draft','${coach}');
    insert into workout_blocks(id,workout_id,name) values('${draftBlock}','${draft}','Prep');
    insert into workout_exercises(workout_id,block_id,name,sets,reps) values('${draft}','${draftBlock}','March',1,'10');
    update workouts set title='Edited draft' where id='${draft}';`);
  for (const actor of [otherCoach, foreignCoach, user]) {
    await as(actor);
    await deny(`select delete_workout_draft('${draft}')`);
  }
  await as(coach);
  await db.exec(`insert into workout_assignments(id,workout_id,assigned_by,target_type,target_member_profile_id,assigned_date)
    values('${safeAssignment}','${draft}','${coach}','member','${member}','2026-12-24');`);
  await deny(`select delete_workout_draft('${draft}')`);
  await as(otherCoach); await deny(`select remove_workout_programming_assignment('${safeAssignment}',false)`);
  await as(admin); await db.exec(`select remove_workout_programming_assignment('${safeAssignment}',false)`);
  await as(coach); await db.exec(`select delete_workout_draft('${draft}')`);
  assert.equal((await db.query(`select id from workouts where id='${draft}'`)).rows.length, 0);

  const batchWorkout = uuid(820), batchA = uuid(821), batchB = uuid(822);
  await db.exec(`insert into workouts(id,facility_id,title,created_by) values('${batchWorkout}','${facility}','Bulk draft','${coach}');
    insert into workout_assignments(id,workout_id,assigned_by,target_type,target_member_profile_id,assigned_date)
    values('${batchA}','${batchWorkout}','${coach}','member','${member}','2026-12-25'),
      ('${batchB}','${batchWorkout}','${coach}','member','${member}','2026-12-26');`);
  await deny(`select remove_workout_programming_assignments(array['${batchA}','${active}']::uuid[])`);
  assert.equal((await db.query(`select id from workout_assignments where id='${batchA}'`)).rows.length, 1, 'blocked batch is atomic');
  assert.equal((await db.query(`select remove_workout_programming_assignments(array['${batchA}','${batchB}','${batchA}']::uuid[]) as n`)).rows[0].n, 2);
  await db.exec(`select delete_workout_draft('${batchWorkout}')`);

  const deleteWorkout = uuid(823), deleteAssignment = uuid(824);
  await db.exec(`insert into workouts(id,facility_id,title,created_by) values('${deleteWorkout}','${facility}','Calendar delete','${coach}');
    insert into workout_assignments(id,workout_id,assigned_by,target_type,target_member_profile_id,assigned_date)
    values('${deleteAssignment}','${deleteWorkout}','${coach}','member','${member}','2026-12-27');
    select remove_workout_programming_assignment('${deleteAssignment}',true);`);
  assert.equal((await db.query(`select id from workouts where id='${deleteWorkout}'`)).rows.length, 0, 'safe calendar delete still works');

  // The guarded, SECURITY DEFINER program-edit flow must survive privilege changes.
  await db.exec(`select save_workout_program('${uuid(81)}','${facility}','After hardening','',1,
    '[{"id":"${uuid(82)}","source_workout_id":"${uuid(41)}","week_number":1,"day_of_week":1,"item_order":0}]'::jsonb)`);
  const override = uuid(825);
  await db.exec(`insert into workouts(id,facility_id,title,created_by,workout_kind) values('${override}','${facility}','New occurrence','${coach}','assignment_snapshot');
    select replace_workout_programming_assignment('${uuid(65)}','${override}');`);
  assert.equal((await db.query(`select workout_id from workout_assignments where id='${uuid(65)}'`)).rows[0].workout_id, override, 'guarded group occurrence editing still works');
  await db.exec("reset role; set role anon");
  await deny(`select delete_workout_draft('${workout}')`);
  await db.exec('reset role');
  console.log('Database hardening: authenticated direct mutations denied, removed history immutable, normal drafts/programs preserved, and forged habit scores normalized.');
}
