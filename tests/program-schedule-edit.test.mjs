import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';
const source=await readFile('js/coach/workouts/programs.js','utf8');
const calendar=await readFile('js/coach/workouts/programming-calendar.js','utf8');
let calls=[],confirmed=false,warning='',message='',refresh=0;
const controls={
 '[data-edit-launch-type]':{value:'member'},
 '[data-edit-launch-target]':{value:'member-2',selectedOptions:[{textContent:'New Member'}]},
 '[data-edit-launch-date]':{value:'2026-12-16'},
 '[data-launch-edit-message]':{}
};
const buttons=[{disabled:false},{disabled:false}];
const context=vm.createContext({
 document:{},workoutCoachAccess:{membership:{facility_id:'facility'}},
 window:{confirm(text){warning=text;return confirmed;},AppFeedback:{show(element,text){message=text;}},RipCityAccess:{}},
 db:{async rpc(name,args){calls.push({name,args});return name==='get_program_schedule_edit_summary'?{data:{workouts:5,with_activity:2}}:{};}},
 loadRecentWorkouts:async()=>refresh++,loadWorkoutPrograms:async()=>refresh++,renderProgrammingCalendar(){refresh++;},showProgramsMessage(text){message=text;},
 formatDisplayDate:value=>value
});
vm.runInContext(calendar.slice(calendar.indexOf('function parseProgrammingDate'),calendar.indexOf('function getProgrammingMonthStart')),context);
vm.runInContext(source.slice(source.indexOf('async function saveProgramSchedule'),source.indexOf('// Use local calendar arithmetic')),context);
const editor={querySelector:selector=>controls[selector],querySelectorAll:()=>buttons};
const launch={id:'launch',start_date:'2026-12-07'};
await context.saveProgramSchedule(launch,editor,false);
assert.equal(calls.length,1,'cancel never changes the database');
assert.match(warning,/2 workouts already have saved activity/);
assert.ok(buttons.every(button=>!button.disabled));
calls=[];confirmed=true;
await context.saveProgramSchedule(launch,editor,false);
assert.equal(calls[1].name,'edit_program_launch_schedule');
assert.equal(calls[1].args.check_start_date,'2026-12-14','Wednesday chooses its Monday');
assert.equal(calls[1].args.check_expected_activity,2);
assert.equal(calls[1].args.check_target_id,'member-2');
assert.equal(refresh,3,'library, launches and calendar refresh after saving');
calls=[];
await context.saveProgramSchedule(launch,editor,true);
assert.equal(calls[1].args.check_remove,true);
assert.match(warning,/Saved results will be preserved in history/);
assert.match(message,/removed from the calendar/);
calls=[];controls['[data-edit-launch-target]'].value='';
await context.saveProgramSchedule(launch,editor,false);
assert.equal(calls.length,0);assert.match(message,/Choose a recipient/);
const migration=await readFile('supabase/migrations/20261204120000_edit_program_launch_schedules.sql','utf8');
assert.match(migration,/is_facility_coach/);assert.match(migration,/is_facility_admin/);
assert.match(migration,/check_expected_activity is distinct from activity/);
assert.match(migration,/pg_advisory_xact_lock/);
assert.match(migration,/for update of wa/);
assert.doesNotMatch(migration,/delete from public.exercise_set_logs/i);
const data=await readFile('js/shared/workout-data.js','utf8');
const utility=vm.createContext({window:{}});vm.runInContext(data,utility);
const rows=utility.window.RipCityWorkoutData.dedupeAssignmentsByWorkoutDate([
 {id:'active',workout_id:'workout',assigned_date:'2026-12-07',target_type:'member'},
 {id:'old',workout_id:'workout',assigned_date:'2026-12-07',target_type:'member',calendar_removed_at:'2026-12-01'}
]);
assert.equal(rows.length,2,'retained history cannot suppress the active calendar assignment');
console.log('Program schedule confirmation, cancellation, target validation and retained history checks passed');
