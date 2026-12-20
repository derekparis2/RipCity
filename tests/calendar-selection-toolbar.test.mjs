import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
function node(){const classes=new Set();return {textContent:'',disabled:false,open:false,title:'',classList:{add:n=>classes.add(n),remove:n=>classes.delete(n),toggle(n,on){if(on)classes.add(n);else classes.delete(n);},contains:n=>classes.has(n)}};}
const ids=['copy-programming-selected','clear-programming-selection','create-program-from-selection','unassign-programming-selected','programming-workout-actions','preview-programming-workout','edit-programming-workout','unassign-programming-workout','delete-programming-workout','programming-workout-actions-title','programming-workout-actions-description','programming-workout-actions-reason','programming-selection-menu'];
const nodes=new Map(ids.map(id=>[id,node()]));nodes.set('programming-scope-type',{value:'group'});nodes.set('programming-scope-id',{value:'g'});
const context=vm.createContext({URLSearchParams,document:{getElementById:id=>nodes.get(id)},window:{},formatDisplayDate:v=>v});
vm.runInContext(fs.readFileSync('js/shared/workout-data.js','utf8'),context);
vm.runInContext(fs.readFileSync('js/coach/workouts/programming-calendar.js','utf8'),context);
vm.runInContext(`let availableGroups=[{id:'g',name:'Group'}];let availableGroupMemberships=[{group_id:'g',member_profile_id:'m'}];let workoutCoachAccess={profile:{id:'coach'}};let recentWorkoutRows=[{id:'w',title:'Workout One',created_by:'coach',workout_assignments:[{id:'a',target_type:'group',target_group_id:'g',assigned_date:'2026-12-21'},{id:'b',target_type:'group',target_group_id:'g',assigned_date:'2026-12-22'}]}];programmingActionStates=new Map([['a',{can_edit:true,can_unassign:true,can_delete_workout:true}],['b',{can_edit:false,is_program_linked:true}]]);`,context);
context.updateProgrammingSelectionActions();assert.equal(nodes.get('programming-workout-actions').classList.contains('hidden'),true);
vm.runInContext("selectedProgrammingAssignmentIds.add('a')",context);context.updateProgrammingSelectionActions();
assert.equal(nodes.get('programming-workout-actions-title').textContent,'1 workout selected');assert.equal(nodes.get('copy-programming-selected').textContent,'Copy');assert.equal(nodes.get('unassign-programming-selected').classList.contains('hidden'),true);
vm.runInContext("selectedProgrammingAssignmentIds.add('b')",context);context.updateProgrammingSelectionActions();
assert.equal(nodes.get('programming-workout-actions-title').textContent,'2 workouts selected');assert.equal(nodes.get('unassign-programming-selected').classList.contains('hidden'),false);assert.equal(nodes.get('unassign-programming-workout').classList.contains('hidden'),true);
vm.runInContext("selectedProgrammingAssignmentIds.delete('a')",context);context.updateProgrammingSelectionActions();assert.equal(nodes.get('delete-programming-workout').classList.contains('hidden'),true);
nodes.get('programming-scope-type').value='member';nodes.get('programming-scope-id').value='m';context.updateProgrammingSelectionActions();assert.equal(nodes.get('copy-programming-selected').disabled,false,'inherited selections can be copied');assert.equal(nodes.get('create-program-from-selection').disabled,false);assert.equal(nodes.get('unassign-programming-workout').classList.contains('hidden'),false,'member exception action remains available');
vm.runInContext('selectedProgrammingAssignmentIds.clear()',context);context.updateProgrammingSelectionActions();assert.equal(nodes.get('programming-workout-actions').classList.contains('hidden'),true);
const html=fs.readFileSync('coach-programming.html','utf8');assert.doesNotMatch(html,/id="preview-programming-workout"|id="edit-programming-workout"|programming-selection-menu/);assert.doesNotMatch(html,/MONTHLY SCHEDULE|CALENDAR WORKOUT|program-selection-help|Copy Selected/);
console.log('Calendar toolbar: zero/single/multiple selections, edit/delete permissions, member exceptions and safe copy scope passed.');

context.window.RipCityUI={text:v=>String(v),attr:v=>String(v)};
context.window.location={href:''};
context.cardRow={workout:{id:'w',title:'Week 1 Friday — Week 1: Friday - Full body',created_by:'coach'},assignment:{id:'a'},sourceLabel:'Group',isDirect:false};
let card=context.renderProgrammingCalendarWorkouts([context.cardRow]);
assert.match(card,/class="programming-card-heading has-selection"/);assert.match(card,/data-calendar-edit="a"/);assert.match(card,/aria-label="Preview Full body"/);assert.match(card,/From Group/);assert.match(card,/>Full body<\/strong>/);
context.editCalendarWorkout(context.cardRow);assert.match(context.window.location.href,/editAssignment=a/);
context.window.location.href='';context.cardRow.assignment.id='b';card=context.renderProgrammingCalendarWorkouts([context.cardRow]);assert.doesNotMatch(card,/data-calendar-edit=/,'protected workout has no pencil');context.editCalendarWorkout(context.cardRow);assert.equal(context.window.location.href,'','protected edit is guarded in the handler too');
assert.equal(context.calendarWorkoutTitle('Upper Body'),'Upper Body');assert.equal(context.cardRow.workout.title,'Week 1 Friday — Week 1: Friday - Full body','only the display title changes');
console.log('Card eye/edit actions, inherited selection layout, short display titles and server edit permissions passed.');

context.otherRow={workout:{id:'other',title:'Other coach workout',created_by:'another-coach'},assignment:{id:'c',target_type:'group',target_group_id:'g',assigned_date:'2026-12-22'},sourceLabel:'Group',isDirect:false};
vm.runInContext("recentWorkoutRows.push({...otherRow.workout,workout_assignments:[otherRow.assignment]});selectedProgrammingAssignmentIds=new Set(['c']);",context);
context.updateProgrammingSelectionActions();assert.equal(nodes.get('copy-programming-selected').disabled,false,'same-facility other-coach inherited workouts can be copied');assert.equal(nodes.get('unassign-programming-workout').classList.contains('hidden'),true,'copy permission does not grant removal');assert.doesNotMatch(context.renderProgrammingCalendarWorkouts([context.otherRow]),/data-calendar-edit=/,'copy permission does not grant edit');

const eyeOnly=context.renderProgrammingCalendarWorkouts([context.otherRow]);
assert.match(eyeOnly,/<div class="programming-card-title"/,'workout title is static text');
assert.equal((eyeOnly.match(/data-calendar-workout=/g)||[]).length,1,'only the eye opens the preview');
