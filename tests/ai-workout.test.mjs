import assert from 'node:assert/strict';
import { createHandler, validateDraft, validateProgram } from '../netlify/functions/ai-workout.mjs';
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
  assert.ok(!options.method || options.method === 'POST' && url.includes('/rpc/'), 'only reads, no writes');
  if (url.endsWith('/auth/v1/user')) return Response.json({ id: 'coach' });
  if (url.includes('facility_members?')) return Response.json(state.memberships);
  if (url.endsWith('/rpc/get_current_facility_staff_access')) return Response.json({ allowed: state.staffAllowed !== false });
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
response = await handler(request()); assert.equal(response.status, 400, 'unknown template rejected even with empty library');
state.staffAllowed = false; response = await handler(request()); assert.equal(response.status, 403, 'expired support rejected independently of library'); state.staffAllowed = true;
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

const proposal = { name: 'New Cable Row', input_type: 'weight_reps', description: 'Controlled row', equipment: 'Cable', category: 'Pull' };
const newDraft = structuredClone(draft);
newDraft.blocks[0].exercises[0] = { ...draft.blocks[0].exercises[0], template_id: undefined, new_exercise: proposal };
const proposedWorkout = validateDraft(newDraft, []);
assert.equal(proposedWorkout.workout_blocks[0].workout_exercises[0].new_exercise.name, proposal.name);
assert.equal(proposedWorkout.workout_blocks[0].workout_exercises[0].video_url, '');
newDraft.blocks[0].exercises[0].new_exercise.name = template.name;
assert.equal(validateDraft(newDraft, [template]).workout_blocks[0].workout_exercises[0].exercise_template_id, template.id, 'matching names reuse existing library');
const program = { name: 'Four week upper', description: 'Review progression', duration_weeks: 2, workouts: [draft],
 schedule: [{ week_number: 1, day_of_week: 1, workout_index: 0 }, { week_number: 2, day_of_week: 1, workout_index: 0 }] };
const options = { weeks: 2, days: [1] };
assert.equal(validateProgram(program, [template], options).schedule.length, 2);
assert.throws(() => validateProgram({ ...program, schedule: [program.schedule[0]] }, [template], options), /every selected/);
assert.throws(() => validateProgram({ ...program, schedule: [program.schedule[0], program.schedule[0]] }, [template], options), /duplicate/);
assert.throws(() => validateProgram({ ...program, duration_weeks: 3 }, [template], options), /duration/);
assert.throws(() => validateProgram({ ...program, workouts: [draft, draft] }, [template], options), /Every generated/);
assert.throws(() => validateProgram(program, [template], { weeks: 8, days: [1,2,3,4,5] }), /32 scheduled/);
state.provider = program;
response = await handler(request({ mode: 'program', options })); assert.equal(response.status, 200);
payload = await response.json(); assert.equal(payload.program.schedule.length, 2); assert.equal(payload.draft.workouts[0].blocks[0].exercises[0].template_id, template.id);
response = await handler(request({ mode: 'program', options, draft: payload.draft })); assert.equal(response.status, 200, 'full program revisions validated');
console.log('AI program coverage, new exercises, duplicate days, bounds, and revisions passed');
