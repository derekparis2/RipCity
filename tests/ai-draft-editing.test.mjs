import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const values = new Map();
const storage = { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value), removeItem: key => values.delete(key) };
const workout = { title: 'Row', focus: 'Strength', estimated_minutes: 30, description: '', workout_blocks: [
  { name: 'Main', workout_exercises: [{ name: 'Row', sets: 3, reps: '8', rest_time: '60 sec', coach_note: '' }] },
] };
const plan = { name: 'Navigation fixture', description: '', sessions: [1, 2].map(day_of_week =>
  ({ week_number: 1, day_of_week, title: 'Row', brief: 'Three sets' })) };
function page({ user = 'coach', facility = 'facility', failAt = null, store = storage, jobs = null, search = '', templates = [] } = {}) {
  const nodes = new Map();
  const element = (tagName = "div") => ({ tagName, value: '', textContent: '', hidden: false, disabled: false, checked: false, dataset: {}, events: {}, children: [],
    classList: { toggle() {} }, setAttribute() {}, addEventListener(name, fn) { this.events[name] = fn; },
    replaceChildren(...children) { this.children = children; }, append(child) { child.parent = this; this.children.push(child); },
    setCustomValidity(value) { this.validationMessage = value; },
    checkValidity() { return !this.validationMessage && (!this.required || String(this.value).trim().length > 0); },
    reportValidity() { this.reported = true; return this.checkValidity(); },
    closest(tag) { return this.parent?.tagName === tag ? this.parent : this.parent?.closest(tag); },
    querySelectorAll(selector) { if (this.inputs) return this.inputs.filter(input => !selector.includes(':checked') || input.checked); return this.children.flatMap(child => [...(selector.split(', ').includes(child.tagName) ? [child] : []), ...child.querySelectorAll(selector)]); },
  });
  const node = id => { if (!nodes.has(id)) nodes.set(id, element()); return nodes.get(id); };
  node('ai-workout-panel').dataset.aiMode = 'program';
  node('ai-program-weeks').value = '1';
  node('ai-program-days').inputs = [1, 2, 3].map(day => ({ value: String(day), checked: day !== 3 }));
  const calls = []; const saves = []; let ready;
  const context = vm.createContext({
    document: { getElementById: node, createElement: element, addEventListener(_name, fn) { ready = fn; } },
    window: { sessionStorage: store, location: { search }, RipCityAIJobs: jobs, confirm: () => true, crypto: { randomUUID: () => 'stable-import-key' } },
    AbortController, AbortSignal, setTimeout, clearTimeout, DOMException, URLSearchParams,
    workoutCoachAccess: { profile: { id: user }, membership: { facility_id: facility } },
    exerciseTemplates: templates, editingProgrammingAssignmentId: null, editingProgramItemId: null,
    db: { auth: { getSession: async () => ({ data: { session: { access_token: 'never-store-this-token' } } }) },
      rpc: async (_name, args) => { saves.push(args); return { data: 'saved-program' }; } },
    fetch: async (_url, init) => {
      const body = JSON.parse(init.body); calls.push(body);
      if (body.stage === 'plan') return { ok: true, json: async () => ({ plan }) };
      if (body.session_index === failAt) return { ok: false, json: async () => ({ error: 'Quota reached', retryable: false }) };
      return { ok: true, json: async () => ({ session_index: body.session_index, workout, draft: { title: 'Row' } }) };
    },
  });
  vm.runInContext(fs.readFileSync('js/coach/workouts/ai-program-generation.js', 'utf8'), context);
  const run = context.window.RipCityAIProgramGeneration.run;
  context.window.RipCityAIProgramGeneration.run = (job, options) => run(job, { ...options, pause: async () => {}, now: () => 100000 });
  vm.runInContext(fs.readFileSync('js/coach/workouts/ai-draft.js', 'utf8'), context);
  ready(); context.window.initializeAIWorkoutDraft();
  return { node, calls, saves, context };
}


const raw = { name: 'Original', description: 'Original program', duration_weeks: 1, days: [1,2],
  schedule: [1,2].map((day_of_week, workout_index) => ({week_number:1,day_of_week,workout_index})),
  workouts: [1,2].map(() => ({title:'Row',focus:'Strength',description:'Original notes',estimated_minutes:30,
    blocks:[{name:'Main',exercises:[{template_id:'row-id',requested_name:'Row',sets:3,reps:'8',rest_time:'60 seconds',coach_note:'Keep controlled'}]}]})) };
const normalized = { ...raw, workouts: raw.workouts.map(w => ({...w,workout_blocks:w.blocks.map(b=>({name:b.name,workout_exercises:b.exercises.map(e=>({...e,name:'Row',exercise_template_id:e.template_id,input_type:'weight_reps'}))}))})) };
const fixture = {facility_id:'facility',import_id:'stable',draft:raw,program:normalized};
const key = 'onebetter:ai-draft:v1:coach:facility:program';
function seed(backgroundJobId = null) { values.set(key, JSON.stringify({version:1,savedAt:Date.now(),result:fixture,backgroundJobId,prompt:''})); }
const fields = p => p.node('ai-workout-preview').querySelectorAll('label');
const find = (p,label,index=0) => fields(p).filter(f=>f.children[0]?.textContent === label)[index].children[1];
const edit = (p,label,value,index=0) => { const input=find(p,label,index); input.value=value; input.events.input(); return input; };
seed(); const editor=page();
assert.equal(find(editor,'Sets').value,3);
const exerciseRow=editor.node('ai-workout-preview').querySelectorAll('details').find(detail=>detail.dataset.exerciseIndex==='0');
assert.equal(Boolean(exerciseRow.open),false,'exercise controls are collapsed by default');
assert.match(exerciseRow.children[0].children[0].textContent,/3 × 8/);
exerciseRow.open=true;
edit(editor,'Tempo','3-1-X-0'); edit(editor,'Sets','4'); edit(editor,'Description','Clean description'); edit(editor,'Coach notes','New coaching note');
edit(editor,'Program name','Edited program');
assert.match(exerciseRow.children[0].children[0].textContent,/4 × 8/,'compact summary refreshes after editing');
const done=exerciseRow.querySelectorAll('button').find(button=>button.textContent==='Done');
done.events.click(); assert.equal(exerciseRow.open,false,'Done closes only that exercise');
assert.equal(editor.calls.length,0,'direct edits make no AI requests');
let saved=JSON.parse(values.get(key));
assert.equal(saved.result.draft.workouts[0].blocks[0].exercises[0].sets,4);
assert.equal(saved.result.program.workouts[0].workout_blocks[0].workout_exercises[0].sets,4);
assert.equal(saved.result.draft.workouts[1].blocks[0].exercises[0].sets,3,'other workouts remain unchanged');
assert.equal(saved.result.draft.workouts[0].blocks[0].exercises[0].template_id,'row-id','exercise identity is preserved');
const bad=edit(editor,'Sets','11'); await editor.node('ai-workout-use').events.click();
assert.equal(editor.saves.length,0,'invalid input blocks approval'); assert.equal(bad.reported,true);
edit(editor,'Sets','5');
const restored=page(); assert.equal(find(restored,'Sets').value,5,'edits survive navigation');
await restored.node('ai-workout-use').events.click();
assert.equal(restored.saves[0].p_draft.workouts[0].blocks[0].exercises[0].sets,5,'approval uses edited payload');
assert.equal(restored.saves[0].p_draft.workouts[0].description,'Clean description');
assert.equal(restored.saves[0].p_draft.workouts[0].blocks[0].exercises[0].tempo,'3-1-X-0');
assert.equal(restored.saves[0].p_draft.name,'Edited program');
// A server-ready notice must not overwrite the same job's local edits.
fixture.locally_edited=true; raw.workouts[0].description='Local edit'; normalized.workouts[0].description='Local edit'; seed('server');
const remote={id:'server',facility_id:'facility',mode:'program',status:'ready',input:{prompt:'Original',options:{weeks:1,days:[1,2]}},result:{...fixture,locally_edited:false,program:{...normalized,workouts:normalized.workouts.map(w=>({...w,description:'Server original'}))}}};
const jobs={subscribe(){},read:async()=>remote,acknowledge:async()=>{},consume:async()=>{}};
const reopened=page({jobs,search:'?ai_job=server'}); await new Promise(resolve=>setImmediate(resolve));
assert.equal(find(reopened,'Description').value,'Local edit','deep link preserves local edits');
console.log('Inline editing, approval payload, invalid values, unchanged sources, navigation and background draft preservation passed');

seed(); const swapper=page({templates:[{id:'plank-id',name:'Plank',input_type:'time',description:'Brace',video_url:''}]});
const picker=find(swapper,'Exercise'); picker.value='Plank'; picker.events.input(); picker.events.change();
let swapped=JSON.parse(values.get(key)).result;
assert.equal(swapped.draft.workouts[0].blocks[0].exercises[0].template_id,'plank-id');
assert.equal(swapped.program.workouts[0].workout_blocks[0].workout_exercises[0].input_type,'time');
assert.equal(swapped.draft.workouts[0].blocks[0].exercises[0].coach_note,'','old movement notes are cleared');
assert.equal(swapped.draft.workouts[0].blocks[0].exercises[0].reps,'','new tracking type requires a new target');
await swapper.node('ai-workout-use').events.click(); assert.equal(swapper.saves.length,0,'missing target blocks approval');
edit(swapper,'Reps / duration / distance','20 seconds');
await swapper.node('ai-workout-use').events.click();
assert.equal(swapper.saves[0].p_draft.workouts[0].blocks[0].exercises[0].reps,'20 seconds');
assert.equal(swapper.calls.length,0);
console.log('Exercise replacement updates both sources and requires a valid target for its tracking type');

raw.workouts[0].blocks[0].exercises[0].reps='8 per side';
normalized.workouts[0].workout_blocks[0].workout_exercises[0].reps='8 per side';
seed(); const unilateral=page();
assert.equal(find(unilateral,'Reps / duration / distance').value,'8','legacy suffix is removed from target');
const sideLabel=unilateral.node('ai-workout-preview').querySelectorAll('label').find(label=>label.children.some(child=>child.textContent==='Each Side'));
const sideToggle=sideLabel.children[0]; assert.equal(sideToggle.checked,true);
sideToggle.checked=false; sideToggle.events.change();
await unilateral.node('ai-workout-use').events.click();
assert.equal(unilateral.saves[0].p_draft.workouts[0].blocks[0].exercises[0].is_unilateral,false,'explicit toggle off survives approval');
assert.equal(unilateral.saves[0].p_draft.workouts[0].blocks[0].exercises[0].reps,'8');
console.log('Legacy per-side drafts normalize into editable each-side flags and preserve explicit toggles on approval');

seed(); const additions=page({templates:[{id:'plank-id',name:'Plank',input_type:'time',is_unilateral:true}]});
let addPicker=find(additions,'Exercise to add'); addPicker.value='Plank';
let addButton=additions.node('ai-workout-preview').querySelectorAll('button').find(button=>button.textContent==='Add exercise');
addButton.events.click();
let added=JSON.parse(values.get(key)).result;
assert.equal(added.program.workouts[0].workout_blocks[0].workout_exercises.length,2);
assert.equal(added.draft.workouts[0].blocks[0].exercises[1].template_id,'plank-id');
assert.equal(added.draft.workouts[0].blocks[0].exercises[1].is_unilateral,true);
assert.equal(added.program.workouts[1].workout_blocks[0].workout_exercises.length,1,'other workouts stay unchanged');
await additions.node('ai-workout-use').events.click(); assert.equal(additions.saves.length,0,'new exercise requires a target');
edit(additions,'Reps / duration / distance','20 seconds',1);
// The extra block is created together with its first selected exercise.
const newName=find(additions,'Block name',1); newName.value='Finisher';
const firstPicker=find(additions,'First exercise'); firstPicker.value='Plank';
additions.node('ai-workout-preview').querySelectorAll('button').find(button=>button.textContent==='Add block').events.click();
added=JSON.parse(values.get(key)).result;
assert.equal(added.draft.workouts[0].blocks.length,2);
assert.equal(added.draft.workouts[0].blocks[1].name,'Finisher');
assert.equal(added.draft.workouts[0].blocks[1].exercises.length,1);
assert.equal(added.program.workouts[0].workout_blocks[1].block_order,1);
assert.equal(added.program.schedule.length,2,'adding blocks never adds program sessions');
const afterAdd=page({templates:[{id:'plank-id',name:'Plank',input_type:'time'}]});
assert.equal(find(afterAdd,'Exercise',2).value,'Plank','added block survives navigation');
edit(afterAdd,'Reps / duration / distance','30 seconds',2);
const savedAdditions = values.get(key);
await afterAdd.node('ai-workout-use').events.click();
assert.equal(afterAdd.saves[0].p_draft.workouts[0].blocks[1].exercises[0].reps,'30 seconds');
assert.equal(afterAdd.calls.length,0,'additions never request AI');
// Removing an accidental addition cleans both payload representations.
values.set(key,savedAdditions);
const undo=page({templates:[{id:'plank-id',name:'Plank',input_type:'time'}]});
const removes=undo.node('ai-workout-preview').querySelectorAll('button').filter(button=>button.textContent==='Remove added exercise');
removes[1].events.click();
assert.equal(JSON.parse(values.get(key)).result.draft.workouts[0].blocks.length,1,'empty added block is removed on undo');
console.log('Compact exercise/block additions preserve sources, schedule, required targets, navigation, approval, and undo');

// Search accepts free typing; partial names suggest verified library choices.
seed(); const searchPage=page({templates:[{id:'plank-id',name:'Plank',input_type:'time'}]});
const searchInput=find(searchPage,'Exercise');
searchInput.value='pla'; searchInput.events.input();
const suggestion=searchPage.node('ai-workout-preview').querySelectorAll('button').find(button=>button.textContent==='Plank');
assert.ok(suggestion,'typing filters library suggestions'); suggestion.events.click();
assert.equal(JSON.parse(values.get(key)).result.draft.workouts[0].blocks[0].exercises[0].template_id,'plank-id');
// Unknown names overwrite the exercise directly, without a separate creation option.
seed(); const manual=page({templates:[{id:'row-id',name:'Row',input_type:'weight_reps'}]});
const manualInput=find(manual,'Exercise');manualInput.value='Tall Kneeling Band Press'; manualInput.events.input();
await manual.node('ai-workout-use').events.click();
const customSaved=manual.saves[0].p_draft.workouts[0].blocks[0].exercises[0];
assert.equal(customSaved.new_exercise.name,'Tall Kneeling Band Press');
assert.equal(customSaved.template_id,undefined,'new and library sources remain mutually exclusive');
assert.equal(manual.calls.length,0,'manual naming does not invoke AI');
seed(); const manualAdd=page({templates:[]});
const freeName=find(manualAdd,'Exercise to add');freeName.value='Standing Cable Reach';
manualAdd.node('ai-workout-preview').querySelectorAll('button').find(button=>button.textContent==='Add exercise').events.click();
let customDraft=JSON.parse(values.get(key)).result;
assert.equal(customDraft.draft.workouts[0].blocks[0].exercises[1].new_exercise.name,'Standing Cable Reach');
assert.equal(customDraft.draft.workouts[0].blocks[0].exercises[1].template_id,undefined);
assert.equal(manualAdd.saves.length,0,'new exercises are not written before approval');
const tracking=find(manualAdd,'Tracking',1);tracking.value='time'; tracking.events.change();
edit(manualAdd,'Reps / duration / distance','30 seconds',1);
await manualAdd.node('ai-workout-use').events.click();
assert.equal(manualAdd.saves[0].p_draft.workouts[0].blocks[0].exercises[1].new_exercise.input_type,'time');
assert.equal(manualAdd.saves[0].p_draft.workouts[0].blocks[0].exercises[1].reps,'30 seconds');
console.log('Typed library suggestions and automatic custom names preserve verified IDs, exclusive sources, tracking and approval-only writes');

seed(); const checklistEditor=page();
const flow=find(checklistEditor,'Block format');flow.value='checklist';flow.events.change();
assert.equal(find(checklistEditor,'Checklist rounds').closest('label').hidden,false);
edit(checklistEditor,'Checklist rounds','2');
let storedChecklist=JSON.parse(values.get(key));
assert.equal(storedChecklist.result.draft.workouts[0].blocks[0].completion_mode,'checklist');
assert.equal(storedChecklist.result.draft.workouts[0].blocks[0].checklist_rounds,2);
const restoredChecklist=page();assert.equal(find(restoredChecklist,'Block format').value,'checklist');assert.equal(find(restoredChecklist,'Checklist rounds').value,2);
console.log('Checklist mode and whole-list rounds survive direct editing and draft restoration.');
assert.equal(find(restoredChecklist,'Sets').closest('label').hidden,true,'checklists hide per-exercise sets');
assert.equal(find(restoredChecklist,'Sets').value,1,'whole-list rounds never multiply exercise sets');
assert.equal(JSON.parse(values.get(key)).result.draft.workouts[0].blocks[0].exercises[0].sets,1);
const trackedFlow=find(restoredChecklist,'Block format');trackedFlow.value='tracked';trackedFlow.events.change();
assert.equal(find(restoredChecklist,'Sets').closest('label').hidden,false,'tracked blocks retain set controls');
console.log('Checklist previews hide set controls and save one exercise entry per round.');
