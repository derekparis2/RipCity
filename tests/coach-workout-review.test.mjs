import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

const context = {
  console,
  document: { addEventListener() {} },
  window: {
    RipCityWorkoutData: {
      isAssignmentExcludedForMember(assignment, memberId) {
        return (assignment.workout_assignment_exclusions || []).some(row => row.member_profile_id === memberId);
      },
      formatDateLabel(value) {
        return value;
      },
      summarizeSetLogs(logs) {
        return {
          completedSets: logs.length,
          totalSets: 2,
          completionPercent: logs.length * 50,
          isComplete: logs.length === 2,
          lastLoggedAt: logs.at(-1)?.created_at || null
        };
      }
    }
  }
};

vm.createContext(context);
vm.runInContext(
  fs.readFileSync(new URL("../js/coach/coach-dashboard.js", import.meta.url), "utf8"),
  context
);

const workout = { id: "workout-1", title: "Shared Workout" };
const assignments = ["assignment-1", "assignment-2"].map(id => ({
  id,
  assigned_date: "2026-10-19",
  target_type: "facility",
  target_facility_id: "facility-1",
  workout
}));
const members = [{
  facilityMemberId: "membership-1",
  memberProfileId: "member-1",
  memberType: "athlete",
  name: "Test Athlete"
}];
const groups = [{ id: "group-1", name: "Test Team" }];
const groupMemberships = [{ group_id: "group-1", member_profile_id: "member-1" }];
const logs = assignments.map((assignment, index) => ({
  id: `log-${index + 1}`,
  workout_assignment_id: assignment.id,
  member_profile_id: "member-1",
  created_at: `2026-10-19T1${index}:00:00Z`
}));

const rows = context.buildCoachWorkoutReviewRows(
  assignments,
  members,
  groupMemberships,
  logs,
  "facility-1",
  groups
);

assert.equal(rows.length, 1, "same workout and date render as one review card");
assert.equal(rows[0].assignments.length, 2, "the grouped card retains both assignments");
assert.equal(rows[0].assignedMembers.length, 1, "overlapping assignment targets show a member once");
assert.equal(rows[0].assignedMembers[0].logs.length, 2, "logs from grouped assignments stay available");
assert.equal(rows[0].assignedMembers[0].summary.isComplete, true, "grouped logs produce the combined completion summary");
assert.equal(rows[0].activeMembers, 0, "completed members are excluded from the in-progress count");
assert.equal(rows[0].groupSummaries.length, 1, "facility assignments can be compared by facility group");
assert.equal(rows[0].groupSummaries[0].completionPercent, 100, "group rankings use member completion percentage");

assert.equal(
  context.getFilteredWorkoutReviewRows(rows, "shared").length,
  1,
  "workout review search matches the workout title"
);
assert.equal(
  context.getFilteredWorkoutReviewRows(rows, "missing workout").length,
  0,
  "workout review search hides nonmatching workouts"
);

console.log("coach workout review tests passed");

const secondRow = { ...rows[0], originalIndex: 1, workout: { id: 'workout-2', title: 'Lower Strength' },
  assignment: { ...rows[0].assignment, assigned_date: '2026-10-20' },
  assignments: [{ target_type: 'group', target_group_id: 'group-2' }],
  groupSummaries: [{ id: 'group-2', name: 'Evening Team', members: rows[0].assignedMembers }], targetLabel: 'Evening Team' };
const reviewRows = [...rows, secondRow];
assert.equal(context.getFilteredWorkoutReviewRows(reviewRows, '', '2026-10-20', 'group-2').length, 1);
assert.equal(context.getFilteredWorkoutReviewRows(reviewRows, '', '2026-10-19', 'group-2').length, 0,
  'date and group intersect rather than resetting each other');
assert.equal(context.getFilteredWorkoutReviewRows(reviewRows, 'test team').length, 1,
  'group names are searchable even when assignment labels are aggregated');
assert.equal(context.getFilteredWorkoutReviewRows(reviewRows, 'lower', '', 'group-1').length, 0);
const emptyGroupRow = { ...secondRow, groupSummaries: [] };
assert.equal(context.getFilteredWorkoutReviewRows([emptyGroupRow], '', '', 'group-2').length, 1,
  'explicit group assignments remain discoverable without current group members');

const nodes = new Map([
  ['coach-review-date-filter', { value: '' }],
  ['coach-review-group-filter', { value: 'all' }],
  ['coach-review-workout-search', { value: '' }],
  ['coach-review-member-search', { value: '' }],
  ['coach-review-workout-picker', { value: '', innerHTML: '', disabled: false }],
  ['coach-workout-review-list', { innerHTML: '' }],
]);
context.document.getElementById = id => nodes.get(id);
context.window.RipCityUI = { text: value => value || '', attr: value => value };
context.fixtureRows = reviewRows;
context.fixtureGroups = [...groups, { id: 'group-2', name: 'Evening Team' }, { id: 'group-3', name: 'No assignments' }];
vm.runInContext('coachWorkoutReviewRows = fixtureRows; coachReviewGroups = fixtureGroups;', context);
context.renderCoachReviewGroupFilter();
assert.match(nodes.get('coach-review-group-filter').innerHTML, /No assignments/,
  'group options come from the facility, not the selected workout');
context.renderCoachWorkoutPicker();
assert.equal(nodes.get('coach-review-workout-picker').value, '', 'no workout is selected automatically');
assert.match(nodes.get('coach-review-workout-picker').innerHTML, /All matching workouts \(2\)/);
let displayed;
context.renderCoachWorkoutReviewList = (_list, result) => { displayed = result; };
context.bindCoachWorkoutDetailButtons = () => {};
context.renderCoachWorkoutReview();
assert.equal(displayed.length, 2, 'default review shows every matching workout');
nodes.get('coach-review-group-filter').value = 'group-2';
context.renderCoachWorkoutPicker(); context.renderCoachWorkoutReview();
assert.equal(displayed.length, 1);
assert.equal(displayed[0].workout.id, 'workout-2');
vm.runInContext('selectedCoachReviewRowIndex = 1;', context);
nodes.get('coach-review-group-filter').value = 'group-1';
context.renderCoachWorkoutPicker(); context.renderCoachWorkoutReview();
assert.equal(nodes.get('coach-review-workout-picker').value, '', 'an incompatible selection clears without picking a new workout');
assert.equal(displayed[0].workout.id, 'workout-1');
assert.equal(nodes.get('coach-review-group-filter').value, 'group-1', 'workout changes do not reset group selection');
console.log('Independent date/group/search filters and all-matching workout review checks passed');

const moreButtons = [];
context.document.createElement = () => ({ addEventListener(name, fn) { this[name] = fn; } });
nodes.get('coach-workout-review-list').append = button => moreButtons.push(button);
context.renderCoachWorkoutReviewList = (_list, result) => { displayed = result; moreButtons.length = 0; };
context.fixtureMany = Array.from({ length: 12 }, (_, index) => ({ ...rows[0], originalIndex: index,
  workout: { id: `workout-${index}`, title: `Strength ${index}` } }));
vm.runInContext('coachWorkoutReviewRows = fixtureMany; selectedCoachReviewRowIndex = null;', context);
nodes.get('coach-review-group-filter').value = 'all';
context.renderCoachWorkoutReview();
assert.equal(displayed.length, 5, 'initial review is limited to five workouts');
assert.match(moreButtons[0].textContent, /5 of 12/);
moreButtons[0].click();
assert.equal(displayed.length, 10, 'load more reveals another five');
moreButtons[0].click();
assert.equal(displayed.length, 12);
assert.equal(moreButtons.length, 0, 'load more disappears when all matches are shown');
nodes.get('coach-review-workout-search').value = 'strength';
context.renderCoachWorkoutReview();
assert.equal(displayed.length, 12, 'workout search exposes all matching results');
nodes.get('coach-review-workout-search').value = '';
context.renderCoachWorkoutReview();
assert.equal(displayed.length, 5, 'clearing search returns to five');
nodes.get('coach-review-member-search').value = 'test athlete';
context.renderCoachWorkoutReview();
assert.equal(displayed.length, 12, 'member search also covers every matching workout');
nodes.get('coach-review-member-search').value = '';
nodes.get('coach-review-group-filter').value = 'group-1';
context.renderCoachWorkoutReview();
assert.equal(displayed.length, 5, 'a new group starts at five');
console.log('Five-workout initial view, incremental load more, and full search results passed');
