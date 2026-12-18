import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';
const exercise={id:'exercise',name:'Squat',sets:2,input_type:'weight_reps',reps:'8'};
const block={id:'block',name:'Strength',workout_exercises:[exercise]};
const workout={title:'Workout',workout_blocks:[block]};
const steps=[1,2].map(setNumber=>({block,exercise,setNumber}));
const context=vm.createContext({
  existingSetLogs:[],workoutSetDrafts:new Map(),workoutAssignment:{workout,assigned_date:'2026-11-28'},
  window:{RipCityUI:{text:v=>v??'',attr:v=>v??''},RipCityAccess:{getFacilityPageUrl:v=>v},RipCityWorkoutData:{
    getWorkoutBlocks:w=>w.workout_blocks,getWorkoutTotalSets:()=>2,getBlockExercises:b=>b.workout_exercises,getAssignmentAssignerName:()=> 'Coach'
  }},
  formatWorkoutAssignmentDate:v=>v,getExerciseTargetText:()=> '8 reps',
  findExistingLog(exerciseId,setNumber){return context.existingSetLogs.find(log=>log.exercise_id===exerciseId && log.set_number===setNumber);}
});
vm.runInContext(await readFile('js/member/workout-session-render.js','utf8'),context);
let html=context.renderWorkoutOverview(workout,[block],steps);
assert.match(html,/Start Workout/);
context.existingSetLogs=[{exercise_id:'exercise',set_number:1,weight:25,completed:false}];
html=context.renderWorkoutOverview(workout,[block],steps);
assert.match(html,/Continue Workout/);
assert.match(html,/Continue Block/);
assert.match(html,/0 of 2 sets complete/);
assert.match(html,/1 set has partial results saved/);
assert.doesNotMatch(html,/0 of 2 sets saved/);
context.existingSetLogs=[1,2].map(set_number=>({exercise_id:'exercise',set_number,completed:true}));
html=context.renderWorkoutOverview(workout,[block],steps);
assert.match(html,/Review Workout/);
assert.match(html,/All 2 sets complete/);
assert.doesNotMatch(html,/partial results saved/);
console.log('Workout partial, complete and block action label checks passed');
