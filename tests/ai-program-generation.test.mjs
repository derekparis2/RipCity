import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const window = {};
vm.runInNewContext(fs.readFileSync('js/coach/workouts/ai-program-generation.js', 'utf8'), { window, setTimeout, clearTimeout, DOMException });
const { createJob, run } = window.RipCityAIProgramGeneration;
const slots = Array.from({ length: 4 }, (_, w) => [1,2,4,5].map(day_of_week => ({ week_number: w+1, day_of_week, title: `Week ${w+1}`, brief: 'Original dose' }))).flat();
const plan = { name: 'H2K FORCE + ELASTICITY', description: 'Original program', sessions: slots };
const job = createJob({ prompt: 'Detailed four-week prescription', options: { weeks: 4, days: [1,2,4,5] }, facilityId: 'facility', groupId: 'group' });
let clock = 1000;
let shouldFail = true;
let plans = 0;
const sessionCalls = [];
const pauses = [];
const progress = [];
const options = {
 now: () => clock,
 pause: async ms => { pauses.push(ms); clock += ms; },
 onProgress: p => progress.push(p),
 request: async body => {
   if (body.stage === 'plan') { plans++; return { plan }; }
   sessionCalls.push(body.session_index);
   if (shouldFail && body.session_index === 7) throw new Error('Quota reached');
   return { session_index: body.session_index, workout: { title: `Session ${body.session_index}` }, draft: { title: `Session ${body.session_index}` } };
 },
};
await assert.rejects(() => run(job, options), /Quota/);
assert.equal(job.sessions.length, 7, 'completed sessions survive a provider failure');
shouldFail = false;
const result = await run(job, options);
assert.equal(plans, 1, 'resume does not repeat planning');
assert.equal(sessionCalls.filter(i => i < 7).length, 7, 'resume never regenerates completed sessions');
assert.equal(result.program.workouts.length, 16);
assert.equal(result.draft.workouts.length, 16);
assert.equal(new Set(result.program.schedule.map(s => s.workout_index)).size, 16, 'each session has its own workout');
assert.equal(result.program.schedule[15].week_number, 4);
assert.ok(pauses.every(ms => ms === 15000), 'requests are paced for the free tier');
assert.ok(progress.some(p => p.completed === 16 && p.total === 16));
const stopped = createJob({ prompt: 'Program', options: job.options, facilityId: 'facility', groupId: 'group' });
const controller = new AbortController(); controller.abort();
await assert.rejects(() => run(stopped, { ...options, signal: controller.signal }), { name: 'AbortError' });
assert.equal(stopped.sessions.length, 0);
console.log('16-session sequencing, pacing, failure/resume, complete preview, and cancellation checks passed');

const { retry } = window.RipCityAIProgramGeneration;
let attempts = 0;
const backoffs = [];
const recovered = await retry(async () => {
  attempts++;
  if (attempts < 3) throw Object.assign(new Error('Model overloaded'), { retryable: true });
  return 'draft';
}, { pause: async ms => backoffs.push(ms) });
assert.equal(recovered, 'draft'); assert.equal(attempts, 3);
assert.deepEqual(backoffs, [15000, 30000]);
for (const reason of ['Quota exhausted','Permission denied','Configuration missing']) {
  let permanentCalls = 0;
  await assert.rejects(() => retry(async () => { permanentCalls++; throw Object.assign(new Error(reason), { retryable: false }); }, { pause: async () => { throw new Error('Should not wait'); } }), new RegExp(reason));
  assert.equal(permanentCalls, 1);
}
let limitedCalls = 0;
await assert.rejects(() => retry(async () => { limitedCalls++; throw Object.assign(new Error('Still unavailable'), { retryable: true }); }, { pause: async () => {} }), /Still unavailable/);
assert.equal(limitedCalls, 3, 'automatic retry is bounded to two extra attempts');
const backoffController = new AbortController();
let stoppedCalls = 0;
await assert.rejects(() => retry(async () => { stoppedCalls++; throw Object.assign(new Error('Temporary'), { retryable: true }); }, {
  signal: backoffController.signal, pause: async () => { backoffController.abort(); },
}), { name: 'AbortError' });
assert.equal(stoppedCalls, 1, 'Stop cancels automatic backoff');
const transientJob = createJob({ prompt: 'Program', options: { weeks: 1, days: [1] }, facilityId: 'facility' });
let sessionTries = 0;
const autoProgram = await run(transientJob, { now: () => 100000, pause: async () => {}, request: async body => {
  if (body.stage === 'plan') return { plan: { name: 'Program', description: '', sessions: [slots[0]] } };
  sessionTries++;
  if (sessionTries === 1) throw Object.assign(new Error('Incomplete response'), { retryable: true });
  return { workout: { title: 'Complete' }, draft: { title: 'Complete' }, session_index: 0 };
} });
assert.equal(autoProgram.program.workouts.length, 1);
assert.equal(sessionTries, 2);
console.log('Temporary errors auto-retry; quotas, permissions, bounded attempts, and Stop remain enforced');
