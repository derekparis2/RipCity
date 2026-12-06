import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const nodes = new Map();
function element() { return { value: '', textContent: '', hidden: false, disabled: false, children: [], events: {},
  classList: { toggle() {} }, addEventListener(name, fn) { this.events[name] = fn; },
  replaceChildren(...children) { this.children = children; }, append(child) { this.children.push(child); },
  add(child) { this.children.push(child); }, setAttribute() {}, querySelectorAll() { return this.inputs || []; } }; }
function node(id) { if (!nodes.has(id)) nodes.set(id, element()); return nodes.get(id); }
let ready;
let fail = false;
let confirmed = false;
let imported = null;
let calls = 0;
const workout = { title: 'Upper', focus: 'Strength', description: 'Review', estimated_minutes: 30,
  workout_blocks: [{ name: 'Main', workout_exercises: [{ name: 'Row', sets: 3, reps: '8', rest_time: '', coach_note: '' }] }] };
const context = vm.createContext({
  document: { getElementById: node, addEventListener(name, fn) { ready = fn; }, createElement: element },
  window: { confirm: () => confirmed }, Option: function(label, value) { return { label, value }; },
  AbortSignal, workoutCoachAccess: { membership: { facility_id: 'facility' } },
  editingProgrammingAssignmentId: null, editingProgramItemId: null, workoutFormDirty: true,
  availableGroups: [{ id: 'group', name: '7pm group' }],
  db: { auth: { getSession: async () => ({ data: { session: { access_token: 'jwt' } } }) } },
  loadWorkoutIntoBuilder: (value, options) => { imported = { value, options }; },
  updateAssignmentControls() {}, updateWorkoutBuilderOutline() {},
  fetch: async () => { calls++; return fail ? { ok: false, json: async () => ({ error: 'Quota exhausted' }) }
    : { ok: true, json: async () => ({ workout, draft: { title: 'revision' }, group_id: 'group' }) }; },
});
vm.runInContext(fs.readFileSync('js/coach/workouts/ai-draft.js', 'utf8'), context);
ready(); context.window.initializeAIWorkoutDraft();
assert.equal(node('ai-workout-panel').hidden, false);
node('ai-workout-prompt').value = 'Make upper body for the 7pm group';
await node('ai-workout-generate').events.click();
assert.equal(node('ai-workout-group').value, 'group', 'unique group mention resolves to real option');
assert.equal(imported, null, 'generation never changes builder');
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
assert.deepEqual(node('workout-group').inputs.map(x => x.checked), [true, false]);
assert.equal(node('ai-workout-use').hidden, true);
context.editingProgramItemId = 'slot'; context.window.initializeAIWorkoutDraft();
assert.equal(node('ai-workout-panel').hidden, true, 'AI import unavailable inside existing slot edits');
console.log('AI draft review, failed revision, explicit approval, and builder preservation checks passed');
