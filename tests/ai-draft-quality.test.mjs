import assert from 'node:assert/strict';
import { validateDraft, polishGeneratedWorkout } from '../netlify/functions/ai-workout.mjs';
const library = [
  { id: 'goblet', name: 'Goblet Squat', input_type: 'weight_reps', equipment: 'Dumbbell or kettlebell' },
  { id: 'march', name: 'March in Place', input_type: 'time', equipment: 'Bodyweight' },
];
const prompt = 'Available equipment: Dumbbells, bench, resistance bands, bodyweight\nUse manageable weights that leave approximately 3 repetitions in reserve.';
const makeRaw = () => ({ title: 'Lower Strength', focus: 'Lower-body strength', description: 'Build lower-body strength with controlled working sets.', estimated_minutes: 40,
  blocks: [{ name: 'Preparation', exercises: [{ template_id: 'march', requested_name: 'March in Place', sets: 1, reps: '60 seconds', rest_time: 'Rest rest: 15 seconds afterward', coach_note: 'Equipment: Bodyweight. Leave about 3 reps in reserve.' }] },
    { name: 'Main Work', exercises: [{ template_id: 'goblet', requested_name: 'Goblet Squat', sets: 4, reps: '8', rest_time: 'rest 60 seconds after each set', coach_note: 'Use a dumbbell or kettlebell. Leave approximately 3 repetitions in reserve.' }] }] });
const raw = makeRaw();
const cleaned = polishGeneratedWorkout(validateDraft(raw, library), prompt);
const timed = cleaned.workout_blocks[0].workout_exercises[0];
const weighted = cleaned.workout_blocks[1].workout_exercises[0];
assert.equal(timed.rest_time, '15 seconds afterward');
assert.equal(weighted.rest_time, '60 seconds after each set');
assert.equal(timed.coach_note, 'Equipment: Bodyweight.');
assert.match(weighted.coach_note, /Use a dumbbell\./);
assert.ok(!/kettlebell/i.test(weighted.coach_note));
assert.match(weighted.coach_note, /3 repetitions in reserve/);
assert.equal(timed.reps, '60 seconds'); assert.equal(timed.sets, 1);
assert.equal(weighted.reps, '8'); assert.equal(weighted.sets, 4);
assert.equal(weighted.exercise_template_id, 'goblet');
assert.ok(raw.blocks[1].exercises[0].coach_note.includes('kettlebell'), 'cleanup does not mutate the raw proposal or library');
assert.equal(library[0].equipment, 'Dumbbell or kettlebell');

const both = polishGeneratedWorkout(validateDraft(makeRaw(), library), prompt.replace('Dumbbells, bench', 'Dumbbells, kettlebells, bench'));
assert.match(both.workout_blocks[1].workout_exercises[0].coach_note, /dumbbell or kettlebell/);
const noInventory = polishGeneratedWorkout(validateDraft(makeRaw(), library), 'General strength');
assert.match(noInventory.workout_blocks[1].workout_exercises[0].coach_note, /kettlebell/, 'no inventory is invented for free-form requests');
const wrongEquipment = makeRaw(); wrongEquipment.blocks[1].exercises[0].coach_note = 'Use a kettlebell for every set.';
assert.throws(() => polishGeneratedWorkout(validateDraft(wrongEquipment, library), prompt), /outside the available equipment list/,
  'mandatory incompatible equipment is rejected rather than silently substituted');
const namedVariant = makeRaw(); namedVariant.blocks[1].exercises[0].requested_name = 'Kettlebell Goblet Squat';
assert.throws(() => polishGeneratedWorkout(validateDraft(namedVariant, library), prompt), /outside the available equipment list/);
const explicitRir = polishGeneratedWorkout(validateDraft(makeRaw(), library), prompt + '\nMarch in Place: 60 seconds. Leave about 3 reps in reserve.');
assert.match(explicitRir.workout_blocks[0].workout_exercises[0].coach_note, /3 reps in reserve/, 'explicit coach instructions remain intact');
const complexRir = makeRaw(); complexRir.blocks[0].exercises[0].coach_note = 'Keep moving with 3 reps in reserve while marching.';
assert.throws(() => polishGeneratedWorkout(validateDraft(complexRir, library), prompt), /timed exercise/,
  'complex mixed instructions are regenerated instead of deleting other content');

const dump = makeRaw(); dump.description = 'Block A: March in Place, 1 set of 60 seconds. Block B: Goblet Squat, 4 sets of 8. Rest 60 seconds. No time cap.';
assert.throws(() => polishGeneratedWorkout(validateDraft(dump, library), prompt), /description/,
  'list dumps are rejected so potentially unique constraints are never silently summarized away');
const explicit = polishGeneratedWorkout(validateDraft(dump, library), prompt + '\nDescription: ' + dump.description);
assert.equal(explicit.description, dump.description, 'explicit supplied descriptions are preserved');
const uniqueConstraint = makeRaw(); uniqueConstraint.description = 'Complete the main work in a 10-minute window. Stop when the time cap is reached.';
assert.equal(polishGeneratedWorkout(validateDraft(uniqueConstraint, library), prompt).description, uniqueConstraint.description);
const restPause = makeRaw(); restPause.blocks[1].exercises[0].rest_time = 'rest-pause protocol';
assert.equal(validateDraft(restPause, library).workout_blocks[1].workout_exercises[0].rest_time, 'rest-pause protocol', 'rest-pause terminology is not stripped');
console.log('Repeated rest labels, available equipment, timed-exercise effort notes, and description-list guards passed without changing prescriptions');

for (const note of ['Leave 3 RIR.', 'RIR ~3.']) {
  const fixture = makeRaw(); fixture.blocks[0].exercises[0].coach_note = note;
  const result = polishGeneratedWorkout(validateDraft(fixture, library), prompt);
  assert.equal(result.workout_blocks[0].workout_exercises[0].coach_note, '', 'standalone RIR shorthand is removed from a timed warm-up');
}
