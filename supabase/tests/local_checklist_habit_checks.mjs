// Optional local PostgreSQL runtime; no production connection is used.
// Install @electric-sql/pglite in a temporary folder and pass its entry URL
// through PGLITE_MODULE when it is not on the normal Node module path.
const {PGlite} = await import(process.env.PGLITE_MODULE || '@electric-sql/pglite');
import fs from 'node:fs';
import assert from 'node:assert/strict';
const root = new URL('../../', import.meta.url).pathname;
const db=new PGlite();
await db.exec(`create schema auth; create schema app_private; create role authenticated; create role anon;
create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
grant usage on schema public,auth,app_private to authenticated;grant execute on function auth.uid() to authenticated;`);
const baseline=fs.readFileSync(root+'supabase/migrations/20260816221135_initial_verified_baseline.sql','utf8');
// Use original schema table definitions; add later fields used by current functions.
for(const name of ['facilities','profiles','facility_members','member_profiles','groups','group_members','habits','habit_logs','workouts','workout_blocks','workout_exercises','workout_assignments','exercise_set_logs']) {
 const re=new RegExp('create table '+name+' \\([\\s\\S]*?\\n\\);'); const match=baseline.match(re);assert.ok(match,name);await db.exec(match[0]);
}
await db.exec(`alter table facilities add column status text default 'active';
alter table workout_assignments add column calendar_removed_at timestamptz;
alter table workouts add column workout_kind text default 'saved', add column source_workout_id uuid;
alter table workout_exercises add column exercise_template_id uuid, add column is_unilateral boolean default false;
create table exercise_templates(id uuid primary key default gen_random_uuid(),facility_id uuid references facilities(id),name text,active boolean default true,input_type text,description text,video_url text,created_by uuid,equipment text,category text, unique(facility_id,name));
create table app_private.ai_program_imports(profile_id uuid,import_id uuid,payload_hash text,program_id uuid);
create table app_private.platform_owners(profile_id uuid primary key,active boolean default true);
create function app_private.is_platform_owner() returns boolean language sql stable security definer as $$select exists(select 1 from app_private.platform_owners where profile_id=auth.uid() and active)$$;
`);
for(const name of ['is_approved_facility_member','is_facility_coach','is_facility_admin','owns_member_profile','member_profile_facility_id','can_view_member_profile','is_group_member','can_view_workout_assignment']) {
 const start=baseline.indexOf('create or replace function app_private.'+name+'(');const end=baseline.indexOf('$$;',start)+3;assert.ok(start>0);await db.exec(baseline.slice(start,end));
}
await db.exec(`alter table exercise_set_logs enable row level security;
create policy log_read on exercise_set_logs for select to authenticated using(app_private.can_view_member_profile(member_profile_id));
grant select on exercise_set_logs to authenticated;`);
await db.exec('alter table exercise_templates enable row level security; grant select,insert,update,delete on exercise_templates to authenticated; grant select on facility_members to authenticated;');
for(const action of ['read','insert','update','delete']) {
 const start=baseline.indexOf('create policy "exercise_templates coaches can '+action+' facility templates"');
 assert.ok(start>0);const end=baseline.indexOf(';',start)+1;await db.exec(baseline.slice(start,end));
}
const programs=fs.readFileSync(root+'supabase/migrations/20261108170000_add_workout_programs.sql','utf8');
for(const name of ['workout_programs','workout_program_items','workout_program_launches','workout_program_launch_workouts']) {
 const start=programs.indexOf('create table if not exists public.'+name+' (');const end=programs.indexOf('\n);',start)+3;await db.exec(programs.slice(start,end));
}
await db.exec('alter table workout_program_launch_workouts add column assignment_id uuid references workout_assignments(id), add column assigned_date date');
// Compile the actual latest lifecycle functions before upgrading their activity reads.
const definitions=new Map();
for(const filename of fs.readdirSync(root+'supabase/migrations').filter(name=>name.endsWith('.sql') && name<'20261214').sort()) {
 const source=fs.readFileSync(root+'supabase/migrations/'+filename,'utf8');
 for(const match of source.matchAll(/create(?: or replace)? function\s+([\w.]+)\s*\(/gi)) {
  const end=source.indexOf('$$;',match.index);if(end>0)definitions.set(match[1],source.slice(match.index,end+3));
 }
}
for(const name of ['app_private.can_assign_workout', 'public.save_workout_program','public.remove_workout_programming_assignment','public.get_workout_programming_action_states','public.remove_workout_programming_assignments','public.replace_workout_programming_assignment','public.replace_workout_program_item_source','public.get_program_schedule_edit_summary','public.edit_program_launch_schedule']) await db.exec(definitions.get(name));
await db.exec(fs.readFileSync(root+'supabase/migrations/20261214120000_checklist_workout_blocks.sql','utf8'));
await db.exec(fs.readFileSync(root+'supabase/migrations/20261214130000_platform_habit_controls.sql','utf8'));
const uuid=n=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const f1=uuid(1), f2=uuid(2), user1=uuid(11), user2=uuid(12), owner=uuid(13), member1=uuid(31), member2=uuid(32), w1=uuid(41), w2=uuid(42), b1=uuid(51), b2=uuid(52), a1=uuid(61), a2=uuid(62), group=uuid(71);
for(const [f,u,m,w,b,a,n] of [[f1,user1,member1,w1,b1,a1,1],[f2,user2,member2,w2,b2,a2,2]]) {
 await db.exec(`insert into facilities(id,name,slug) values('${f}','Facility ${n}','facility-${n}');
 insert into profiles(id,email,full_name) values('${u}','user${n}@example.test','Member ${n}');
 insert into facility_members(id,facility_id,profile_id,role,status) values('${uuid(20+n)}','${f}','${u}','athlete','approved');
 insert into member_profiles(id,facility_member_id,member_type) values('${m}','${uuid(20+n)}','athlete');
 insert into workouts(id,facility_id,title) values('${w}','${f}','Checklist workout');
 insert into workout_blocks(id,workout_id,name,completion_mode,checklist_rounds) values('${b}','${w}','Preparation','checklist',2);
 insert into workout_exercises(workout_id,block_id,name,sets,reps) values('${w}','${b}','March',1,'30 sec');
 insert into workout_assignments(id,workout_id,target_type,target_member_profile_id,assigned_date) values('${a}','${w}','member','${m}','2026-12-14');`);
}
await db.exec(`insert into profiles(id,email,full_name) values('${owner}','owner@example.test','Owner');insert into app_private.platform_owners values('${owner}',true);`);
async function as(user){await db.exec(`reset role;set role authenticated;select set_config('request.jwt.claim.sub','${user}',false);`);}
async function deny(sql){await assert.rejects(db.exec(sql));}
for(const [index,facility] of [[14,f1],[15,f2]]) {
 const coach=uuid(index);await db.exec(`insert into profiles(id,email,full_name) values('${coach}','coach${index}@example.test','Coach');insert into facility_members(facility_id,profile_id,role,status) values('${facility}','${coach}','coach','approved');insert into exercise_templates(facility_id,name,input_type) values('${facility}','Private ${index}','weight_reps');`);
}
await as(uuid(14));
assert.equal((await db.query('select * from exercise_templates')).rows.length,1,'facility A coach cannot read B library');
await deny(`insert into exercise_templates(facility_id,name) values('${f2}','Cross facility')`);
assert.equal((await db.query(`update exercise_templates set name='Forbidden' where facility_id='${f2}' returning id`)).rows.length,0,'cross-facility update denied');
await db.exec(`insert into exercise_templates(facility_id,name,created_by) values('${f1}','Allowed own exercise','${uuid(14)}')`);
await db.exec('reset role');
await db.exec(`update workouts set created_by='${uuid(14)}' where id='${w1}'`);
await as(uuid(14));

await as(uuid(15));assert.equal((await db.query('select * from exercise_templates')).rows.length,1,'facility B has its own separate catalog');
await as(user1);
await db.exec(`select complete_workout_checklist('${a1}','${member1}','${b1}');select complete_workout_checklist('${a1}','${member1}','${b1}');`);
assert.equal((await db.query('select * from workout_activity_logs')).rows.length,1,'one persisted activity, idempotent retry');
assert.equal((await db.query('select * from exercise_set_logs')).rows.length,0,'no per-exercise results fabricated');
await deny(`select complete_workout_checklist('${a2}','${member2}','${b2}')`);
await deny(`select complete_workout_checklist('${a1}','${member1}','${b2}')`);
await deny(`select complete_workout_checklist('${a2}','${member1}','${b2}')`);
await deny(`insert into workout_block_completions(workout_assignment_id,member_profile_id,block_id) values('${a1}','${member1}','${b1}')`);
await deny(`select get_platform_facility_habits('${f1}')`);
await deny(`select save_platform_facility_habit('${f1}',null,'Sleep','Description',true)`);
await db.exec('reset role');
await db.exec(`insert into workouts(id,facility_id,title,created_by) values('${uuid(99)}','${f1}','Replacement','${uuid(14)}')`);
await as(uuid(14));
await assert.rejects(db.exec(`select public.replace_workout_programming_assignment('${a1}','${uuid(99)}')`),/Started workouts cannot be edited/,'checklist-only activity freezes an occurrence');
await as(user2);assert.equal((await db.query('select * from workout_activity_logs')).rows.length,0,'foreign member cannot read completion');
await db.exec(`select complete_workout_checklist('${a2}','${member2}','${b2}')`);
assert.equal((await db.query('select * from workout_activity_logs')).rows.length,1);
await as(owner);
const habit=(await db.query(`select save_platform_facility_habit('${f1}',null,'Sleep','Eight hours',true) as id`)).rows[0].id;
await deny(`select save_platform_facility_habit('${f2}','${habit}','Wrong facility','',true)`);
await db.exec(`select save_platform_facility_habit('${f1}','${habit}','Recovery sleep','Updated',false)`);
assert.equal((await db.query(`select * from get_platform_facility_habits('${f1}')`)).rows[0].active,false);
assert.equal((await db.query(`select * from get_platform_facility_habits('${f2}')`)).rows.length,0);
await db.exec('reset role');
const clone=(await db.query(`select app_private.clone_workout_for_program('${w1}','${user1}') as id`)).rows[0].id;
assert.equal((await db.query(`select completion_mode,checklist_rounds from workout_blocks where workout_id='${clone}'`)).rows[0].checklist_rounds,2);
await db.exec(`select app_private.refresh_program_workout('${clone}','${w1}')`);
assert.equal((await db.query(`select completion_mode from workout_blocks where workout_id='${clone}'`)).rows[0].completion_mode,'checklist');
console.log('Migrations executed: completion/idempotency, zero synthetic set results, two-facility denied access, owner-only habit controls and clone/refresh preservation passed.');
// Member-only unassignment must never delete a shared program assignment.
await db.exec(fs.readFileSync(root+'supabase/migrations/20261218120000_member_workout_exclusions.sql','utf8'));
await db.exec('reset role');
const member3=uuid(33), user3=uuid(16), groupAssignment=uuid(63), program=uuid(81), item=uuid(82), launch=uuid(83);
await db.exec(`insert into profiles(id,email,full_name) values('${user3}','third@example.test','Third member');
insert into facility_members(id,facility_id,profile_id,role,status) values('${uuid(23)}','${f1}','${user3}','athlete','approved');
insert into member_profiles(id,facility_member_id,member_type) values('${member3}','${uuid(23)}','athlete');
insert into groups(id,facility_id,name,member_type) values('${group}','${f1}','Shared group','athlete');
insert into group_members(group_id,member_profile_id) values('${group}','${member1}'),('${group}','${member3}');
insert into workout_assignments(id,workout_id,target_type,target_group_id,assigned_date) values('${groupAssignment}','${w1}','group','${group}','2026-12-21');
insert into workout_programs(id,facility_id,name,created_by) values('${program}','${f1}','Shared program','${uuid(14)}');
insert into workout_program_items(id,program_id,source_workout_id,week_number,day_of_week,item_order) values('${item}','${program}','${w1}',1,1,1);
insert into workout_program_launches(id,program_id,facility_id,target_type,target_group_id,start_date,assigned_by) values('${launch}','${program}','${f1}','group','${group}','2026-12-21','${uuid(14)}');
insert into workout_program_launch_workouts(launch_id,program_item_id,workout_id,assigned_date,assignment_id) values('${launch}','${item}','${w1}','2026-12-21','${groupAssignment}');`);
await as(user1);await deny(`select unassign_member_workout_occurrences('${member1}',array['${groupAssignment}']::uuid[])`);
await as(uuid(15));await deny(`select unassign_member_workout_occurrences('${member1}',array['${groupAssignment}']::uuid[])`);
await as(uuid(14));
await deny(`select unassign_member_workout_occurrences('${member1}',array['${a1}']::uuid[])`); // started checklist preserved
await deny(`select unassign_member_workout_occurrences('${member2}',array['${groupAssignment}']::uuid[])`);
await deny(`select unassign_member_workout_occurrences('${member1}',array['${groupAssignment}','${uuid(999)}']::uuid[])`);
assert.equal((await db.query('select * from workout_assignment_exclusions')).rows.length,0,'failed batch rolls back all exceptions');
// Every started session must be named in one response; safe sessions stay assigned.
await db.exec('reset role');
await db.exec(`insert into workout_assignments(id,workout_id,target_type,target_member_profile_id,assigned_date) values('${uuid(64)}','${w1}','member','${member1}','2026-12-22');`);
await as(user1);await db.exec(`select complete_workout_checklist('${uuid(64)}','${member1}','${b1}')`);
await as(uuid(14));
await assert.rejects(db.exec(`select unassign_member_workout_occurrences('${member1}',array['${a1}','${uuid(64)}','${groupAssignment}']::uuid[])`),error => {
 assert.match(error.message,/Nothing was removed/);
 assert.match(error.message,/Checklist workout — Dec 14, 2026/);
 assert.match(error.message,/Checklist workout — Dec 22, 2026/);
 assert.equal((error.message.match(/this member has saved activity/g)||[]).length,2);
 assert.match(error.message,/Deselect the blocked workouts/);
 return true;
});
assert.equal((await db.query('select * from workout_assignment_exclusions')).rows.length,0,'multi-blocker report does not remove safe sessions');
await assert.rejects(db.exec(`select unassign_member_workout_occurrences('${member1}',array['${a1}']::uuid[])`),error=>error.hint==='force_unassign_started');
await as(user1);await deny(`select unassign_member_workout_occurrences('${member1}',array['${a1}']::uuid[],true)`);
await as(uuid(15));await deny(`select unassign_member_workout_occurrences('${member1}',array['${a1}']::uuid[],true)`);
await as(uuid(14));await db.exec(`select unassign_member_workout_occurrences('${member1}',array['${a1}']::uuid[],true)`);
assert.equal((await db.query(`select * from workout_activity_logs where workout_assignment_id='${a1}'`)).rows.length,1,'force retains saved history');


await db.exec(`select unassign_member_workout_occurrences('${member1}',array['${groupAssignment}']::uuid[]);
select unassign_member_workout_occurrences('${member1}',array['${groupAssignment}']::uuid[]);`);
assert.equal((await db.query('select * from workout_assignment_exclusions')).rows.length,2,'repeat request is idempotent');
await as(user1);
assert.equal((await db.query('select * from workout_assignment_exclusions')).rows.length,2,'member can read their exception');
await deny(`select complete_workout_checklist('${groupAssignment}','${member1}','${b1}')`);
await deny(`insert into workout_assignment_exclusions(workout_assignment_id,member_profile_id,removed_by) values('${a1}','${member1}','${user1}')`);
await as(user3);
assert.equal((await db.query('select * from workout_assignment_exclusions')).rows.length,0,'other member cannot read private exceptions');
await db.exec(`select complete_workout_checklist('${groupAssignment}','${member3}','${b1}')`);
await db.exec('reset role');
assert.equal((await db.query(`select * from workout_assignments where id='${groupAssignment}'`)).rows.length,1,'shared assignment stays');
assert.equal((await db.query(`select * from workout_program_launch_workouts where assignment_id='${groupAssignment}'`)).rows.length,1,'program link stays');
await deny(`insert into exercise_set_logs(workout_assignment_id,member_profile_id,exercise_id,set_number,completed) select '${groupAssignment}','${member1}',id,1,true from workout_exercises where block_id='${b1}' limit 1`);
assert.equal((await db.query(`select * from workout_activity_logs where workout_assignment_id='${a1}'`)).rows.length,1,'earlier saved history stays');
console.log('Member unassignment: group/program preserved, other member completion allowed, stale writes denied, started history protected, atomic batches and facility/RLS boundaries passed.');
await db.exec(fs.readFileSync(root+'supabase/migrations/20261219210000_calendar_occurrence_overrides.sql','utf8'));
await db.exec(definitions.get('app_private.enforce_workout_assignment_ownership'));
await db.exec(`create trigger test_assignment_ownership before insert or update or delete on public.workout_assignments for each row execute function app_private.enforce_workout_assignment_ownership();
grant select on workouts,workout_assignments,workout_program_items,workout_program_launch_workouts,workout_blocks to authenticated;`);
await db.exec('reset role');
const group2=uuid(72), editAssignment=uuid(65), editLaunch=uuid(85), replacement=uuid(99), replacementBlock=uuid(156), outsider=uuid(17), admin=uuid(18), adminDraft=uuid(100);
const futureMonday=(await db.query(`select date_trunc('week',current_date+interval '14 days')::date::text as value`)).rows[0].value;
await db.exec(`select set_config('request.jwt.claim.sub','',false)`);
const editOriginal=(await db.query(`select app_private.clone_workout_for_program('${w1}','${uuid(14)}') as id`)).rows[0].id;
await db.exec(`select set_config('request.jwt.claim.sub','',false);
insert into groups(id,facility_id,name,member_type) values('${group2}','${f1}','Other group','athlete');
insert into group_members(group_id,member_profile_id) values('${group2}','${member1}'),('${group2}','${member3}');
insert into workout_assignments(id,workout_id,target_type,target_group_id,assigned_date) values('${editAssignment}','${editOriginal}','group','${group2}','${futureMonday}');
insert into workout_program_launches(id,program_id,facility_id,target_type,target_group_id,start_date,assigned_by) values('${editLaunch}','${program}','${f1}','group','${group2}','${futureMonday}','${uuid(14)}');
insert into workout_program_launch_workouts(launch_id,program_item_id,workout_id,assigned_date,assignment_id) values('${editLaunch}','${item}','${editOriginal}','${futureMonday}','${editAssignment}');
insert into workout_blocks(id,workout_id,name,completion_mode,checklist_rounds) values('${replacementBlock}','${replacement}','Custom prep','checklist',3);
insert into workout_exercises(workout_id,block_id,name,sets,reps) values('${replacement}','${replacementBlock}','Custom march',1,'15 sec');
insert into profiles(id,email,full_name) values('${outsider}','other-coach@example.test','Other coach'),('${admin}','admin@example.test','Admin');
insert into facility_members(facility_id,profile_id,role,status) values('${f1}','${outsider}','coach','approved'),('${f1}','${admin}','admin','approved');
insert into workouts(id,facility_id,title,created_by,workout_kind) values('${adminDraft}','${f1}','Admin edit','${admin}','assignment_snapshot');`);
await as(outsider);await deny(`select replace_workout_programming_assignment('${editAssignment}','${replacement}')`);
await as(uuid(15));await deny(`select replace_workout_programming_assignment('${editAssignment}','${replacement}')`);
await as(uuid(14));
assert.equal((await db.query(`select can_edit from get_workout_programming_action_states(array['${editAssignment}']::uuid[])`)).rows[0].can_edit,true,'unstarted linked program session exposes edit');
await deny(`select replace_workout_programming_assignment('${a1}','${replacement}')`);
await assert.rejects(db.exec(`select replace_workout_programming_assignment('${groupAssignment}','${replacement}')`),/Started workouts cannot be edited/,'another group member’s checklist activity protects the group occurrence');
await deny(`select replace_workout_programming_assignment('${editAssignment}','${w1}')`);
await deny(`select replace_workout_programming_assignment('${editAssignment}','${w2}')`);
await db.exec(`select replace_workout_programming_assignment('${editAssignment}','${replacement}')`);
assert.equal((await db.query(`select workout_id,target_group_id from workout_assignments where id='${editAssignment}'`)).rows[0].target_group_id,group2,'same group assignment serves the whole group');
assert.equal((await db.query(`select workout_id,calendar_override from workout_program_launch_workouts where assignment_id='${editAssignment}'`)).rows[0].calendar_override,true);
assert.equal((await db.query(`select workout_id from workout_assignments where id='${groupAssignment}'`)).rows[0].workout_id,w1,'other group remains unchanged');
assert.equal((await db.query(`select source_workout_id from workout_program_items where id='${item}'`)).rows[0].source_workout_id,w1,'reusable template remains unchanged');
await deny(`select app_private.refresh_program_workout('${replacement}','${w1}')`);
await db.exec('reset role');
await db.exec(`select app_private.refresh_program_workout('${replacement}','${w1}')`);
assert.equal((await db.query(`select checklist_rounds from workout_blocks where workout_id='${replacement}'`)).rows[0].checklist_rounds,3,'later program refresh preserves the custom prescription');
await as(uuid(14));
await db.exec(`select save_workout_program('${program}','${f1}','Updated program','',1,'[{"id":"${item}","source_workout_id":"${w1}","week_number":1,"day_of_week":1,"item_order":0}]'::jsonb)`);
assert.equal((await db.query(`select title from workouts where id='${replacement}'`)).rows[0].title,'Replacement','saving program does not overwrite override');
await as(admin);await db.exec(`select replace_workout_programming_assignment('${editAssignment}','${adminDraft}')`);
const adminSnapshot=(await db.query(`select workout_id from workout_assignments where id='${editAssignment}'`)).rows[0].workout_id;
assert.equal((await db.query(`select created_by from workouts where id='${adminSnapshot}'`)).rows[0].created_by,uuid(14),'admin edit preserves program snapshot ownership');
await as(uuid(14));await db.exec(`select save_workout_program('${program}','${f1}','Updated again','',1,'[{"id":"${item}","source_workout_id":"${w1}","week_number":1,"day_of_week":1,"item_order":0}]'::jsonb)`);
assert.equal((await db.query(`select title from workouts where id='${adminSnapshot}'`)).rows[0].title,'Admin edit');
// Copying uses the existing facility-authorized RPC, even for another coach's started source.
await db.exec('reset role');
await db.exec(definitions.get('public.copy_workout_programming_assignments'));
await as(outsider);
await deny(`select copy_workout_programming_assignments(array['${groupAssignment}']::uuid[],'2026-12-21','[{"target_type":"group","target_id":"${group2}","destination_start":"${futureMonday}"}]'::jsonb)`);
const copyDate=(await db.query(`select ('${futureMonday}'::date+1)::text as value`)).rows[0].value;
const copied=(await db.query(`select copy_workout_programming_assignments(array['${groupAssignment}']::uuid[],'2026-12-21','[{"target_type":"group","target_id":"${group2}","destination_start":"${copyDate}"}]'::jsonb) as value`)).rows[0].value;
assert.equal(copied.copied_count,1,'another same-facility coach can copy a started program workout');
await deny(`select copy_workout_programming_assignments(array['${a2}']::uuid[],'2026-12-14','[{"target_type":"group","target_id":"${group2}","destination_start":"${copyDate}"}]'::jsonb)`);
assert.equal((await db.query(`select count(*)::integer as n from workout_activity_logs where workout_assignment_id in (select id from workout_assignments where target_group_id='${group2}' and assigned_date='${copyDate}')`)).rows[0].n,0,'copies contain no member results');
console.log('Calendar program overrides: group-only editing, template/other-group preservation, refresh survival, owner/admin permissions and started/checklist protection passed.');
await import('./local_workout_protection_checks.mjs').then(module => module.checkWorkoutProtections({ db, root, baseline, definitions, uuid, as, deny }));
await db.close();
