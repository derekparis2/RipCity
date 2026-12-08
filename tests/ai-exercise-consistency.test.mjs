import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { validateDraft, validateExerciseBindings, exerciseNameKey, sessionTitle } from '../netlify/functions/ai-workout.mjs';
const row = { id: '33333333-3333-4333-8333-333333333333', name: 'Single-Arm DB Row', equipment: 'Dumbbell', input_type: 'weight_reps' };
const rdl = { id: '44444444-4444-4444-8444-444444444444', name: 'Romanian Deadlift', equipment: 'Barbell or dumbbells', input_type: 'weight_reps' };
const library = [row, rdl];
const prescription = { sets: 4, reps: '8 per side', rest_time: '60 sec', coach_note: 'Complete both sides before resting.' };
const sourceWorkout = exercise => ({ title: 'Week 3 Monday — Upper', focus: 'Strength', estimated_minutes: 40,
  blocks: [{ name: 'Main', exercises: [{ ...prescription, ...exercise }] }] });
const onlyExercise = value => value.workout_blocks[0].workout_exercises[0];
const proposal = { name: 'Dumbbell Romanian Deadlift', input_type: 'weight_reps', equipment: 'Dumbbells', description: 'Controlled hinge' };
assert.equal(exerciseNameKey('One-Arm Dumbbell Row'), exerciseNameKey('Single-Arm DB Row'));
assert.notEqual(exerciseNameKey('Dumbbell Romanian Deadlift'), exerciseNameKey('Barbell Romanian Deadlift'));
assert.notEqual(exerciseNameKey('Incline DB Bench Press'), exerciseNameKey('DB Bench Press'));
const reused = onlyExercise(validateDraft(sourceWorkout({ requested_name: 'One-Arm Dumbbell Row',
  new_exercise: { name: 'One-Arm Dumbbell Row', input_type: 'weight_reps', equipment: 'Dumbbells' } }), library));
assert.equal(reused.exercise_template_id, row.id, 'narrow spelling aliases reuse a verified local exercise');
assert.equal(reused.new_exercise, null);
assert.match(reused.coach_note, /Equipment: dumbbells/);
assert.equal(reused.sets, 4); assert.equal(reused.reps, '8'); assert.equal(reused.is_unilateral, true);

const firstExisting = validateExerciseBindings([{ requested_name: 'Dumbbell Romanian Deadlift', template_id: rdl.id }], library);
const laterProposal = onlyExercise(validateDraft(sourceWorkout({ requested_name: 'Dumbbell Romanian Deadlift', new_exercise: proposal }), library, firstExisting));
assert.equal(laterProposal.exercise_template_id, rdl.id, 'later proposals retain the previously verified choice');
assert.equal(laterProposal.new_exercise, null);
assert.match(laterProposal.coach_note, /Equipment: dumbbells/);
const firstProposal = validateExerciseBindings([{ requested_name: 'Dumbbell Romanian Deadlift', new_exercise: proposal }], library);
const laterExisting = onlyExercise(validateDraft(sourceWorkout({ requested_name: 'Dumbbell Romanian Deadlift', template_id: rdl.id }), library, firstProposal));
assert.equal(laterExisting.exercise_template_id, null, 'a proposed variant stays consistent instead of alternating library sources');
assert.equal(laterExisting.new_exercise.name, proposal.name);
const barbell = onlyExercise(validateDraft(sourceWorkout({ requested_name: 'Barbell Romanian Deadlift', template_id: rdl.id }), library, firstProposal));
assert.equal(barbell.exercise_template_id, rdl.id, 'equipment variants have separate identities');
assert.match(barbell.coach_note, /Equipment: barbell/);
assert.throws(() => validateDraft(sourceWorkout({ requested_name: 'Barbell Row', template_id: row.id }), library), /incompatible equipment/);
assert.throws(() => validateExerciseBindings([{ requested_name: row.name, template_id: '55555555-5555-4555-8555-555555555555' }], library), /unavailable library reference/);
assert.throws(() => validateDraft(sourceWorkout({ template_id: '55555555-5555-4555-8555-555555555555', new_exercise: proposal }), library, firstExisting), /conflicting/,
  'bindings never rehabilitate an unknown/foreign source');
assert.throws(() => validateDraft(sourceWorkout({ new_exercise: { name: row.name, input_type: 'time' } }), library), /ambiguous/);

for (const title of ['Upper Strength', 'Week 1 Monday — Upper Strength', 'Week 1 Monday — Week 1 Monday — Upper Strength', 'week 2 friday: Upper Strength']) {
  const normalized = sessionTitle(title, 1, 'Monday');
  assert.equal(normalized, 'Week 1 Monday — Upper Strength');
  assert.equal(sessionTitle(normalized, 1, 'Monday'), normalized, 'formatting is idempotent');
}
assert.ok(sessionTitle('A'.repeat(120), 1, 'Monday').length <= 120);

const window = {};
vm.runInNewContext(fs.readFileSync('js/coach/workouts/ai-program-generation.js', 'utf8'), { window, setTimeout, clearTimeout, DOMException });
const fixture = { sessions: [{ draft: sourceWorkout({ requested_name: 'One-Arm Dumbbell Row', template_id: row.id }),
  workout: validateDraft(sourceWorkout({ requested_name: 'One-Arm Dumbbell Row', template_id: row.id }), library) }] };
const bindings = window.RipCityAIProgramGeneration.exerciseBindings(fixture);
assert.equal(bindings[0].requested_name, 'One-Arm Dumbbell Row');
assert.equal(bindings[0].template_id, row.id);
assert.ok(!('sets' in bindings[0]), 'cross-session choices do not carry last week’s dose');
const restored = JSON.parse(JSON.stringify(fixture));
assert.deepEqual(JSON.parse(JSON.stringify(window.RipCityAIProgramGeneration.exerciseBindings(restored))), JSON.parse(JSON.stringify(bindings)), 'mapping survives checkpoint/reload');
console.log('Verified spelling aliases, stable program sources, explicit equipment, variant isolation, foreign-reference rejection, and idempotent titles passed');
