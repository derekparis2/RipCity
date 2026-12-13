import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const logs=[];let row;const fields=new Map();
const document={addEventListener(){},getElementById:()=>null,querySelector:()=>({querySelector:()=>row}),querySelectorAll:()=>[]};
const window={addEventListener(){},RipCityUI:{attr:value=>String(value??''),text:value=>String(value??'')},clearTimeout(){},setTimeout(){},logs};
const context=vm.createContext({document,window,Map,URL,db:{from:()=>({upsert:async log=>{const old=logs.findIndex(saved=>saved.exercise_id===log.exercise_id&&saved.set_number===log.set_number);if(old>=0)logs[old]=log;else logs.push(log);return {error:null};}})}});
for(const part of ['core','render',''])vm.runInContext(fs.readFileSync(`js/member/workout-session${part?'-'+part:''}.js`,'utf8'),context);
vm.runInContext("workoutAssignment={id:'workout',workout:{}};workoutMemberProfile={id:'member'};loadExistingSetLogs=async()=>window.logs;goToSessionStep=index=>{window.nextStep=index;};",context);
const exercise={id:'squat',input_type:'weight_reps',sets:4,reps:'6/side'};
const weightFrom=html=>html.match(/class="set-weight-input"[^>]*value="([^"]*)"/)?.[1];
function setRow(setNumber,weight){
 fields.clear();for(const [selector,value] of [['.set-weight-input',String(weight)],['.set-reps-input','6']])fields.set(selector,{value,checkValidity:()=>true,reportValidity(){},focus(){}});
 row={dataset:{exerciseId:exercise.id,setNumber:String(setNumber),inputType:'weight_reps'},querySelector:selector=>fields.get(selector)||null,querySelectorAll:()=>[...fields.values()]};
}
assert.equal(weightFrom(context.renderInputsForExerciseType(exercise,null,1)),'0','first set defaults to bodyweight zero');
setRow(1,225);await context.saveCurrentSetAndGoToStep(1);
assert.equal(weightFrom(context.renderInputsForExerciseType(exercise,null,2)),'225');
setRow(2,235);await context.saveCurrentSetAndGoToStep(2);
assert.equal(weightFrom(context.renderInputsForExerciseType(exercise,null,3)),'235','latest changed weight carries forward');
assert.equal(weightFrom(context.renderInputsForExerciseType(exercise,{weight:185,reps_completed:6},3)),'185','current set actual result takes precedence');
setRow(3,0);await context.saveCurrentSetAndGoToStep(3);
assert.equal(weightFrom(context.renderInputsForExerciseType(exercise,null,4)),'0','bodyweight zero carries forward');
assert.equal(weightFrom(context.renderInputsForExerciseType({...exercise,id:'another-exercise'},null,2)),'0','weights do not leak across exercises; a different exercise starts at zero');
console.log('Next saves and carries forward the latest exercise weight, preserving changed values, actual set results and bodyweight zero');
