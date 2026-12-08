import assert from 'node:assert/strict';
import { createJobRunner, isTrustedJobOrigin } from '../netlify/functions/lib/ai-job-runner.mjs';

const id = '11111111-1111-4111-8111-111111111111';
const facility = '22222222-2222-4222-8222-222222222222';
const env = { AI_PROGRAM_BATCH_SIZE: '1', AI_BACKGROUND_ENABLED: 'true', AI_WORKOUT_ENABLED: 'true', AI_SUPABASE_URL: 'https://xjgmjliqqkhfnqphigbk.supabase.co',
  AI_SUPABASE_PUBLISHABLE_KEY: 'public', URL: 'https://onebetterperformance-staging.netlify.app', SITE_NAME: 'onebetterperformance-staging' };
const plan = { name: 'Background fixture', description: '', sessions: [1,2,4,5].map(day_of_week =>
  ({ week_number: 1, day_of_week, title: 'Strength', brief: 'Rows' })) };
const input = { mode: 'program', prompt: 'Four sessions', options: { weeks: 1, days: [1,2,4,5] } };
const makeRequest = (host = 'deploy-preview-38--onebetterperformance-staging.netlify.app') => new Request(`https://${host}/.netlify/functions/ai-generation-background`, {
  method: 'POST', headers: { Authorization: 'Bearer transient-jwt' }, body: JSON.stringify({ job_id: id }),
});
function fixture({ failAt, yieldAfter = false, pauseAfter = null, batchSize = 1 } = {}) {
  let stored = { id, facility_id: facility, mode: 'program', input, checkpoint: {}, status: 'queued', worker: null };
  let clock = 0; let generationCalls = 0; const steps = []; const writes = []; let dispatches = 0;
  const fetcher = async (url, init) => {
    assert.equal(init.headers.Authorization, 'Bearer transient-jwt');
    if (url.includes('/.netlify/functions/')) { dispatches++; return new Response(null, { status: 202 }); }
    assert.match(url, /rpc\/ai_generation_job$/);
    const body = JSON.parse(init.body);
    if (body.p_action === 'claim') {
      if (stored.status !== 'queued') return Response.json(null);
      stored.status = 'running'; stored.worker = body.p_worker_id;
      return Response.json(stored);
    }
    assert.equal(body.p_action, 'checkpoint');
    if (stored.worker !== body.p_worker_id || stored.status !== 'running') return new Response('{}', { status: 403 });
    assert.ok(!JSON.stringify(body.p_payload).includes('transient-jwt'), 'JWT never enters saved state');
    writes.push(structuredClone(body.p_payload));
    stored = { ...stored, ...body.p_payload };
    if (body.p_payload.status !== 'running') stored.worker = null;
    if (pauseAfter !== null && stored.checkpoint.sessions.length === pauseAfter) {
      stored.status = 'paused'; stored.worker = null;
    }
    return Response.json({ id, status: stored.status });
  };
  const generate = async request => {
    generationCalls++;
    assert.equal(request.headers.get('authorization'), 'Bearer transient-jwt');
    const body = await request.json();
    if (body.stage === 'plan') return Response.json({ plan });
    if (body.stage === 'batch') return Response.json({ sessions: body.session_indices.map(session_index => {
      steps.push(session_index); return { session_index, workout: { title: `Session ${session_index}` }, draft: { title: `Session ${session_index}` } };
    }) });
    steps.push(body.session_index);
    if (body.session_index === failAt) return Response.json({ error: 'Quota exhausted', retryable: false }, { status: 429 });
    if (yieldAfter) clock = 601000;
    return Response.json({ session_index: body.session_index, workout: { title: `Session ${body.session_index}` }, draft: { title: `Session ${body.session_index}` } });
  };
  const run = createJobRunner({ env: { ...env, AI_PROGRAM_BATCH_SIZE: batchSize === 1 ? '1' : batchSize === 2 ? '2' : undefined }, fetcher, generate, logger: { warn() {}, error() {} }, pause: async ms => { clock += ms; }, now: () => clock, workerId: () => 'worker' });
  return { run, steps, writes, get stored() { return stored; }, get dispatches() { return dispatches; }, get generationCalls() { return generationCalls; },
    resume() { stored.status = 'queued'; }, clearFailure() { failAt = undefined; }, resetClock() { yieldAfter = false; } };
}
const complete = fixture();
await complete.run(makeRequest());
assert.equal(complete.stored.status, 'ready');
assert.equal(complete.stored.result.program.workouts.length, 4);
assert.equal(complete.stored.result.import_id, id, 'approval identity is durable');
assert.deepEqual(complete.steps, [0,1,2,3]);
await complete.run(makeRequest());
assert.equal(complete.steps.length, 4, 'duplicate worker delivery cannot regenerate ready jobs');
assert.ok(complete.writes.some(write => write.checkpoint.sessions.length === 2));

const failed = fixture({ failAt: 2 });
await failed.run(makeRequest());
assert.equal(failed.stored.status, 'failed');
assert.equal(failed.stored.checkpoint.sessions.length, 2);
await failed.run(makeRequest());
assert.deepEqual(failed.steps, [0,1,2], 'duplicate delivery does not restart a failed/quota-exhausted job');
failed.clearFailure(); failed.resume();
await failed.run(makeRequest());
assert.deepEqual(failed.steps, [0,1,2,2,3], 'explicit resume preserves previous sessions');
assert.equal(failed.stored.status, 'ready');

const paused = fixture({ pauseAfter: 1 });
await paused.run(makeRequest());
assert.equal(paused.stored.status, 'paused');
assert.deepEqual(paused.steps, [0], 'revoking the lease stops additional provider calls');

const yielded = fixture({ yieldAfter: true });
await yielded.run(makeRequest());
assert.equal(yielded.stored.status, 'queued');
assert.equal(yielded.stored.checkpoint.sessions.length, 1);
assert.equal(yielded.dispatches, 1, 'long jobs enqueue a successor before the platform deadline');
yielded.resetClock(); await yielded.run(makeRequest());
assert.equal(yielded.stored.status, 'ready');
assert.deepEqual(yielded.steps, [0,1,2,3]);

const wrongHost = fixture();
await wrongHost.run(makeRequest('evil.example'));
assert.equal(wrongHost.writes.length, 0);
assert.equal(wrongHost.stored.status, 'queued', 'untrusted hosts cannot receive forwarded credentials');
await wrongHost.run(makeRequest('onebetterperformance.com'));
assert.equal(wrongHost.stored.status, 'queued', 'staging config cannot act on a production hostname');
console.log('Background completion, checkpoints, explicit resume, duplicate delivery, Pause, continuation, and environment isolation passed');

assert.equal(env.DEPLOY_URL, undefined);
assert.equal(env.DEPLOY_PRIME_URL, undefined);
assert.equal(isTrustedJobOrigin('https://deploy-preview-38--onebetterperformance-staging.netlify.app', env), true, 'preview startup works with runtime variables only');
assert.equal(isTrustedJobOrigin('https://6b175e49b30fe4d6587c6191--onebetterperformance-staging.netlify.app', env), true);
for (const origin of ['https://deploy-preview-38--another-site.netlify.app',
  'https://deploy-preview-38--onebetterperformance-staging.netlify.app.evil.example',
  'http://deploy-preview-38--onebetterperformance-staging.netlify.app',
  'https://evil--onebetterperformance-staging.netlify.app']) {
  assert.equal(isTrustedJobOrigin(origin, env), false, 'preview authorization is restricted to this site and recognized deployment formats');
}
console.log('Runtime-only preview authorization and lookalike/foreign-origin rejection passed');

const batchedWorker = fixture({ batchSize: 2 });
await batchedWorker.run(makeRequest());
assert.equal(batchedWorker.stored.status, 'ready');
assert.equal(batchedWorker.stored.result.program.workouts.length, 4);
assert.equal(batchedWorker.generationCalls, 3, 'background worker defaults to one plan plus two batches for four workouts');
assert.ok(batchedWorker.writes.some(write => write.checkpoint.sessions.length === 2));
console.log('Background batching publishes the complete preview and checkpoints each accepted pair');

const fourWorker = fixture({ batchSize: 4 });
await fourWorker.run(makeRequest());
assert.equal(fourWorker.stored.status, 'ready');
assert.equal(fourWorker.stored.result.program.workouts.length, 4);
assert.equal(fourWorker.generationCalls, 2, 'default worker generates four workouts in one batch after planning');
console.log('Four-workout background default and two-workout override passed');
