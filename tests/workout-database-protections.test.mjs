import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const workout = { id: 'workout', title: 'Strength', workout_assignments: [{ id: 'assignment', assigned_date: '2026-12-21' }] };
const calls = [], messages = [];
let refreshes = 0;
const context = vm.createContext({
  window: { confirm: () => true }, console: { error() {} },
  recentWorkoutRows: [workout], workoutCoachAccess: { membership: { facility_id: 'facility' } },
  canManageWorkoutAssignments: () => true,
  formatDisplayDate: date => date,
  showWorkoutMessage: (message, isError) => messages.push({ message, isError }),
  db: { rpc: async (name, args) => { calls.push({ name, args }); return { error: null }; } }
});
vm.runInContext(fs.readFileSync('js/coach/workouts/history.js', 'utf8'), context);
vm.runInContext(fs.readFileSync('js/coach/workouts/assignments.js', 'utf8'), context);
context.canManageWorkoutAssignments = () => true;
context.getAssignmentLogWarning = async () => '';
context.getAssignmentTargetLabel = () => 'Test group';
context.loadRecentWorkouts = async () => { refreshes += 1; };

await context.deleteWorkout('workout');
assert.equal(calls.at(-1).name, 'delete_workout_draft');
assert.equal(calls.at(-1).args.p_workout_id, 'workout');
assert.equal(refreshes, 1);
await context.removeWorkoutAssignment('assignment');
assert.equal(calls.at(-1).name, 'remove_workout_programming_assignment');
assert.equal(calls.at(-1).args.check_assignment_id, 'assignment');
assert.equal(calls.at(-1).args.check_delete_workout, false);

context.db.rpc = async () => ({ error: new Error('Started workouts cannot be unassigned or deleted') });
const beforeFailure = refreshes;
await context.removeWorkoutAssignment('assignment');
assert.equal(refreshes, beforeFailure);
assert.equal(messages.at(-1).isError, true);
assert.match(messages.at(-1).message, /Started workouts/);

// RLS can reject an UPDATE by matching zero rows without returning an error.
context.db.from = () => ({ update: () => ({ eq: () => ({ eq: () => ({ select: async () => ({ data: [], error: null }) }) }) }) });
await context.saveWorkoutDetails({ preventDefault() {}, currentTarget: { querySelector: selector => ({ value: selector.includes('title') ? 'New title' : '' }) } }, 'workout');
assert.equal(messages.at(-1).isError, true);
assert.match(messages.at(-1).message, /unused drafts/);

const migration = fs.readFileSync('supabase/migrations/20261221120000_enforce_workout_history_and_habit_scores.sql', 'utf8');
assert.match(migration, /revoke update, delete on public\.workout_assignments/);
assert.match(migration, /before insert or update or delete on public\.exercise_set_logs/);
assert.match(migration, /before insert or update on public\.habit_logs/);
console.log('Workout deletion/removal use guarded RPCs, errors remain visible, and zero-row metadata updates never report success.');
