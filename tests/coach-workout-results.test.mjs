import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const escape = value => String(value ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
const context = vm.createContext({ document: { addEventListener() {} }, window: { RipCityUI: { text: escape } } });
vm.runInContext(fs.readFileSync('js/coach/coach-dashboard.js', 'utf8'), context);

assert.equal(context.formatSetActuals({ weight: 0, reps_completed: 6 }), '0 lb · 6 reps');
assert.equal(context.formatSetActuals({ completed: true }), 'Completed');
assert.equal(context.formatSetActuals({ completed: false }), 'No result entered');
assert.equal(context.formatSetActuals(null), 'No result yet');
assert.equal(context.formatSetActuals({ time_value: '20 seconds' }), '20 seconds');
assert.equal(context.formatSetActuals({ distance_value: '40 yd' }), '40 yd');

const exercise = { id: 'row', name: '<Row>', sets: 3, reps: '6', input_type: 'weight_reps', is_unilateral: true };
const logs = [
  { exercise_id: 'other', set_number: 3, completed: true },
  { exercise_id: 'row', set_number: 1, completed: true, weight: 0, reps_completed: 6, difficulty_rating: 7, athlete_note: '<script>note</script>' },
  { exercise_id: 'row', set_number: 2, completed: false, weight: 15 }
];
const html = context.renderCoachExerciseResult(exercise, logs, { open: true });
assert.match(html, /<details class="coach-exercise-result-card" open>/);
assert.match(html, /1\/3 complete/);
assert.match(html, /6 each side/);
assert.match(html, /0 lb · 6 reps/);
assert.match(html, /7\/10/);
assert.match(html, /Partial/);
assert.match(html, /Not logged/);
assert.match(html, /&lt;Row&gt;/);
assert.match(html, /&lt;script&gt;note&lt;\/script&gt;/);
assert.doesNotMatch(html, /undefined|<script>/);
assert.doesNotMatch(context.renderCoachExerciseResult(exercise, []), /class="coach-exercise-result-card" open/);
console.log('Coach result cards preserve logged values, partial status, and safe member notes.');
