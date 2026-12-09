import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const nodes = new Map();
function element() { return { dataset: {}, value: '', textContent: '', hidden: false, disabled: false, children: [], events: {},
  classList: { toggle() {} }, addEventListener(name, fn) { this.events[name] = fn; },
  replaceChildren(...children) { this.children = children; }, append(child) { this.children.push(child); },
  add(child) { this.children.push(child); }, setAttribute() {}, querySelectorAll() { return this.inputs || []; } }; }
function node(id) { if (!nodes.has(id)) nodes.set(id, element()); return nodes.get(id); }
let ready;
let fail = false;
let confirmed = false;
let imported = null;
let calls = 0;
let nextPayload = null;
let saveFails = false;
const saves = [];
const workout = { title: 'Upper', focus: 'Strength', description: 'Review', estimated_minutes: 30,
  workout_blocks: [{ name: 'Main', workout_exercises: [{ name: 'Row', sets: 3, reps: '8', rest_time: '', coach_note: '' }] }] };
const context = vm.createContext({
  document: { getElementById: node, addEventListener(name, fn) { ready = fn; }, createElement: element },
  window: { confirm: () => confirmed, crypto: { randomUUID: () => 'import-id' } }, Option: function(label, value) { return { label, value }; },
  AbortSignal, AbortController, workoutCoachAccess: { membership: { facility_id: 'facility' } },
  editingProgrammingAssignmentId: null, editingProgramItemId: null, workoutFormDirty: true,
  availableGroups: [{ id: 'group', name: '7pm group' }],
  db: { auth: { getSession: async () => ({ data: { session: { access_token: 'jwt' } } }) }, rpc: async (name, args) => { saves.push({ name, args }); return saveFails ? { error: { message: 'Network unavailable' } } : { data: 'saved-program' }; } },
  loadWorkoutIntoBuilder: (value, options) => { imported = { value, options }; },
  updateAssignmentControls() {}, updateWorkoutBuilderOutline() {},
  fetch: async (_url, options) => { calls++;
    const body = JSON.parse(options.body);
    assert.ok(!('group_id' in body), 'AI generation does not preselect recipients');
    if (body.stage === 'plan') return { ok: true, json: async () => ({ plan: { name: 'Upper program', description: 'Review', sessions: [1,2].map(week_number => ({ week_number, day_of_week: 1, title: 'Upper', brief: 'Upper body' })) } }) };
    if (body.stage === 'session') return { ok: true, json: async () => ({ workout, draft: { title: 'Upper' }, session_index: body.session_index }) }; return fail ? { ok: false, json: async () => ({ error: 'Quota exhausted' }) }
    : { ok: true, json: async () => (nextPayload || { workout, draft: { title: 'revision' }, group_id: 'group' }) }; },
});
vm.runInContext(fs.readFileSync('js/coach/workouts/ai-program-generation.js', 'utf8'), context);
const runProgram = context.window.RipCityAIProgramGeneration.run;
context.window.RipCityAIProgramGeneration.run = (job, options) => runProgram(job, { ...options, pause: async () => {}, now: () => 100000 });
vm.runInContext(fs.readFileSync('js/coach/workouts/ai-draft.js', 'utf8'), context);
ready(); context.window.initializeAIWorkoutDraft();
assert.equal(node('ai-workout-panel').hidden, false);
node('ai-workout-prompt').value = 'Make upper body for the 7pm group';
await node('ai-workout-generate').events.click();
assert.equal(imported, null, 'generation never changes builder');
assert.equal(node('ai-program-progress').value, 1, 'single-workout completion fills the progress bar');
assert.equal(node('ai-workout-use').hidden, false);
assert.equal(node('ai-workout-prompt').value, '');
node('ai-workout-prompt').value = "that's good";
await node('ai-workout-generate').events.click();
assert.equal(calls, 1, 'approval text does not invoke another generation');
node('ai-workout-prompt').value = 'Replace row'; fail = true;
await node('ai-workout-generate').events.click();
assert.equal(node('ai-workout-use').hidden, false, 'failed revision retains previous draft');
assert.equal(imported, null);
node('ai-workout-use').events.click();
assert.equal(imported, null, 'declining dirty-builder replacement preserves builder');
node('workout-group').inputs = [{ value: 'group', checked: false }, { value: 'other', checked: true }];
confirmed = true;
node('ai-workout-use').events.click();
assert.equal(imported.value.title, 'Upper');
assert.equal(imported.options.aiDraft, true);
assert.equal(node('workout-target-type').value, 'group');
assert.deepEqual(node('workout-group').inputs.map(x => x.checked), [false, false], 'recipient selection is left to the coach');
assert.equal(node('ai-workout-use').hidden, true);
context.editingProgramItemId = 'slot'; context.window.initializeAIWorkoutDraft();
assert.equal(node('ai-workout-panel').hidden, true, 'AI import unavailable inside existing slot edits');
console.log('AI draft review, failed revision, explicit approval, and builder preservation checks passed');

context.editingProgramItemId = null;
node('ai-workout-panel').dataset.aiMode = 'program';
node('ai-program-weeks').value = '2';
node('ai-program-days').inputs = [{ value: '1' }];
node('ai-program-weeks').events.change();
const program = { name: 'Upper program', description: 'Review all weeks', duration_weeks: 2, workouts: [workout], schedule: [
 { week_number: 1, day_of_week: 1, workout_index: 0 }, { week_number: 2, day_of_week: 1, workout_index: 0 }] };
nextPayload = { mode: 'program', program, draft: { name: 'raw program' }, group_id: 'group' };
fail = false; node('ai-workout-prompt').value = 'Make the full program';
await node('ai-workout-generate').events.click();
assert.equal(saves.length, 0, 'program generation never saves');
assert.equal(node('ai-workout-use').textContent, 'Approve & Save Program and Workouts');
assert.ok(node('ai-workout-preview').children.some(e => e.textContent === 'Week 2'), 'all weeks previewed');
confirmed = false; await node('ai-workout-use').events.click(); assert.equal(saves.length, 0, 'approval cancellation writes nothing');
confirmed = true; saveFails = true;
await node('ai-workout-use').events.click();
assert.equal(node('ai-workout-use').hidden, false, 'failed save retains preview');
saveFails = false; await node('ai-workout-use').events.click();
assert.equal(saves.length, 2);
assert.equal(saves[0].args.p_import_id, saves[1].args.p_import_id, 'retry reuses approval key');
assert.ok(saves.every(s => s.args.p_group_id === null), 'reusable programs save without recipients');
assert.ok(saves.every(s => s.name === 'save_ai_program_draft'), 'only atomic program save is called, no launch');
assert.equal(node('ai-workout-use').hidden, true);
console.log('Full-program preview, explicit approval, no auto-launch, and retry checks passed');

// Programs page has no workout builder globals; approval must stay independent.
delete context.workoutFormDirty;
context.loadWorkoutIntoBuilder = () => { throw new Error('Program approval touched the workout builder'); };
let refreshes = 0;
context.loadWorkoutPrograms = async () => { refreshes++; };
context.loadRecentWorkouts = async () => { refreshes++; };
node('ai-workout-prompt').value = 'Another program';
await node('ai-workout-generate').events.click();
await node('ai-workout-use').events.click();
assert.equal(refreshes, 2, 'Programs page refreshes its library after successful approval');
assert.equal(node('ai-workout-use').hidden, true);

const normalFetch = context.fetch;
let simulateConflict = true;
context.fetch = async (url, options) => {
  const body = JSON.parse(options.body);
  if (body.stage === 'session' && simulateConflict) {
    simulateConflict = false;
    return { ok: false, json: async () => ({ error: 'AI returned conflicting library references in block 1, exercise 1.', retryable: true }) };
  }
  return normalFetch(url, options);
};
let showedCause = false;
context.window.RipCityAIProgramGeneration.run = (job, options) => runProgram(job, { ...options, now: () => 100000,
  pause: async () => {
    const text = node('ai-workout-message').textContent;
    if (text.includes('Retrying in')) {
      assert.match(text, /conflicting library references/);
      assert.match(text, /Week 1, Monday/);
      showedCause = true;
    }
  },
});
node('ai-workout-prompt').value = 'Retry diagnosis test';
await node('ai-workout-generate').events.click();
assert.equal(showedCause, true, 'retry wait exposes the actual failure and affected session');
assert.equal(node('ai-workout-use').hidden, false, 'recovery still produces an approvable preview');

// Background mode starts a durable job without invoking foreground generation
// or approving/saving anything. Stop pauses that job instead of losing it.
let starts = 0; let pauses = 0; let resumes = 0;
context.window.RipCityAIJobs = {
  available: async () => true,
  start: async (input, facilityId) => { starts++; assert.equal(input.mode, 'program'); assert.equal(facilityId, 'facility'); return 'background-job'; },
  pause: async id => { assert.equal(id, 'background-job'); pauses++; },
  resume: async id => { assert.equal(id, 'background-job'); resumes++; },
  consume: async () => {}, acknowledge: async () => {},
};
const foregroundBefore = calls;
const savesBefore = saves.length;
node('ai-workout-prompt').value = 'Background program';
await node('ai-workout-generate').events.click();
assert.equal(starts, 1);
assert.equal(node('ai-program-progress').hidden, false, 'background generation keeps the progress bar visible');
assert.equal(node('ai-program-progress').max, 2);
assert.equal(calls, foregroundBefore, 'background start does not duplicate provider calls in the browser');
assert.equal(saves.length, savesBefore, 'background start does not approve a program');
assert.equal(node('ai-workout-cancel').hidden, false, 'Stop remains available after background dispatch');
await node('ai-workout-cancel').events.click();
assert.equal(pauses, 1);
assert.equal(node('ai-workout-generate').textContent, 'Resume Generation');
await node('ai-workout-generate').events.click();
assert.equal(resumes, 1);
assert.equal(starts, 1, 'resume reuses the durable job');
console.log('Background UI dispatch, Pause, resume, and no automatic save passed');
