import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';

const access=await readFile('js/shared/access-control.js','utf8');
const testing=await readFile('js/coach/coach-testing.js','utf8');
const programs=await readFile('js/coach/workouts/programs.js','utf8');
const OriginalDate=Date;
class ClockDate extends OriginalDate {
  constructor(...args){super(...(args.length?args:['2026-11-24T04:30:00Z']));}
}
const context=vm.createContext({Date:ClockDate,window:{RipCityFacility:{time_zone:'Asia/Tokyo'}},document:{addEventListener(){}}});
vm.runInContext(access,context);
vm.runInContext(await readFile('js/shared/workout-data.js','utf8'),context);
vm.runInContext(testing,context);
vm.runInContext(programs,context);
vm.runInContext('function formatProgrammingIsoDate(date) { return window.RipCityWorkoutData.formatLocalDate(date); }',context);
assert.equal(context.localDateKey(),'2026-11-24','testing dates follow Tokyo even while America is on Monday');
assert.equal(context.getProgramDefaultStartDate(),'2026-11-30','program begins on the next facility Monday');
context.window.RipCityFacility.time_zone='America/Los_Angeles';
assert.equal(context.localDateKey(),'2026-11-23');
assert.equal(context.getProgramDefaultStartDate(),'2026-11-23','current facility Monday stays available');
console.log('Facility timezone date defaults passed');
