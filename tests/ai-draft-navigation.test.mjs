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
function page({ user = 'coach', facility = 'facility', failAt = null, store = storage, jobs = null, search = '' } = {}) {
  const nodes = new Map();
  const element = () => ({ value: '', textContent: '', hidden: false, disabled: false, checked: false, dataset: {}, events: {}, children: [],
    classList: { toggle() {} }, setAttribute() {}, addEventListener(name, fn) { this.events[name] = fn; },
    replaceChildren(...children) { this.children = children; }, append(child) { this.children.push(child); },
    querySelectorAll(selector) { return (this.inputs || []).filter(input => !selector.includes(':checked') || input.checked); },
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
    editingProgrammingAssignmentId: null, editingProgramItemId: null,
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

const first = page({ failAt: 1 });
first.node('ai-workout-prompt').value = 'Two sessions for navigation testing';
await first.node('ai-workout-generate').events.click();
assert.equal(values.size, 1);
const [key, saved] = [...values][0];
assert.equal(JSON.parse(saved).programJob.sessions.length, 1);
assert.ok(!saved.includes('never-store-this-token'), 'checkpoint stores no auth token');
const otherUser = page({ user: 'another-coach' });
assert.equal(otherUser.node('ai-workout-generate').textContent.includes('Resume'), false);
const otherFacility = page({ facility: 'another-facility' });
assert.equal(otherFacility.node('ai-workout-generate').textContent.includes('Resume'), false);
assert.equal(otherUser.calls.length + otherFacility.calls.length, 0, 'restoration never starts AI calls or saves automatically');

// A fresh page instance simulates navigation/reload, sharing only browser storage.
const returned = page();
assert.equal(returned.node('ai-workout-generate').textContent, 'Resume Program');
assert.equal(returned.node('ai-program-progress').value, 1);
assert.equal(returned.node('ai-workout-prompt').value, 'Two sessions for navigation testing');
await returned.node('ai-workout-generate').events.click();
assert.deepEqual(returned.calls.map(call => call.session_index), [1], 'resume only requests the remaining session');
assert.equal(returned.node('ai-workout-use').hidden, false);
const checkpoint = JSON.parse(values.get(key));
assert.equal(checkpoint.programJob, null);
assert.equal(checkpoint.result.program.workouts.length, 2);
const previewReload = page();
assert.equal(previewReload.node('ai-workout-use').hidden, false, 'complete preview also survives navigation');
assert.equal(previewReload.saves.length, 0);
await previewReload.node('ai-workout-use').events.click();
assert.equal(previewReload.saves[0].p_import_id, checkpoint.result.import_id, 'approval retry identity survives reload');
assert.equal(values.size, 0, 'successful save clears checkpoint');

values.set(key, saved);
const discarded = page(); discarded.node('ai-workout-discard').events.click();
assert.equal(values.size, 0);
values.set(key, JSON.stringify({ ...JSON.parse(saved), savedAt: Date.now() - 86400001 }));
page(); assert.equal(values.size, 0, 'old checkpoints expire');
values.set(key, '{'); page(); assert.equal(values.size, 0, 'corrupt checkpoints do not break the manual builder');
const unavailable = page({ store: { getItem() { throw new Error('Blocked'); }, removeItem() { throw new Error('Blocked'); } } });
assert.equal(unavailable.node('ai-workout-panel').hidden, false, 'blocked storage does not disable generation');
console.log('Navigation checkpoints, remaining-session resume, preview restoration, account/facility isolation, expiry, cleanup, and token exclusion passed');


// Reopening a durable-job notice observes server progress instead of creating
// another browser coordinator. Completion restores the original approval key.
let listener;
let jobState = { id: 'server-job', facility_id: 'facility', mode: 'program', status: 'running',
  input: { prompt: 'Server-owned prompt', options: { weeks: 1, days: [1,2] } }, completed: 1, message: '1/2 ready' };
let consumed = 0;
const jobsClient = { subscribe(fn) { listener = fn; }, read: async () => jobState,
  acknowledge: async () => {}, consume: async () => { consumed++; } };
const deepLink = page({ jobs: jobsClient, search: '?ai_job=server-job' });
await new Promise(resolve => setImmediate(resolve));
assert.equal(deepLink.node('ai-workout-panel').open, true);
assert.equal(deepLink.node('ai-workout-generate').disabled, true);
assert.equal(deepLink.calls.length, 0);
jobState = { ...jobState, status: 'ready', result: { facility_id: 'facility', import_id: 'server-job',
  draft: { name: 'Durable result' }, program: { name: 'Durable result', description: '', duration_weeks: 1, days: [1,2],
    workouts: [workout, workout], schedule: [1,2].map((day_of_week, workout_index) => ({ week_number: 1, day_of_week, workout_index })) } } };
listener([{ ...jobState, updated_at: 'new-revision' }]);
await new Promise(resolve => setImmediate(resolve));
assert.equal(deepLink.node('ai-workout-use').hidden, false);
assert.equal(deepLink.saves.length, 0, 'ready notification never approves automatically');
await deepLink.node('ai-workout-use').events.click();
assert.equal(deepLink.saves[0].p_import_id, 'server-job');
assert.equal(consumed, 1);
console.log('Durable-job deep links, observing background progress, ready preview restoration and explicit approval passed');
