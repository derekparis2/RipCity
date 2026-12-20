import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const fixtures=Array.from({length:435},(_,index)=>({id:`a-${index}`,facility_id:'a',name:`Exercise ${index}`,active:true}));
fixtures.push({id:'b-1',facility_id:'b',name:'Private B',active:true});
const requests=[];let failure=false;
const context=vm.createContext({exerciseTemplates:[{id:'stale',facility_id:'b'}],db:{from(table){
 const filters={};assert.equal(table,'exercise_templates');return {select(){return this;},eq(key,value){filters[key]=value;return this;},order(){return this;},async range(start,end){requests.push({...filters,start,end});if(failure)return {error:{message:'offline'}};return {data:fixtures.filter(row=>Object.entries(filters).every(([key,value])=>row[key]===value)).slice(start,end+1)};}};
}}});
vm.runInContext(fs.readFileSync('js/coach/workouts/exercise-library.js','utf8'),context);
let result=await context.loadExerciseTemplates('a');assert.equal(result.length,435,'all pages load beyond the server response cap');assert.ok(result.every(row=>row.facility_id==='a'));
assert.ok(requests.every(row=>row.facility_id==='a' && row.active===true));
result=await context.loadExerciseTemplates('b');assert.equal(result.length,1);assert.equal(result[0].name,'Private B');
failure=true;await assert.rejects(context.loadExerciseTemplates('a'));
assert.equal(context.exerciseTemplates.length,0,'previous-facility suggestions are cleared before a failed load');
await assert.rejects(context.loadExerciseTemplates(''));
console.log('Exercise library pagination, two-facility isolation and stale-state clearing passed.');
