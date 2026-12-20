import assert from 'node:assert/strict';
import fs from 'node:fs';
const page=fs.readFileSync('member-training.html','utf8');
assert.doesNotMatch(page,/data-training-view="workout-history"|member-lifting-history/,'redundant member Workout History tab is removed');
assert.match(page,/id="workout-history-list"/,'past workouts remain accessible from calendar dates');
assert.match(page,/id="removed-program-history"/,'removed workouts keep an accessible saved-results section');
assert.doesNotMatch(fs.readFileSync('js/member/member-testing-days.js','utf8'),/'workout-history':/,'removed view is no longer a navigation option');
console.log('Member history stays in the calendar and exercise popup, without a separate Workout History tab.');
