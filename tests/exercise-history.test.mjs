import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const escape=value=>String(value??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
const nodes=new Map(),classes=new Set(),requests=[];
function button(){return {hidden:false,disabled:false,textContent:'',events:{},addEventListener(name,fn){this.events[name]=fn;}};}
function makeDialog(){
 const children={'[data-close-exercise-history]':button(),'[data-exercise-history-retry]':button(),'[data-exercise-history-results]':{innerHTML:''},'[data-exercise-history-status]':{textContent:'',setAttribute(){}}};
 return {open:false,events:{},children,innerHTML:'',setAttribute(){},querySelector:key=>children[key],addEventListener(name,fn){this.events[name]=fn;},getBoundingClientRect:()=>({left:100,top:100,right:500,bottom:600}),showModal(){this.open=true;},close(){this.open=false;this.events.close();}};
}
const context=vm.createContext({Date,document:{getElementById:id=>nodes.get(id),createElement:makeDialog,body:{append(node){nodes.set(node.id,node);},classList:{add:name=>classes.add(name),remove:name=>classes.delete(name)}}},window:{RipCityUI:{text:escape,attr:escape}}});
vm.runInContext(fs.readFileSync('js/member/workout-session-core.js','utf8'),context);
vm.runInContext(fs.readFileSync('js/member/exercise-history.js','utf8'),context);
vm.runInContext("workoutMemberProfile={id:'member'};workoutSessionAccess={membership:{facility_id:'facility'}};workoutAssignment={id:'current'};currentSessionStepIndex=4;workoutSetDrafts.set('set:1',{weight:225});",context);
const id='00000000-0000-4000-8000-000000000001';
const exercise={id:'current-ex',name:'Squat',exercise_template_id:id,input_type:'weight_reps',is_unilateral:false};
const scope={memberId:'member',facilityId:'facility',assignmentId:'current',asOf:'2026-12-19T18:00:00Z'};
const row=(overrides={})=>({id:'log',member_profile_id:'member',workout_assignment_id:'old',set_number:1,completed:true,weight:0,reps_completed:6,logged_at:'2026-12-18T18:00:00Z',assignment:{assigned_date:'2026-12-18'},exercise:{name:'Squat',exercise_template_id:id,input_type:'weight_reps',is_unilateral:false,workout:{facility_id:'facility',title:'Upper <A>'}},...overrides});
assert.equal(context.matchesExerciseHistory(row(),exercise,scope),true);
for(const previous of [row({member_profile_id:'foreign'}),row({workout_assignment_id:'current'}),row({exercise:{...row().exercise,workout:{facility_id:'foreign'}}}),row({exercise:{...row().exercise,exercise_template_id:'different'}}),row({exercise:{...row().exercise,is_unilateral:true}}),row({exercise:{...row().exercise,input_type:'time'}})]) assert.equal(context.matchesExerciseHistory(previous,exercise,scope),false,'members, facilities, current assignment and variants remain separate');
assert.equal(context.matchesExerciseHistory(row({exercise:{...row().exercise,name:'  SQUAT  ',exercise_template_id:null}}),exercise,scope),true,'legacy exact normalized fallback');
assert.equal(context.matchesExerciseHistory(row({exercise:{...row().exercise,name:'Front Squat',exercise_template_id:null}}),exercise,scope),false);
assert.equal(context.matchesExerciseHistory(row(),{...exercise,exercise_template_id:null},scope),false,'unlinked current exercise cannot combine multiple known library variants');
let records=[...Array.from({length:100},(_,i)=>row({id:'unrelated-'+i,exercise:{...row().exercise,name:'Other',exercise_template_id:null}})),row(),row({id:'log2',set_number:2,weight:225,reps_completed:5})];
context.db={from(table){assert.equal(table,'exercise_set_logs');const request={filters:[]};requests.push(request);return {
 select(value){request.select=value;return this;},eq(...args){request.filters.push(['eq',...args]);return this;},neq(...args){request.filters.push(['neq',...args]);return this;},lte(...args){request.filters.push(['lte',...args]);return this;},or(...args){request.or=args;return this;},is(...args){request.is=args;return this;},order(...args){request.filters.push(['order',...args]);return this;},async range(start,end){request.range=[start,end];return {data:records.slice(start,end+1)};}
};}};
let focused=0;const trigger={isConnected:true,focus:opts=>{assert.equal(opts.preventScroll,true);focused++;}};
await context.openExerciseHistory(exercise,trigger);
const dialog=nodes.get('session-exercise-history'),results=dialog.querySelector('[data-exercise-history-results]');
assert.equal(dialog.open,true);assert.match(results.innerHTML,/0<\/td>/);assert.match(results.innerHTML,/225<\/td>/);assert.match(results.innerHTML,/6<\/td>/);assert.match(results.innerHTML,/Upper &lt;A&gt;/);
assert.equal(requests.length,2,'scans older legacy pages when first page has no match');
assert.deepEqual(requests[1].range,[100,199]);
assert.ok(requests.every(req=>req.filters.some(x=>x[0]==='eq' && x[1]==='member_profile_id' && x[2]==='member') && req.filters.some(x=>x[1]==='exercise.workout.facility_id' && x[2]==='facility') && req.filters.some(x=>x[0]==='neq' && x[2]==='current')));
assert.match(requests[0].select,/exercise_template_id/);
assert.equal(requests[0].or[1].referencedTable,'exercise');
dialog.events.click({target:dialog,clientX:200,clientY:200});assert.equal(dialog.open,true);
dialog.events.click({target:dialog,clientX:10,clientY:10});assert.equal(dialog.open,false);assert.equal(focused,1);assert.equal(classes.size,0);
assert.equal(vm.runInContext('currentSessionStepIndex',context),4);assert.equal(vm.runInContext("workoutSetDrafts.get('set:1').weight",context),225,'popup never rebuilds the underlying logging form');
records=[];await context.openExerciseHistory(exercise,trigger);assert.match(results.innerHTML,/No previous results/);dialog.close();
// Failed reads can retry; older responses cannot overwrite a reopened popup.
context.db.from=()=>({select(){return this;},eq(){return this;},neq(){return this;},lte(){return this;},or(){return this;},order(){return this;},range:async()=>({error:new Error('offline')})});
await context.openExerciseHistory(exercise,trigger);assert.match(dialog.querySelector('[data-exercise-history-status]').textContent,/Could not load/);assert.equal(dialog.querySelector('[data-exercise-history-retry]').hidden,false);assert.match(dialog.innerHTML,/Try again/);dialog.close();
let deliver;
context.db.from=()=>({select(){return this;},eq(){return this;},neq(){return this;},lte(){return this;},or(){return this;},order(){return this;},range:()=>new Promise(resolve=>{deliver=resolve;})});
const pending=context.openExerciseHistory(exercise,trigger);dialog.close();deliver({data:[row()]});await pending;assert.equal(dialog.historyState.rows.length,0,'closed popup ignores late responses');
const many={exercise,rows:Array.from({length:8},(_,i)=>row({id:'set-'+i,workout_assignment_id:'session-'+i})),hasMore:false};
assert.equal((context.renderExerciseHistoryResults(many).match(/class="exercise-history-session"/g)||[]).length,5,'popup is capped at the last five sessions');
assert.doesNotMatch(fs.readFileSync('js/member/exercise-history.js','utf8'),/Older results|data-exercise-history-more/,'no older-history navigation beyond the five-session cap');
assert.equal(nodes.size,1,'reuses one popup');
assert.match(fs.readFileSync('js/member/workout-session-render.js','utf8'),/data-exercise-history=/);
assert.match(fs.readFileSync('js/member/workout-session-core.js','utf8'),/exercise_template_id,/);
console.log('Exercise history: member/facility/variant isolation, legacy matching, copied workouts, paging, zero values, error retry, stale responses, close/focus and preserved draft/set passed.');
