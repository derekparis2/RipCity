import assert from 'node:assert/strict';
import { createHandler, validateDraft, validateProgram, validateProgramPlan } from '../netlify/functions/ai-workout.mjs';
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
assert.throws(() => validateProgram(program, [template], { weeks: 13, days: [1,2,3,4,5] }), /84 scheduled/);
state.provider = program;
response = await handler(request({ mode: 'program', options })); assert.equal(response.status, 200);
payload = await response.json(); assert.equal(payload.program.schedule.length, 2); assert.equal(payload.draft.workouts[0].blocks[0].exercises[0].template_id, template.id);
response = await handler(request({ mode: 'program', options, draft: payload.draft })); assert.equal(response.status, 200, 'full program revisions validated');
console.log('AI program coverage, new exercises, duplicate days, bounds, and revisions passed');

const sessions16 = Array.from({ length: 4 }, (_, w) => [1,2,4,5].map(day_of_week => ({ week_number: w+1, day_of_week, title: `Week ${w+1}`, brief: 'Follow the source prescription' }))).flat();
const options16 = { weeks: 4, days: [1,2,4,5] };
const plan16 = { name: 'H2K FORCE + ELASTICITY', description: 'Original prescriptions', sessions: sessions16 };
assert.equal(validateProgramPlan(plan16, options16).sessions.length, 16);
const program16 = { name: plan16.name, description: '', duration_weeks: 4, workouts: sessions16.map(() => draft), schedule: sessions16.map((s, workout_index) => ({ week_number: s.week_number, day_of_week: s.day_of_week, workout_index })) };
assert.equal(validateProgram(program16, [template], options16).workouts.length, 16);
state.provider = plan16;
response = await handler(request({ mode: 'program', stage: 'plan', options: options16 }));
assert.equal(response.status, 200); assert.equal((await response.json()).plan.sessions.length, 16);
state.provider = draft;
response = await handler(request({ mode: 'program', stage: 'session', options: options16, plan: plan16, session_index: 8 }));
assert.equal(response.status, 200); const singleSession = await response.json(); assert.equal(singleSession.session_index, 8); assert.match(singleSession.workout.title, /Week 3 Monday/);
response = await handler(request({ mode: 'program', stage: 'session', options: options16, plan: plan16, session_index: 99 }));
assert.equal(response.status, 400);
console.log('16-workout capacity and per-session server generation checks passed');

const largerProgram = structuredClone(program16);
largerProgram.workouts.forEach(w => { w.blocks[0].exercises = Array.from({ length: 10 }, () => structuredClone(draft.blocks[0].exercises[0])); });
assert.equal(validateProgram(largerProgram, [template], options16).workouts.length, 16, '160 exercises exceed the old 120 cap and are now supported');

const optionalFields = structuredClone(draft);
optionalFields.description = null;
optionalFields.blocks[0].exercises[0].reps = 8;
optionalFields.blocks[0].exercises[0].rest_time = null;
delete optionalFields.blocks[0].exercises[0].coach_note;
const normalized = validateDraft(optionalFields, [template]);
assert.equal(normalized.description, '');
assert.equal(normalized.workout_blocks[0].workout_exercises[0].reps, '8');
assert.equal(normalized.workout_blocks[0].workout_exercises[0].rest_time, '');
assert.equal(normalized.workout_blocks[0].workout_exercises[0].coach_note, '');
assert.throws(() => validateDraft({ ...draft, title: null }, [template]), /workout title/);
const invalidNote = structuredClone(draft); invalidNote.blocks[0].exercises[0].coach_note = ['wrong structure'];
assert.throws(() => validateDraft(invalidNote, [template]), /Dumbbell Row: coach note/);
assert.throws(() => validateDraft({ ...draft, title: 'x'.repeat(121) }, [template]), /workout title longer than 120/);
state.provider = optionalFields;
response = await handler(request()); assert.equal(response.status, 200);
assert.ok(JSON.parse(state.calls.filter(c => c.url.includes('generativelanguage')).at(-1).options.body).generationConfig.responseJsonSchema, 'provider receives structured output schema');
console.log('Optional null/missing fields, numeric targets, and field-specific validation checks passed');

let schemaAttempts = 0;
const compatibilityHandler = createHandler({ env, fetcher: async (url, options) => {
  if (url.includes('generativelanguage')) {
    schemaAttempts++;
    if (schemaAttempts === 1) return Response.json({ error: { status: 'INVALID_ARGUMENT', message: 'responseJsonSchema.anyOf is unsupported' } }, { status: 400 });
    assert.equal(JSON.parse(options.body).generationConfig.responseJsonSchema, undefined);
    assert.equal(JSON.parse(options.body).generationConfig.responseMimeType, 'application/json');
  }
  return fetcher(url, options);
} });
response = await compatibilityHandler(request());
assert.equal(response.status, 200);
assert.equal(schemaAttempts, 2, 'schema incompatibility gets one JSON-only retry');
let rejectedAttempts = 0;
const logs = [];
const rejectedHandler = createHandler({ env, logger: { error: (...args) => logs.push(args) }, fetcher: async (url, options) => {
  if (url.includes('generativelanguage')) {
    rejectedAttempts++;
    return Response.json({ error: { status: 'INVALID_ARGUMENT', message: 'maxOutputTokens rejected server-secret Bearer user-jwt' } }, { status: 400 });
  }
  return fetcher(url, options);
} });
response = await rejectedHandler(request());
assert.equal(response.status, 502);
const errorText = JSON.stringify(await response.json());
assert.match(errorText, /INVALID_ARGUMENT/);
assert.match(errorText, /maxOutputTokens/);
assert.ok(!errorText.includes('server-secret') && !errorText.includes('user-jwt'));
assert.ok(!JSON.stringify(logs).includes('server-secret') && !JSON.stringify(logs).includes('user-jwt'));
assert.equal(rejectedAttempts, 1, 'unrelated errors are not automatically retried');
console.log('Provider schema compatibility, detailed errors, and credential redaction checks passed');

const aliasedDraft = structuredClone(draft);
aliasedDraft.blocks[0].exercises[0].template_id = 'exercise_1';
assert.equal(validateDraft(aliasedDraft, [template]).workout_blocks[0].workout_exercises[0].exercise_template_id, template.id, 'short provider aliases become canonical facility UUIDs');
aliasedDraft.blocks[0].exercises[0].template_id = 'exercise_999';
assert.throws(() => validateDraft(aliasedDraft, [template]), /block 1, exercise 1.*Resume.*completed sessions are kept/);
state.provider = structuredClone(draft); state.provider.blocks[0].exercises[0].template_id = 'exercise_1';
response = await handler(request()); assert.equal(response.status, 200);
const canonicalResponse = await response.json();
assert.equal(canonicalResponse.draft.blocks[0].exercises[0].template_id, template.id);
const aliasRequest = JSON.parse(state.calls.filter(c => c.url.includes('generativelanguage')).at(-1).options.body);
assert.match(aliasRequest.contents[0].parts[0].text, /exercise_1/);
console.log('Short library reference generation and canonical facility mapping checks passed');

const bothFields = structuredClone(draft);
bothFields.blocks[0].exercises[0].template_id = 'exercise_1';
bothFields.blocks[0].exercises[0].new_exercise = { name: 'Unrequested duplicate', input_type: 'custom' };
const existingWins = validateDraft(bothFields, [template]).workout_blocks[0].workout_exercises[0];
assert.equal(existingWins.exercise_template_id, template.id);
assert.equal(existingWins.name, template.name);
assert.equal(existingWins.input_type, template.input_type);
assert.equal(existingWins.new_exercise, null, 'valid local template wins without proposing a duplicate');
bothFields.blocks[0].exercises[0].template_id = group;
assert.throws(() => validateDraft(bothFields, [template]), /conflicting library references.*Resume/);
state.provider = structuredClone(draft);
state.provider.blocks[0].exercises[0].new_exercise = { name: 'Unrequested duplicate', input_type: 'custom' };
response = await handler(request()); assert.equal(response.status, 200);
const normalizedBoth = await response.json();
assert.equal(normalizedBoth.draft.blocks[0].exercises[0].template_id, template.id);
assert.ok(!('new_exercise' in normalizedBoth.draft.blocks[0].exercises[0]), 'saved/revision payload contains exactly one exercise source');
console.log('Mixed AI fields normalize to verified local templates; foreign references stay rejected');

state.groups = []; state.calls = []; state.provider = draft;
response = await handler(request({ group_id: null })); assert.equal(response.status, 200, 'workout generation needs no group');
assert.ok(!state.calls.some(call => call.url.includes('/groups?')), 'no roster/group lookup for unassigned drafting');
state.provider = plan16;
response = await handler(request({ group_id: undefined, mode: 'program', stage: 'plan', options: options16 }));
assert.equal(response.status, 200, 'program planning needs no group');
console.log('Unassigned workout and program generation retain facility authorization');

const silentLogger = { error() {} };
for (const [status, code, retryable] of [[503,'UNAVAILABLE',true],[500,'INTERNAL',true],[400,'INVALID_ARGUMENT',false],[403,'PERMISSION_DENIED',false],[429,'RESOURCE_EXHAUSTED',false]]) {
  const classify = createHandler({ env, logger: silentLogger, fetcher: async (url, options) => {
    if (url.includes('generativelanguage')) return Response.json({ error: { status: code, message: 'Temporary upstream failure' } }, { status });
    return fetcher(url, options);
  } });
  const classified = await classify(request({ group_id: null }));
  assert.equal((await classified.json()).retryable, retryable, `${status} retry classification`);
}
state.provider = 'invalid-json';
response = await handler(request({ group_id: null }));
assert.equal((await response.json()).retryable, true, 'incomplete generation is retryable');
console.log('Provider availability, quota, permission and incomplete-output retry metadata checks passed');

state.provider = draft;
await handler(request({ group_id: null }));
const sourceRequest = JSON.parse(state.calls.filter(c => c.url.includes('generativelanguage')).at(-1).options.body);
const sourceSchema = sourceRequest.generationConfig.responseJsonSchema.anyOf[0].properties.blocks.items.properties.exercises.items;
// Evaluate the source-only branches plus the template enum; a source must fit
// at least one branch, not just be mentioned in the natural-language prompt.
const acceptsSource = value => sourceSchema.anyOf.some(branch =>
  branch.required.every(key => key in value) && Object.entries(branch.properties).every(([key, schema]) =>
    !(key in value) || (schema.type === 'null' ? value[key] === null : schema.type === 'string'
      ? typeof value[key] === 'string' : value[key] !== null && typeof value[key] === 'object'))
) && (!('template_id' in value) || sourceSchema.properties.template_id.enum.includes(value.template_id));
assert.equal(acceptsSource({ template_id: 'exercise_1' }), true);
assert.equal(acceptsSource({ template_id: 'exercise_1', new_exercise: null }), true);
assert.equal(acceptsSource({ template_id: null, new_exercise: proposal }), true);
assert.equal(acceptsSource({ new_exercise: proposal }), true);
assert.equal(acceptsSource({ template_id: 'exercise_1', new_exercise: proposal }), false);
assert.equal(acceptsSource({ template_id: 'invented_reference', new_exercise: proposal }), false);
assert.equal(acceptsSource({ template_id: null, new_exercise: null }), false);
assert.equal(acceptsSource({}), false);
state.provider = structuredClone(draft);
state.provider.blocks[0].exercises[0] = { template_id: 'invented_reference', new_exercise: proposal, sets: 1, reps: '60 sec' };
response = await handler(request({ group_id: null }));
const conflict = await response.json();
assert.equal(response.status, 400);
assert.equal(conflict.retryable, true);
assert.match(conflict.error, /conflicting library references in block 1, exercise 1/);
console.log('Exercise source schema excludes mixed sources; invalid references still fail safely and allow retry');

const genericRdl = { ...template, name: 'Romanian Deadlift', equipment: 'Barbell or dumbbells' };
state.library = [genericRdl];
state.provider = { ...draft, title: 'Week 1 Monday — Week 1 Monday — Lower Strength', blocks: [{ name: 'Strength', exercises: [{
  requested_name: 'Dumbbell Romanian Deadlift', new_exercise: { name: 'Dumbbell Romanian Deadlift', input_type: 'weight_reps', equipment: 'Dumbbells' },
  sets: 3, reps: '8', rest_time: '60 sec', coach_note: 'Controlled hinge',
}] }] };
const consistencyRequest = { group_id: null, mode: 'program', stage: 'session', options: { weeks: 1, days: [1] },
  plan: { name: 'Consistency', sessions: [{ week_number: 1, day_of_week: 1, title: 'Lower Strength', brief: 'Dumbbell hinge' }] }, session_index: 0,
  exercise_bindings: [{ requested_name: 'Dumbbell Romanian Deadlift', template_id: genericRdl.id }],
};
response = await handler(request(consistencyRequest));
assert.equal(response.status, 200);
const consistent = await response.json();
assert.equal(consistent.workout.title, 'Week 1 Monday — Lower Strength');
assert.equal(consistent.draft.blocks[0].exercises[0].template_id, genericRdl.id);
assert.equal(consistent.draft.blocks[0].exercises[0].requested_name, 'Dumbbell Romanian Deadlift');
assert.match(consistent.draft.blocks[0].exercises[0].coach_note, /Equipment: dumbbells/);
const sent = JSON.parse(JSON.parse(state.calls.filter(call => call.url.includes('generativelanguage')).at(-1).options.body).contents[0].parts[0].text);
assert.equal(sent.exercise_bindings[0].template_id, 'exercise_1', 'provider sees a verified short reference');
const providerCalls = state.calls.filter(call => call.url.includes('generativelanguage')).length;
response = await handler(request({ ...consistencyRequest, exercise_bindings: [{ requested_name: 'Dumbbell Romanian Deadlift', template_id: group }] }));
assert.equal(response.status, 400);
assert.equal(state.calls.filter(call => call.url.includes('generativelanguage')).length, providerCalls, 'foreign binding rejected before provider call');
console.log('Session endpoint applies verified program choices, preserves equipment, cleans titles and rejects foreign bindings');

// Description guidance is part of the provider request for all drafting paths.
state.library = [template]; state.provider = draft;
await handler(request({ group_id: null }));
let descriptionInstruction = JSON.parse(state.calls.filter(call => call.url.includes('generativelanguage')).at(-1).options.body).systemInstruction.parts[0].text;
assert.match(descriptionInstruction, /1-2 short, coach-facing sentences/);
assert.match(descriptionInstruction, /Never paste the block\/exercise list/);
assert.match(descriptionInstruction, /Preserve an explicitly supplied description/);
assert.match(descriptionInstruction, /Do not invent effort targets or benefits/);
assert.match(descriptionInstruction, /session-wide effort target/);
state.provider = { name: 'Short summary fixture', sessions: [{ week_number: 1, day_of_week: 1, title: 'Upper', brief: 'Strength' }] };
await handler(request({ group_id: null, mode: 'program', stage: 'plan', options: { weeks: 1, days: [1] } }));
descriptionInstruction = JSON.parse(state.calls.filter(call => call.url.includes('generativelanguage')).at(-1).options.body).systemInstruction.parts[0].text;
assert.match(descriptionInstruction, /program description in 1-2 short/);
assert.match(descriptionInstruction, /Do not paste session briefs/);
console.log('Description instructions cover concise summaries, explicit coach wording and effort, and no invented benefits');
