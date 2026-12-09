import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { createHandler } from '../netlify/functions/ai-workout.mjs';

// Exercise the real coordinator and endpoint together, with fake auth/database/
// provider responses. No credentials, network calls, saves, or quota consumption.
const window = {};
vm.runInNewContext(fs.readFileSync('js/coach/workouts/ai-program-generation.js', 'utf8'),
  { window, setTimeout, clearTimeout, DOMException });
const { createJob, run } = window.RipCityAIProgramGeneration;
const facility = '11111111-1111-4111-8111-111111111111';
const template = { id: '33333333-3333-4333-8333-333333333333', name: 'Row', input_type: 'weight_reps' };
const options = { weeks: 8, days: [1, 2, 4, 5] };
const sessions = Array.from({ length: 8 }, (_, w) => options.days.map(day_of_week =>
  ({ week_number: w + 1, day_of_week, title: 'Strength', brief: 'Three sets of rows' }))).flat();
const plan = { name: 'Reliability fixture', description: '', sessions };
const validWorkout = { title: 'Strength', focus: 'Upper', estimated_minutes: 30,
  blocks: [{ name: 'Main', exercises: [{ template_id: 'exercise_1', sets: 3, reps: '8' }] }] };
const env = { AI_WORKOUT_ENABLED: 'true', GEMINI_API_KEY: 'fake-key', GEMINI_MODEL: 'fake-model',
  AI_SUPABASE_URL: 'https://xjgmjliqqkhfnqphigbk.supabase.co', AI_SUPABASE_PUBLISHABLE_KEY: 'fake-public',
  AI_WORKOUT_ALLOWED_PROFILE_IDS: 'coach' };

const faults = {
  overload: () => Response.json({ error: { status: 'UNAVAILABLE', message: 'High demand' } }, { status: 503 }),
  connection: () => { throw new TypeError('Connection interrupted'); },
  truncated: () => Response.json({ candidates: [{ finishReason: 'MAX_TOKENS' }] }),
  malformed: () => Response.json({ candidates: [{ content: { parts: [{ text: '{' }] } }] }),
  invalid: stage => Response.json({ candidates: [{ content: { parts: [{ text: JSON.stringify(stage === 'plan'
    ? { ...plan, sessions: [] } : { ...validWorkout, blocks: [] }) }] } }] }),
  conflict: stage => Response.json({ candidates: [{ content: { parts: [{ text: JSON.stringify(stage === 'plan'
    ? { ...plan, sessions: [] } : { ...validWorkout, blocks: [{ name: 'Preparation', exercises: [{
      template_id: 'invented_reference', new_exercise: { name: 'March in Place', input_type: 'time' }, sets: 1, reps: '60 sec',
    }] }] }) }] } }] }),
  quota: () => Response.json({}, { status: 429 }),
};

let scenarios = 0;
for (const [kind, fault] of Object.entries(faults)) {
  // -1 is planning; 0..31 covers every possible workout position.
  for (let target = -1; target < 32; target++) {
    const job = createJob({ prompt: 'Build eight weeks, Monday Tuesday Thursday Friday.', options, facilityId: facility });
    let clock = 0;
    let failed = false;
    let activeBody;
    const calls = [];
    const retryEvents = [];
    const handler = createHandler({ env, logger: { error() {} }, fetcher: async (url, init) => {
      if (url.includes('generativelanguage')) {
        const index = activeBody.stage === 'plan' ? -1 : activeBody.session_index;
        calls.push(index);
        if (!failed && index === target) { failed = true; return fault(activeBody.stage); }
        return Response.json({ candidates: [{ content: { parts: [{ text: JSON.stringify(index === -1 ? plan : validWorkout) }] } }] });
      }
      assert.equal(init.headers.Authorization, 'Bearer fake-jwt');
      assert.ok(!init.method || init.method === 'POST' && url.includes('/rpc/'), 'generation must only read');
      if (url.endsWith('/auth/v1/user')) return Response.json({ id: 'coach' });
      if (url.endsWith('/rpc/get_current_facility_staff_access')) return Response.json({ allowed: true });
      if (url.includes('facility_members?')) return Response.json([{ id: 'membership' }]);
      if (url.includes('/rpc/')) return Response.json({ status: 'active', modules: [{ module_key: 'workouts', enabled: true }] });
      if (url.includes('exercise_templates?')) return Response.json([template]);
      throw new Error(`Unexpected read: ${url}`);
    } });
    const controls = { now: () => clock, pause: async ms => { clock += ms; },
      onProgress: p => { if (p.retrying) retryEvents.push(p); },
      request: async body => {
        activeBody = body;
        const res = await handler(new Request('https://preview.netlify.app/.netlify/functions/ai-workout', {
          method: 'POST', headers: { Authorization: 'Bearer fake-jwt' }, body: JSON.stringify(body),
        }));
        const payload = await res.json();
        if (!res.ok) throw Object.assign(new Error(payload.error), { retryable: payload.retryable === true });
        return payload;
      } };
    let result;
    if (kind === 'quota') {
      await assert.rejects(() => run(job, controls), /quota/i);
      assert.equal(job.sessions.length, Math.max(target, 0));
      assert.equal(retryEvents.length, 0, 'quota must wait for manual resume');
      result = await run(job, controls);
    } else {
      result = await run(job, controls);
      assert.equal(retryEvents.length, 1, `${kind} at ${target} automatically recovers`);
    }
    assert.equal(failed, true);
    assert.equal(result.program.workouts.length, 32);
    assert.equal(new Set(result.program.schedule.map(s => `${s.week_number}:${s.day_of_week}`)).size, 32);
    assert.deepEqual(calls, Array.from({ length: 33 }, (_, i) => i - 1).flatMap(i => i === target ? [i, i] : [i]),
      'only the failed step repeats, in schedule order');
    assert.ok(result.program.workouts.every(w => w.workout_blocks[0].workout_exercises[0].exercise_template_id === template.id));
    scenarios++;
  }
}

// Many intermittent failures must hit the shared budget, preserve accepted work,
// and continue on an explicit Resume without recreating earlier sessions.
const job = createJob({ prompt: 'Budget fixture', options, facilityId: facility });
const seen = new Set();
const accepted = [];
const controls = { now: () => 1000000, pause: async () => {}, request: async body => {
  if (body.stage === 'plan') return { plan };
  const index = body.session_index;
  if (!seen.has(index)) { seen.add(index); throw Object.assign(new Error('Temporary overload'), { retryable: true }); }
  accepted.push(index);
  return { workout: { title: String(index) }, draft: { title: String(index) }, session_index: index };
} };
await assert.rejects(() => run(job, controls), /overload/);
assert.equal(job.sessions.length, 6, 'six automatic recoveries exhaust the run budget');
while (job.sessions.length < 32) {
  try { await run(job, controls); } catch (error) { assert.match(error.message, /overload/); }
}
assert.deepEqual(accepted, Array.from({ length: 32 }, (_, i) => i), 'budget exhaustion/resume never duplicates accepted sessions');
console.log(`${scenarios} endpoint/coordinator failure scenarios passed, plus repeated retry-budget exhaustion/resume.`);
