import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { createHandler } from '../netlify/functions/ai-workout.mjs';
const window = {};
vm.runInNewContext(fs.readFileSync('js/coach/workouts/ai-program-generation.js', 'utf8'), { window, setTimeout, clearTimeout, DOMException });
const { createJob, run } = window.RipCityAIProgramGeneration;
const facility = '11111111-1111-4111-8111-111111111111';
const row = { id: '33333333-3333-4333-8333-333333333333', name: 'Single-Arm DB Row', equipment: 'Dumbbells', input_type: 'weight_reps' };
const options = { weeks: 4, days: [1,2,4,5] };
const plan = { name: 'Batch reliability', description: 'Coach review', sessions: Array.from({ length: 4 }, (_, index) =>
  options.days.map(day_of_week => ({ week_number: index + 1, day_of_week, title: 'Strength', brief: 'Preserve weekly row dose' }))).flat() };
const env = { AI_WORKOUT_ENABLED: 'true', GEMINI_API_KEY: 'fake-key', GEMINI_MODEL: 'fake-model',
  AI_SUPABASE_URL: 'https://xjgmjliqqkhfnqphigbk.supabase.co', AI_SUPABASE_PUBLISHABLE_KEY: 'public', AI_WORKOUT_ALLOWED_PROFILE_IDS: 'coach' };
const prompt = 'Available equipment: Dumbbells, bench, bands, bodyweight\nAll original weekly instructions stay authoritative.';
function fixture({ fault, at = 2, batchSize = 2, weeks = 4, days = [1,2,4,5] } = {}) {
  const scenarioOptions = { weeks, days };
  const programPlan = { ...plan, sessions: Array.from({ length: weeks }, (_, w) => days.map(day_of_week => ({ week_number: w+1, day_of_week, title: "Strength", brief: "Keep exact dose" }))).flat() };
  const job = createJob({ prompt, options: scenarioOptions, facilityId: facility });
  const calls = []; const checkpoints = []; let active; let failed = false; let clock = 0;
  const workout = index => ({ title: 'Upper', focus: 'Strength', description: 'Controlled rowing.', estimated_minutes: 30,
    blocks: [{ name: 'Main', exercises: [{ requested_name: 'One-Arm Dumbbell Row',
      ...(index % 2 ? { new_exercise: { name: 'One-Arm Dumbbell Row', equipment: 'Dumbbells', input_type: 'weight_reps' } } : { template_id: 'exercise_1' }),
      sets: [3,3,4,2][Math.floor(index / 4) % 4], reps: `${[8,10,8,8][Math.floor(index / 4) % 4]} per side`, rest_time: '60 sec', coach_note: 'Complete both sides before resting.' }] }] });
  const handler = createHandler({ env, logger: { error() {} }, fetcher: async (url, init) => {
    if (!url.includes('generativelanguage')) {
      assert.equal(init.headers.Authorization, 'Bearer fake-jwt');
      assert.ok(!init.method || init.method === 'POST' && url.includes('/rpc/'), 'generation never writes workouts');
      if (url.endsWith('/auth/v1/user')) return Response.json({ id: 'coach' });
      if (url.endsWith('/rpc/get_current_facility_staff_access')) return Response.json({ allowed: true });
      if (url.includes('facility_members?')) return Response.json([{ id: 'membership' }]);
      if (url.includes('/rpc/')) return Response.json({ status: 'active', modules: [{ module_key: 'workouts', enabled: true }] });
      if (url.includes('exercise_templates?')) return Response.json([row]);
      throw new Error('Unexpected database request');
    }
    calls.push(structuredClone(active));
    const providerBody = JSON.parse(init.body);
    const context = JSON.parse(providerBody.contents[0].parts[0].text);
    assert.equal(context.request, prompt, 'every batch retains the full original prompt');
    let result;
    if (active.stage === 'plan') {
      assert.equal(providerBody.generationConfig.maxOutputTokens, weeks * days.length > 32 ? 16000 : 6000);
      assert.equal(providerBody.generationConfig.responseJsonSchema.anyOf[0].properties.sessions.maxItems,84);
      result = programPlan;
    }
    else if (active.stage === 'batch') {
      assert.deepEqual(context.sessions.map(s => s.session_index), Array.from(active.session_indices));
      assert.equal(providerBody.generationConfig.maxOutputTokens, active.session_indices.length > 2 ? 16000 : 12000);
      result = { sessions: active.session_indices.map(session_index => ({ session_index, workout: workout(session_index) })).reverse() };
      if (!failed && active.session_indices[0] === at && fault) {
        failed = true;
        if (fault === 'overload' || fault === 'quota') return Response.json({ error: { status: fault === 'overload' ? 'UNAVAILABLE' : 'RESOURCE_EXHAUSTED', message: fault } }, { status: fault === 'overload' ? 503 : 429 });
        if (fault === 'timeout') throw new DOMException('Provider deadline', 'TimeoutError');
        if (fault === 'cutoff') return Response.json({ candidates: [{ finishReason: 'MAX_TOKENS' }] });
        if (fault === 'malformed') return Response.json({ candidates: [{ content: { parts: [{ text: '{' }] } }] });
        if (fault === 'description') result.sessions[1].workout.description = 'Block A: Rows, 3 sets of 8. Block B: More rows, rest 60 seconds.';
        if (fault === 'equipment') result.sessions[1].workout.blocks[0].exercises[0].coach_note = 'Use a kettlebell.';
        if (fault === 'missing') result.sessions.pop();
        if (fault === 'duplicate') result.sessions[1].session_index = result.sessions[0].session_index;
        if (fault === 'null-item') result.sessions[1] = null;
        if (fault === 'foreign') result.sessions[1].workout.blocks[0].exercises[0] = { template_id: '44444444-4444-4444-8444-444444444444', sets: 3, reps: '8' };
        if (fault === 'oversized') result.sessions[1].workout.blocks = Array(9).fill(result.sessions[1].workout.blocks[0]);
      }
    } else result = workout(active.session_index);
    return Response.json({ candidates: [{ content: { parts: [{ text: JSON.stringify(result) }] } }] });
  } });
  const controls = { batchSize, now: () => clock, pause: async ms => { clock += ms; },
    onCheckpoint: async state => { checkpoints.push(JSON.parse(JSON.stringify(state))); },
    request: async body => {
      active = body;
      const response = await handler(new Request('https://preview.netlify.app/.netlify/functions/ai-workout', {
        method: 'POST', headers: { Authorization: 'Bearer fake-jwt' }, body: JSON.stringify(body),
      }));
      const payload = await response.json();
      if (!response.ok) throw Object.assign(new Error(payload.error), { retryable: payload.retryable, batchFallback: payload.batchFallback });
      return payload;
    } };
  return { job, controls, calls, checkpoints };
}
const normal = fixture();
const completed = await run(normal.job, normal.controls);
assert.equal(normal.calls.length, 9, '16 sessions use one plan plus eight two-session requests');
assert.equal(completed.program.workouts.length, 16);
assert.equal(new Set(completed.program.schedule.map(s => s.workout_index)).size, 16);
assert.deepEqual(normal.checkpoints.map(state => state.sessions.length), [0,2,4,6,8,10,12,14,16]);
for (const [index, workout] of completed.program.workouts.entries()) {
  const exercise = workout.workout_blocks[0].workout_exercises[0];
  assert.equal(exercise.exercise_template_id, row.id, 'library alias normalization remains consistent inside and across batches');
  assert.equal(exercise.sets, [3,3,4,2][Math.floor(index / 4) % 4]);
  assert.equal(exercise.reps, `${[8,10,8,8][Math.floor(index / 4) % 4]}`);
  assert.equal(exercise.is_unilateral, true, 'per-side target is stored as the each-side flag');
}
for (const fault of ['missing','duplicate','null-item','foreign','oversized','cutoff','malformed','description','equipment']) {
  const scenario = fixture({ fault });
  const result = await run(scenario.job, scenario.controls);
  assert.equal(result.program.workouts.length, 16, fault);
  assert.equal(scenario.job.singleSessionFallback, true, 'bad batches permanently select individual sessions for this job');
  assert.deepEqual(scenario.calls.filter(call => call.stage === 'batch').map(call => call.session_indices), [[0,1],[2,3]]);
  assert.deepEqual(scenario.calls.filter(call => call.stage === 'session').map(call => call.session_index), Array.from({ length: 14 }, (_, i) => i + 2), 'invalid batch accepts neither workout and retains the completed prefix');
  assert.ok(!scenario.checkpoints.some(state => state.sessions.length === 3 && !state.singleSessionFallback));
}
const overload = fixture({ fault: 'overload' });
await run(overload.job, overload.controls);
assert.equal(overload.job.singleSessionFallback, undefined, '503 uses existing retries, not extra split requests');
assert.equal(overload.calls.length, 10);
const quota = fixture({ fault: 'quota' });
await assert.rejects(() => run(quota.job, quota.controls), /quota/);
assert.equal(quota.job.sessions.length, 2);
assert.equal(quota.job.singleSessionFallback, undefined);
await run(quota.job, quota.controls);
assert.equal(quota.calls.filter(call => call.stage === 'plan').length, 1);
assert.equal(quota.calls.filter(call => call.stage === 'batch' && call.session_indices[0] === 0).length, 1, 'resume never repeats a completed batch');
console.log('16 workouts in nine generation requests; exact doses, batch checkpoints, ordering, safe split, library isolation, quota and overload recovery passed');

const four = fixture({ batchSize: 4 });
const fourResult = await run(four.job, four.controls);
assert.equal(four.calls.length, 5, 'four-workout batches use one plan plus four batches for 16 sessions');
assert.deepEqual(four.checkpoints.map(state => state.sessions.length), [0,4,8,12,16]);
assert.equal(fourResult.program.workouts.length, 16);
for (const fault of ['missing','duplicate','foreign','oversized','cutoff','malformed','timeout']) {
  const scenario = fixture({ batchSize: 4, fault, at: 4 });
  const result = await run(scenario.job, scenario.controls);
  assert.equal(result.program.workouts.length, 16);
  assert.equal(scenario.job.singleSessionFallback, true);
  assert.deepEqual(scenario.calls.filter(call => call.stage === 'batch').map(call => call.session_indices), [[0,1,2,3],[4,5,6,7]]);
  assert.deepEqual(scenario.calls.filter(call => call.stage === 'session').map(call => call.session_index), Array.from({ length: 12 }, (_, i) => i+4));
}
const tail = fixture({ batchSize: 4, weeks: 1, days: [1,2,4] });
const tailResult = await run(tail.job, tail.controls);
assert.equal(tailResult.program.workouts.length, 3);
assert.equal(tail.calls.length, 2, 'a final partial batch requests exactly the remaining sessions');
assert.deepEqual(tail.calls[1].session_indices, [0,1,2]);
const fourQuota = fixture({ batchSize: 4, fault: 'quota', at: 4 });
await assert.rejects(() => run(fourQuota.job, fourQuota.controls), /quota/);
assert.equal(fourQuota.job.sessions.length, 4);
const restoredFour = JSON.parse(JSON.stringify(fourQuota.job));
await run(restoredFour, fourQuota.controls);
assert.equal(restoredFour.sessions.length, 16);
assert.equal(fourQuota.calls.filter(call => call.stage === 'batch' && call.session_indices[0] === 0).length, 1);
console.log('Four-workout batches: five requests, partial tails, checkpoint restoration and safe timeout/validation splitting passed');
const fourOverload = fixture({ batchSize: 4, fault: 'overload', at: 4 });
await run(fourOverload.job, fourOverload.controls);
assert.equal(fourOverload.job.singleSessionFallback, undefined, 'high-demand 503 never triggers single-workout fallback');
assert.equal(fourOverload.calls.length, 6);

for (const days of [[1,2,4,5],[1,2,3,4,5,6,7]]) {
  const twelve=fixture({weeks:12,days,batchSize:4});
  const result=await run(twelve.job,twelve.controls);
  assert.equal(result.program.schedule.length,12*days.length);
  assert.equal(result.program.workouts.length,12*days.length);
  assert.equal(result.program.schedule.at(-1).week_number,12);
  assert.equal(twelve.calls.length,1+Math.ceil(12*days.length/4));
  assert.equal(new Set(result.program.schedule.map(slot=>`${slot.week_number}:${slot.day_of_week}`)).size,12*days.length);
}
const twelveInterrupted=fixture({weeks:12,batchSize:4,fault:'quota',at:20});
await assert.rejects(()=>run(twelveInterrupted.job,twelveInterrupted.controls),/quota/);
assert.equal(twelveInterrupted.job.sessions.length,20);
const twelveRestored=JSON.parse(JSON.stringify(twelveInterrupted.job));
const twelveResult=await run(twelveRestored,twelveInterrupted.controls);
assert.equal(twelveResult.program.workouts.length,48);
assert.equal(twelveInterrupted.calls.filter(call=>call.stage==='batch'&&call.session_indices[0]===0).length,1,'12-week resume keeps completed batches');
console.log('12-week 48/84-session generation, large-plan budgets, distinct schedules, and checkpoint resume passed');
