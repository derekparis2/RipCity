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
for(const target of ['8-12','8–12','AMRAP','20 sec rest 30 sec']) assert.equal(context.getPrescribedRepsForSet({...exercise,reps:target},1),null);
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

const timeFrom=html=>html.match(/class="set-time-input"[^>]*value="([^"]*)"/)?.[1];
const timed={id:'timed',input_type:'time',sets:2,reps:'20 sec/side, 30 seconds'};
assert.equal(timeFrom(context.renderInputsForExerciseType(timed,null,1)),'20');
assert.equal(timeFrom(context.renderInputsForExerciseType(timed,null,2)),'30');
assert.equal(timeFrom(context.renderInputsForExerciseType(timed,{time_value:'17 sec'},1)),'17 sec','saved actual time remains unchanged');
assert.equal(timeFrom(context.renderInputsForExerciseType({...timed,reps:'20.5 sec'},null,1)),'20.5');
assert.equal(timeFrom(context.renderInputsForExerciseType({...timed,reps:'0 sec'},null,1)),'0');
assert.equal(context.getPrescribedRepsForSet({...exercise,reps:'20 sec/side'},1),20);
assert.equal(context.getPrescribedNumberForSet({...timed,reps:'20-30 sec'},1),null);
inputs.clear();inputs.set('.set-time-input',{value:timeFrom(context.renderInputsForExerciseType(timed,null,1)),checkValidity:()=>true,reportValidity(){},focus(){}});
activeRow={dataset:{exerciseId:'timed',setNumber:'1',inputType:'time'},querySelector:selector=>inputs.get(selector)||null,querySelectorAll:()=>[...inputs.values()]};
await context.saveCurrentSetAndGoToStep(1);
assert.equal(writes.at(-1).time_value,'20');assert.equal(writes.at(-1).completed,true);
console.log('Numeric-prefix timed defaults, units/per-side suffixes, saved-time preservation, and Next saving without retyping passed');

const distanceFrom=html=>html.match(/class="set-distance-input"[^>]*value="([^"]*)"/)?.[1];
const distance={id:'distance',input_type:'distance',sets:2,reps:'20 yards, 30 meters'};
assert.equal(distanceFrom(context.renderInputsForExerciseType(distance,null,1)),'20');
assert.equal(distanceFrom(context.renderInputsForExerciseType(distance,null,2)),'30');
assert.equal(distanceFrom(context.renderInputsForExerciseType(distance,{distance_value:'18 yards'},1)),'18 yards');
inputs.clear(); inputs.set('.set-distance-input',{value:'20',checkValidity:()=>true,reportValidity(){},focus(){}});
activeRow={dataset:{exerciseId:'distance',setNumber:'1',inputType:'distance'},querySelector:selector=>inputs.get(selector)||null,querySelectorAll:()=>[...inputs.values()]};
await context.saveCurrentSetAndGoToStep(1);assert.equal(writes.at(-1).distance_value,'20');assert.equal(writes.at(-1).completed,true);
inputs.clear();const checkbox={checked:false,value:'',checkValidity:()=>true,reportValidity(){},focus(){}};inputs.set('.set-completed-input',checkbox);
activeRow={dataset:{exerciseId:'completion',setNumber:'1',inputType:'completion'},querySelector:selector=>inputs.get(selector)||null,querySelectorAll:()=>[...inputs.values()]};
await context.saveCurrentSetAndGoToStep(1);assert.equal(writes.at(-1).completed,true);assert.equal(checkbox.checked,true,'Next completes checkbox-only sets');
assert.equal(writes.at(-1).reps_completed,null,'completion does not invent numeric results');
// Finish marks only the current completion-only set; prior untouched sets remain incomplete.
activeRow.dataset.setNumber='2';checkbox.checked=false;
context.document.querySelector=selector=>selector.includes(' .set-log-row')?activeRow:{querySelector:()=>activeRow};
context.document.querySelectorAll=selector=>selector==='.set-log-row'?[activeRow]:[];
vm.runInContext("getWorkoutSessionSteps=()=>[1,2].map(setNumber=>({exercise:{id:'completion',input_type:'completion'},setNumber}));renderWorkoutSession=()=>{};updateWorkoutSessionHistory=()=>{};scrollWorkoutSessionViewIntoPlace=()=>{};workoutSessionView='logging';",context);
context.window.confirm=()=>true;
await context.finishWorkoutSession();
assert.equal(writes.at(-1).length,1);assert.equal(writes.at(-1)[0].set_number,2);assert.equal(writes.at(-1)[0].completed,true);
console.log('Distance defaults and explicit Next/Finish completion-only actions save without extra typing or checkbox clicks');

for(const target of ['6/side','6 / side','6/Side','6 per side'])assert.equal(context.getPrescribedRepsForSet({...exercise,reps:target},1),6);
assert.equal(repsFrom(context.renderInputsForExerciseType({...exercise,reps:'6/side'},null,1)),'6');
assert.equal(context.getPrescribedRepsForSet({...exercise,reps:'6/8'},1),null,'two-number targets are not guessed');
console.log('Slash-side rep targets autofill their numeric portion without confusing ranges or split numeric targets');

const inputTag=(html,name)=>html.match(new RegExp(`<input[^>]*class="${name}"[^>]*>`))?.[0]||'';
vm.runInContext('existingSetLogs=[];workoutSetDrafts.clear();',context);
const defaultsHtml=context.renderInputsForExerciseType(exercise,null,1);
assert.match(inputTag(defaultsHtml,'set-weight-input'),/data-prefilled="true"/);
assert.match(inputTag(defaultsHtml,'set-weight-input'),/value="0"/);
assert.match(inputTag(defaultsHtml,'set-reps-input'),/data-prefilled="true"/);
assert.doesNotMatch(context.renderInputsForExerciseType(exercise,{weight:225,reps_completed:6},1),/data-prefilled/,'saved actual values are not highlighted as defaults');
assert.match(context.renderInputsForExerciseType(timed,null,1),/data-prefilled="true"/);
assert.match(context.renderInputsForExerciseType(distance,null,1),/data-prefilled="true"/);
const events={};const highlights=new Map([
 ['.set-weight-input',{value:'0',dataset:{prefilled:'true'}}],
 ['.set-reps-input',{value:'6',dataset:{prefilled:'true'}}]
]);
const highlightRow={dataset:{exerciseId:'highlighted',setNumber:'1'},querySelector:selector=>highlights.get(selector)||null,addEventListener:(name,fn)=>{events[name]=fn;}};
context.document.querySelectorAll=()=>[highlightRow];context.restoreWorkoutSetDrafts();
events.input({target:highlights.get('.set-reps-input')});
assert.equal(highlights.get('.set-reps-input').dataset.prefilled,undefined,'editing clears only that field highlight');
assert.equal(highlights.get('.set-weight-input').dataset.prefilled,'true','unchanged weight stays highlighted');
highlights.get('.set-reps-input').dataset.prefilled='true';context.restoreWorkoutSetDrafts();
assert.equal(highlights.get('.set-reps-input').dataset.prefilled,undefined,'edited field stays normal after restoring the draft');
assert.equal(highlights.get('.set-weight-input').dataset.prefilled,'true');
console.log('Default zero, weight/reps/time/distance highlights, edit clearing and per-field draft restoration passed');
