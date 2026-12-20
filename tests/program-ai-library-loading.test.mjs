import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const page=fs.readFileSync('coach-programming.html','utf8');
assert.ok(page.indexOf('workouts/exercise-library.js')>page.indexOf('workouts/data.js'));
assert.ok(page.indexOf('workouts/exercise-library.js')<page.indexOf('workouts/programming-page.js'));
const templates=[{id:'verified-row',name:'Single-Arm Row',facility_id:'facility',active:true}];
let query; let restored; let fail=false;const messages=[];
const context=vm.createContext({
 document:{addEventListener(){},getElementById(){return null;}},console:{error(){}},
 window:{initializeAIWorkoutDraft(){restored=context.exerciseTemplates;},AppFeedback:null},
 workoutCoachAccess:null,availableGroups:[],availableMembers:[],availableGroupMemberships:[],exerciseTemplates:[],exerciseLibraryAvailable:false,
 requireCoachOrAdmin:async()=>({membership:{facility_id:'facility'}}),showWorkoutMessage:(...args)=>messages.push(args),
 loadGroups:async()=>[],loadAssignableMembers:async()=>[],loadAssignableGroupMemberships:async()=>[],
 getProgrammingPreferences:()=>({}),renderProgrammingScopeOptions(){},loadRecentWorkouts:async()=>{},loadWorkoutPrograms:async()=>{},
 db:{from(table){query={table,filters:[]};return {select(){return this;},eq(key,value){query.filters.push([key,value]);return this;},order(){return this;},range:async()=>fail?{error:{message:'Library unavailable'}}:{data:templates}};}}
});
vm.runInContext(fs.readFileSync('js/coach/workouts/exercise-library.js','utf8'),context);
vm.runInContext(fs.readFileSync('js/coach/workouts/programming-page.js','utf8'),context);
await context.initCoachProgrammingPage();
assert.equal(query.table,'exercise_templates');assert.deepEqual(query.filters,[['facility_id','facility'],['active',true]]);
assert.equal(restored[0].id,'verified-row','actual page bootstrap loads library before rendering draft searches');
restored=null; fail=true;await context.initCoachProgrammingPage();
assert.equal(restored,null,'failed library loading must not render an empty list as an available library');
assert.equal(messages.at(-1)[1],true);
console.log('Program page loads the active facility library before AI draft initialization and reports load failures');
