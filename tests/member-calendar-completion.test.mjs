import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const calendar = { innerHTML: '' };
const context = vm.createContext({
  document: { addEventListener() {}, querySelectorAll: () => [], getElementById: id => id === 'future-workout-list' ? calendar : null },
  window: { addEventListener() {}, RipCityUI: { text: value => value || '', attr: value => value }, RipCityTestingDateKeys: new Set(['2026-12-08','2026-12-13']),
    RipCityAccess: { getFacilityPageUrl: value => value } },
});
vm.runInContext(fs.readFileSync('js/shared/workout-data.js', 'utf8'), context);
context.window.RipCityWorkoutData.getTodayString = () => '2026-12-08';
context.window.RipCityWorkoutData.formatDateLabel = value => value;
context.window.RipCityWorkoutData.getAssignmentAssignerName = () => 'Coach';
vm.runInContext(fs.readFileSync('js/member/member-dashboard.js', 'utf8'), context);
const workout = { title: 'Strength', workout_blocks: [{ workout_exercises: [{ id: 'exercise', sets: 2 }] }] };
const assignment = (id, assigned_date, source = workout) => ({ id, assigned_date, workout: source });
const assignments = [assignment('a','2026-12-08'), assignment('b','2026-12-09'), assignment('c','2026-12-09'),
  assignment('d','2026-12-10'), assignment('e','2026-12-11'), assignment('f','2026-12-11'), assignment('empty','2026-12-12', {})];
const logs = ['a','b','e','f'].flatMap(workout_assignment_id => [1,2].map(set_number => ({ workout_assignment_id, exercise_id: 'exercise', set_number, completed: true })));
logs.push({ workout_assignment_id: 'c', exercise_id: 'exercise', set_number: 1, completed: true });
context.assignmentsFixture = assignments; context.logsFixture = logs;
vm.runInContext("workoutCalendarMonth = new Date(2026,11,1); workoutCalendarAssignments = assignmentsFixture; workoutCalendarLogs = logsFixture; selectedWorkoutDate = '2026-12-08';", context);
context.renderWorkoutCalendarMonth();
const cell = date => calendar.innerHTML.match(new RegExp(`<button[^>]*data-workout-calendar-date="${date}"[\\s\\S]*?<\\/button>`))?.[0] || '';
assert.match(cell('2026-12-08'), /is-workout-finished/);
assert.match(cell('2026-12-08'), /1 of 1 workouts finished/);
assert.match(cell('2026-12-08'), /future-calendar-finished/);
assert.match(cell('2026-12-08'), /✓/);
assert.doesNotMatch(cell('2026-12-08'), /calendar-finished-full|👑|>Finished</, 'calendar completion uses only a checkmark');
assert.match(cell('2026-12-08'), /Testing Day/, 'testing and completion markers coexist');
assert.match(cell('2026-12-09'), /1 of 2 workouts finished/);
assert.match(cell('2026-12-09'), /future-calendar-progress/);
assert.match(cell('2026-12-09'), /--workout-progress: 75%/);
assert.match(cell('2026-12-09'), /in progress, 3 of 4 sets complete/);
assert.doesNotMatch(cell('2026-12-09'), /future-calendar-finished/);
assert.doesNotMatch(cell('2026-12-08'), /future-calendar-progress/);
assert.doesNotMatch(cell('2026-12-10'), /future-calendar-progress/);
assert.doesNotMatch(cell('2026-12-09'), /is-workout-finished/, 'partially finished days are not marked fully complete');
assert.doesNotMatch(cell('2026-12-10'), /future-calendar-finished/);
assert.match(cell('2026-12-11'), /2 of 2 workouts finished/);
assert.match(cell('2026-12-11'), /is-workout-finished/);
assert.doesNotMatch(cell('2026-12-12'), /future-calendar-finished/, 'empty workouts cannot count as finished');
assert.doesNotMatch(cell('2026-12-13'), /future-calendar-finished/, 'testing-only days cannot count as finished workouts');
assert.match(context.renderWorkoutCalendarRow(assignments[0]), /workout-finished-badge/);
assert.match(context.renderWorkoutCalendarRow(assignments[0]), /Review Workout/);
assert.match(context.renderWorkoutCalendarRow(assignments[2]), /In Progress/);
assert.match(context.renderWorkoutCalendarRow(assignments[2]), /Resume Workout/);
assert.doesNotMatch(context.renderWorkoutCalendarRow(assignments[2]), /workout-finished-badge/, 'unfinished sets stay incomplete after a partial finish');
logs[0].completed = false;
context.renderWorkoutCalendarMonth();
assert.doesNotMatch(cell('2026-12-08'), /future-calendar-finished/, 'updated set logs remove a stale finished marker');
console.log('Member calendar finished markers, multiple-workout counts, incomplete/empty states, testing days and log refresh passed');
