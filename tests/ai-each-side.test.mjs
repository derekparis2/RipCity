import assert from 'node:assert/strict';
import fs from 'node:fs';
import { validateDraft } from '../netlify/functions/ai-workout.mjs';
const template = {id:'row',name:'Row',input_type:'weight_reps',is_unilateral:false};
const workout = exercise => ({title:'Strength',focus:'Strength',estimated_minutes:30,blocks:[{name:'Main',exercises:[{template_id:'row',sets:3,reps:'8',...exercise}]}]});
const check = (exercise, library=[template]) => validateDraft(workout(exercise),library).workout_blocks[0].workout_exercises[0];
for (const reps of ['8 per side','8 each side','8/side','8 PER SIDE']) {
  const result=check({reps}); assert.equal(result.reps,'8'); assert.equal(result.is_unilateral,true);
}
assert.equal(check({is_unilateral:true,reps:'20 seconds'}).is_unilateral,true);
assert.equal(check({reps:'10 each direction'}).is_unilateral,false,'directions are not left/right sides');
assert.equal(check({reps:'8',coach_note:'Rest after both sides'}).reps,'8');
assert.equal(check({reps:'8'},[{...template,is_unilateral:true}]).is_unilateral,true,'library default is used when unspecified');
assert.equal(check({is_unilateral:false},[{...template,is_unilateral:true}]).is_unilateral,false,'explicit bilateral overrides library default');
assert.throws(()=>check({is_unilateral:'true'}),/each-side/);
assert.throws(()=>check({reps:'per side'}),/needs a target/);
const migration=fs.readFileSync('supabase/migrations/20261208230000_ai_program_each_side.sql','utf8');
assert.match(migration,/exercise_order,is_unilateral\)/);
assert.match(migration,/exercise_number,each_side\)/);
assert.match(migration,/app_private.is_facility_coach\(p_facility_id\)/);
assert.match(migration,/old_import.payload_hash<>digest/);
console.log('Each-side targets, library defaults, explicit bilateral override, validation, and approval migration contract passed');
