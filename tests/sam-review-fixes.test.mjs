import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import vm from "node:vm";
const calendar = await readFile("js/coach/workouts/programming-calendar.js", "utf8");
const programs = await readFile("js/coach/workouts/programs.js", "utf8");
const context = vm.createContext({});
vm.runInContext(calendar.slice(calendar.indexOf("function parseProgrammingDate"), calendar.indexOf("function getProgrammingMonthStart")), context);
vm.runInContext(programs.slice(programs.indexOf("function getProgramLaunchSchedule"), programs.indexOf("function renderProgramLaunchPreview")), context);
const items = [{week_number:2,day_of_week:7},{week_number:1,day_of_week:1},{week_number:1,day_of_week:3}];
assert.deepEqual(Array.from(context.getProgramLaunchSchedule(items,"2026-12-09"), row=>row.assigned_date), ["2026-12-07","2026-12-09","2026-12-20"]);
assert.deepEqual(Array.from(context.getProgramLaunchSchedule(items,"2026-03-04"), row=>row.assigned_date), ["2026-03-02","2026-03-04","2026-03-15"], "DST preserves prescribed weekdays");
assert.equal(context.getProgramLaunchSchedule(items, "").length,0);
const member = await readFile("js/member/member-dashboard.js","utf8");
let message, writes=0, opened=false, focused=false;
const history={set open(value){opened=value;}};
const inputs={date:{value:"2026-12-04"},value:{value:"12"}};
const goalContext=vm.createContext({
 document:{querySelector:selector=>selector.includes("data-goal-checkin-date")?inputs.date:selector.includes("data-goal-checkin-value")?inputs.value:{closest:()=>history,focus(){focused=true;}}},
 goalCheckinsByGoalId:{goal:[{id:"existing",recorded_date:"2026-12-04"}]},
 currentMemberProfile:{id:"member"},currentAccess:{session:{user:{id:"user"}}},console:{error(){}},
 db:{from(){return {async insert(){writes++;return {error:{code:"23505",message:"raw SQL error"}};}};}},
 showMemberGoalsMessage(value){message=value;},loadMemberGoals:async()=>{}
});
vm.runInContext(member.slice(member.indexOf("function revealExistingGoalCheckin"),member.indexOf("async function updateGoalCheckin")),goalContext);
await goalContext.saveGoalCheckin("goal");
assert.match(message,/already exists/);assert.doesNotMatch(message,/raw SQL/);
assert.equal(opened,true);assert.equal(focused,true);assert.equal(writes,1);
inputs.value.value="";await goalContext.saveGoalCheckin("goal");assert.equal(writes,1,"blank check-ins never reach the database");
console.log("Program weekday/DST and duplicate goal check-in checks passed");
