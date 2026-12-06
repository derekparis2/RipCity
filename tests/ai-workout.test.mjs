import assert from 'node:assert/strict';
import { createHandler, validateDraft } from '../netlify/functions/ai-workout.mjs';
const facility = '11111111-1111-4111-8111-111111111111';
const group = '22222222-2222-4222-8222-222222222222';
const template = { id: '33333333-3333-4333-8333-333333333333', name: 'Dumbbell Row', input_type: 'weight_reps', description: 'Library instructions', video_url: '' };
const draft = { title: 'Upper body', focus: 'Strength', description: 'Coach to review', estimated_minutes: 40,
  blocks: [{ name: 'Strength', exercises: [{ template_id: template.id, sets: 3, reps: '8', rest_time: '60 sec', coach_note: 'Controlled reps' }] }] };
const env = { AI_WORKOUT_ENABLED: 'true', GEMINI_API_KEY: 'server-secret', GEMINI_MODEL: 'test-model',
  AI_SUPABASE_URL: 'https://xjgmjliqqkhfnqphigbk.supabase.co', AI_SUPABASE_PUBLISHABLE_KEY: 'public', AI_WORKOUT_ALLOWED_PROFILE_IDS: 'coach' };
const state = { memberships: [{ id: 'membership' }], groups: [{ id: group, name: '7pm group', program_key: 'athlete' }], library: [template],
  config: { status: 'active', modules: [{ module_key: 'workouts', enabled: true }], programs: [{ program_key: 'athlete', enabled: true, module_overrides: {} }] }, provider: draft, calls: [] };
const fetcher = async (url, options) => {
  state.calls.push({ url, options });
  if (url.includes('generativelanguage')) {
    assert.equal(options.headers['x-goog-api-key'], 'server-secret');
    if (state.provider === 'quota') return new Response('{}', { status: 429 });
    if (state.provider === 'invalid-json') return Response.json({ candidates: [] });
    return Response.json({ candidates: [{ content: { parts: [{ text: JSON.stringify(state.provider) }] } }] });
  }
  assert.equal(options.headers.Authorization, 'Bearer user-jwt');
  assert.ok(!options.method || options.method === 'POST' && url.endsWith('/rpc/get_facility_configuration'), 'only reads, no writes');
  if (url.endsWith('/auth/v1/user')) return Response.json({ id: 'coach' });
  if (url.includes('facility_members?')) return Response.json(state.memberships);
  if (url.includes('/rpc/')) return Response.json(state.config);
  if (url.includes('/groups?')) return Response.json(state.groups);
  if (url.includes('/exercise_templates?')) return Response.json(state.library);
  throw new Error(`Unexpected call: ${url}`);
};
const handler = createHandler({ env, fetcher });
const request = (body = {}, headers = { Authorization: 'Bearer user-jwt' }, host = 'preview.netlify.app') => new Request(`https://${host}/.netlify/functions/ai-workout`, {
  method: 'POST', headers, body: JSON.stringify({ facility_id: facility, group_id: group, prompt: 'Upper body for 7pm', ...body }) });
let response = await handler(request());
assert.equal(response.status, 200);
let payload = await response.json();
assert.equal(payload.workout.workout_blocks[0].workout_exercises[0].name, template.name);
assert.equal(payload.workout.workout_blocks[0].workout_exercises[0].input_type, 'weight_reps');
assert.ok(!JSON.stringify(payload).includes('server-secret'));
const providerCall = state.calls.find(row => row.url.includes('generativelanguage'));
assert.ok(!providerCall.options.body.includes('user-jwt'));
assert.ok(!providerCall.options.body.includes('video_url'));
assert.throws(() => validateDraft({ ...draft, blocks: [{ name: 'Bad', exercises: [{ ...draft.blocks[0].exercises[0], template_id: group }] }] }, [template]), /unavailable/);
assert.throws(() => validateDraft({ ...draft, estimated_minutes: 999 }, [template]), /duration/);
assert.throws(() => validateDraft({ ...draft, blocks: [] }, [template]), /blocks/);
assert.throws(() => validateDraft({ ...draft, blocks: [{ name: 'Bad', exercises: [{ ...draft.blocks[0].exercises[0], sets: 0 }] }] }, [template]), /set count/);
response = await handler(request({}, {})); assert.equal(response.status, 401);
response = await handler(request({}, undefined, 'onebetterperformance.com')); assert.equal(response.status, 503, 'staging config cannot use production host');
state.memberships = []; state.calls = [];
response = await handler(request()); assert.equal(response.status, 403); assert.ok(!state.calls.some(x => x.url.includes('generativelanguage')));
state.memberships = [{ id: 'membership' }]; state.groups = [];
response = await handler(request()); assert.equal(response.status, 403, 'foreign facility group rejected');
state.groups = [{ id: group, name: '7pm', program_key: 'athlete' }];
state.config.programs[0].module_overrides.workouts = false;
response = await handler(request()); assert.equal(response.status, 403);
state.config.programs[0].module_overrides = {}; state.config.modules[0].enabled = false;
response = await handler(request()); assert.equal(response.status, 403);
state.config.modules[0].enabled = true; state.library = [];
response = await handler(request()); assert.equal(response.status, 400, 'RLS/empty library blocks generation');
state.library = [template]; state.provider = 'quota';
response = await handler(request()); assert.equal(response.status, 429);
state.provider = 'invalid-json'; response = await handler(request()); assert.equal(response.status, 502);
state.provider = draft;
response = await handler(request({ draft })); assert.equal(response.status, 200, 'revisions supported');
response = await createHandler({ env: { ...env, AI_WORKOUT_ENABLED: 'false' }, fetcher })(request()); assert.equal(response.status, 503);
response = await createHandler({ env: { ...env, AI_WORKOUT_ALLOWED_PROFILE_IDS: '' }, fetcher })(request()); assert.equal(response.status, 403);
console.log('AI draft authorization, isolation, validation, revision, and failure checks passed');

const productionEnv = { ...env, AI_SUPABASE_URL: 'https://fdzmfohcuratbuitkwoy.supabase.co', AI_SUPABASE_PUBLISHABLE_KEY: 'production-public' };
response = await createHandler({ env: productionEnv, fetcher })(request({}, undefined, 'onebetterperformance.com'));
assert.equal(response.status, 200, 'explicitly configured and allowlisted production pilot works');
response = await createHandler({ env: productionEnv, fetcher })(request());
assert.equal(response.status, 503, 'production credentials cannot be used by a staging preview');
