import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

const source = await readFile('js/shared/workout-data.js', 'utf8');
const ids = Array.from({length:205}, (_, i) => `assignment-${i}`);
const records = ids.flatMap(workout_assignment_id => Array.from({length:3}, (_, i) => ({
  id:`${workout_assignment_id}-log-${i}`, workout_assignment_id, member_profile_id:'member', completed:false
})));
const requests = [];
const context = vm.createContext({window:{}, db:{
  from(table) {
    assert.equal(table,'workout_activity_logs');
    const request = { ids:[], member:null };
    return {
      select(){return this;}, in(column, batch){assert.equal(column,'workout_assignment_id');request.ids=batch;return this;},
      eq(column,value){assert.equal(column,'member_profile_id');request.member=value;return this;},
      order(column){assert.equal(column,'id');return this;},
      async range(start,end){requests.push({...request,start,end});return {data:records.filter(row=>request.ids.includes(row.workout_assignment_id) && row.member_profile_id===request.member).slice(start,end+1),error:null};}
    };
  },
  async rpc(name, args){assert.equal(name,'get_workout_attributions');assert.ok(args.check_assignment_ids.length<=100);return {data:args.check_assignment_ids.map(assignment_id=>({assignment_id,workout_creator_name:assignment_id})),error:null};}
}});
vm.runInContext(source,context);
const helpers=context.window.RipCityWorkoutData;
const result=await helpers.loadSetLogsForAssignments([...ids,ids[0]],'member');
assert.equal(result.length,615,'all log pages and assignment batches are loaded without duplicates');
assert.ok(requests.every(request=>request.ids.length<=100 && request.member==='member'));
assert.ok(requests.some(request=>request.start===200),'continues beyond the first response page');
assert.equal((await helpers.loadSetLogsForAssignments([])).length,0);
const attributed=await helpers.loadAssignmentAttributions(ids.map(id=>({id})));
assert.equal(attributed.length,205);
assert.equal(attributed[204].attribution.workout_creator_name,ids[204]);
await assert.rejects(helpers.loadAllRows(()=>({range:async()=>({error:new Error('offline')})})),/offline/);
const summary=helpers.summarizeSetLogs([records[0]],{workout_blocks:[{workout_exercises:[{sets:2}]}]});
assert.equal(summary.hasActivity,true);
assert.equal(summary.completedSets,0);
assert.equal(summary.isComplete,false);
assert.equal(helpers.summarizeSetLogs([],{}).hasActivity,false);

const coachSource=await readFile('js/coach/coach-dashboard.js','utf8');
const coach=vm.createContext({document:{addEventListener(){}},window:{}});
vm.runInContext(coachSource,coach);
assert.equal(coach.getMemberCompletionStatus({summary}),'in_progress');
const memberSource=await readFile('js/member/member-dashboard.js','utf8');
const statusSource=memberSource.slice(memberSource.indexOf('function getWorkoutCalendarStatus('),memberSource.indexOf('function formatCalendarAriaLabel('));
vm.runInContext(statusSource,coach);
assert.equal(coach.getWorkoutCalendarStatus(summary,true,false),'In Progress');
assert.equal(coach.getWorkoutCalendarStatus({...summary,isComplete:true},true,false),'Complete');
assert.equal(coach.getWorkoutCalendarStatus({completedSets:0},true,false),'Scheduled');
console.log('Workout activity, batched attribution and paginated log regression checks passed');

// Exercise the coach loader with more assignments than its former 300-row cap.
const assignments=Array.from({length:451},(_,index)=>({
  id:`row-${index}`, assigned_date:'2026-11-23', workout:{facility_id:index===0?'other-facility':'facility'}
}));
const assignmentRequests=[];
coach.window.RipCityWorkoutData=helpers;
coach.db={from(table){
  assert.equal(table,'workout_assignments');
  const query={};
  return {
    select(value){assert.match(value,/workout:workouts!inner/);return this;},
    is(column,value){assert.equal(column,'calendar_removed_at');assert.equal(value,null);return this;},
    eq(key,value){query[key]=value;return this;},
    gte(key,value){query["from:"+key]=value;return this;},lte(key,value){query["to:"+key]=value;return this;},order(){return this;},
    async range(start,end){assignmentRequests.push({...query,start});return {data:assignments.filter(row=>row.workout.facility_id===query['workout.facility_id']).slice(start,end+1),error:null};}
  };
}};
vm.runInContext('getWorkoutReviewHistoryStartString=()=>"2026-09-01"; getEndOfWeekString=()=>"2026-11-29";',coach);
const coachAssignments=await coach.loadRecentWorkoutAssignmentsForCoach('facility');
assert.equal(coachAssignments.length,450,'coach review keeps assignments after row 300');
assert.ok(assignmentRequests.every(request=>request['workout.facility_id']==='facility'),'every page scopes the facility at the server');
assert.equal(coach.getMemberCompletionStatus({summary:{...summary,isComplete:true}}),'complete');

assert.ok(assignmentRequests.every(request => request['from:assigned_date'] === '2026-09-01' && request['to:assigned_date'] === '2026-11-29'), 'blank date retains recent-history bounds');
assignmentRequests.length = 0;
await coach.loadRecentWorkoutAssignmentsForCoach('facility', '2026-01-12');
assert.ok(assignmentRequests.length > 0);
assert.ok(assignmentRequests.every(request => request['from:assigned_date'] === '2026-01-12' && request['to:assigned_date'] === '2026-01-12'), 'a chosen date loads that exact day outside the recent window');
