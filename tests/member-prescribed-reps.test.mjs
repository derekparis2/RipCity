import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const inputs=new Map();const writes=[];let activeRow;
const doc={addEventListener(){},querySelector:()=>({querySelector:()=>activeRow}),querySelectorAll:()=>[],getElementById:()=>null};
const context=vm.createContext({document:doc,URL,Map,window:{addEventListener(){},RipCityUI:{attr:v=>String(v??''),text:v=>String(v??'')},clearTimeout(){},setTimeout(){}},
 db:{from:()=>({upsert:async row=>{writes.push(row);return {error:null};}})}});
for(const path of ['core','render','']) vm.runInContext(fs.readFileSync(`js/member/workout-session${path?'-'+path:''}.js`,'utf8'),context);
vm.runInContext("workoutAssignment={id:'assignment',workout:{}};workoutMemberProfile={id:'member'};loadExistingSetLogs=async()=>[];goToSessionStep=index=>{window.nextStep=index;};",context);
const exercise={id:'exercise',input_type:'weight_reps',sets:3,reps:'8, 10, 12'};
const repsFrom=html=>html.match(/class="set-reps-input"[^>]*value="([^"]*)"/)?.[1];
assert.equal(repsFrom(context.renderInputsForExerciseType(exercise,null,1)),'8');
assert.equal(repsFrom(context.renderInputsForExerciseType(exercise,null,2)),'10');
assert.equal(repsFrom(context.renderInputsForExerciseType(exercise,null,3)),'12');
assert.equal(repsFrom(context.renderInputsForExerciseType({...exercise,input_type:'band_color'},null,2)),'10');
assert.equal(repsFrom(context.renderInputsForExerciseType(exercise,{reps_completed:6},2)),'6','saved actual results take precedence');
assert.equal(repsFrom(context.renderInputsForExerciseType(exercise,{reps_completed:0},2)),'0');
vm.runInContext("existingSetLogs=[{exercise_id:'exercise',set_number:1,reps_completed:7,weight:25}];",context);
assert.equal(repsFrom(context.renderInputsForExerciseType(exercise,null,2)),'10','current target takes priority over prior-set reps');
for(const target of ['8-12','8–12','AMRAP','30 seconds','10 each direction']) assert.equal(context.getPrescribedRepsForSet({...exercise,reps:target},1),null);
assert.equal(context.getPrescribedRepsForSet({...exercise,reps:'10 reps per side'},1),10);
vm.runInContext('existingSetLogs=[];',context);
// Parse the real rendered inputs; only weight is manually entered, not reps.
const html=context.renderInputsForExerciseType(exercise,null,2);
for(const match of html.matchAll(/<input[\s\S]*?class="([^"]+)"[\s\S]*?value="([^"]*)"[\s\S]*?>/g)) inputs.set('.'+match[1],{value:match[2],checkValidity:()=>true,reportValidity(){},focus(){}});
inputs.get('.set-weight-input').value='25';
activeRow={dataset:{exerciseId:'exercise',setNumber:'2',inputType:'weight_reps'},querySelector:selector=>inputs.get(selector)||null,querySelectorAll:()=>[...inputs.values()]};
assert.equal(writes.length,0,'rendering defaults does not save or complete sets');
await context.saveCurrentSetAndGoToStep(2);
assert.equal(writes.length,1);assert.equal(writes[0].reps_completed,10);assert.equal(writes[0].weight,25);assert.equal(writes[0].completed,true);assert.equal(context.window.nextStep,2);
console.log('Exact per-set defaults, saved actual overrides, ambiguous-target handling, and Next saving without retyping reps passed');

// Keyboard movement changes the reserved inset, not the document-flow position.
const listeners={};let inset;
context.document.body={style:{setProperty(key,value){if(key==='--session-keyboard-inset')inset=value;}}};
context.window.innerHeight=844;
context.window.visualViewport={height:500,offsetTop:0,scale:1,addEventListener(name,fn){listeners[name]=fn;}};
context.syncWorkoutKeyboardInset();assert.equal(inset,'344px');
context.window.visualViewport.offsetTop=30;context.syncWorkoutKeyboardInset();assert.equal(inset,'314px');
context.window.visualViewport.height=844;context.syncWorkoutKeyboardInset();assert.equal(inset,'0px');
context.window.visualViewport.height=400;context.window.visualViewport.scale=2;context.syncWorkoutKeyboardInset();assert.equal(inset,'0px','pinch zoom is not treated as a keyboard');
const styles=fs.readFileSync('css/styles.css','utf8');
const mobile=styles.slice(styles.indexOf('/* Member logging controls must stay above'));
assert.match(mobile,/position: fixed/);assert.match(mobile,/--session-keyboard-inset/);assert.match(mobile,/padding-bottom: calc\(180px/);
const theme=fs.readFileSync('css/facility-styles.css','utf8');
assert.match(theme,/session-logging-mode \.set-log-actions \{\s*position:fixed/,'facility theme must not restore the overlapping static footer');
console.log('Mobile controls retain their fixed position above navigation and account for keyboard occlusion');
