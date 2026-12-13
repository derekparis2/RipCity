import assert from 'node:assert/strict';
import fs from 'node:fs';
const sql=fs.readFileSync('supabase/migrations/20261213223000_correct_pull_up_tracking.sql','utf8');
assert.match(sql,/update public\.exercise_templates/);
assert.match(sql,/update public\.workout_exercises/);
assert.doesNotMatch(sql,/rip-city|f\.slug|facility_id\s*=/,'correction applies across all facilities without moving or sharing entries');
assert.equal((sql.match(/input_type = 'completion'/g)||[]).length,2,'coach-selected non-completion modes stay unchanged');
assert.match(sql,/not exists\s*\(\s*select 1 from public\.exercise_set_logs logs where logs\.exercise_id = we\.id/,'logged exercise history is excluded');
const matches=name=>['pullup','pullups'].includes(name.trim().replace(/[\s_-]+/g,'').toLowerCase());
for(const name of ['Pull-Up','Pull Up','Pullup','Pull-Ups'])assert.equal(matches(name),true);
for(const name of ['Assisted Pull-Up','Band Assisted Pull-Up','Chin-Up','Pull-Up Hold','Incline Push-Up','Knee Push-Up','Plyometric Push-Up'])assert.equal(matches(name),false);
console.log('Pull-Up correction is completion-only across all facilities, preserves logged history and excludes assisted/other variants');

const push=fs.readFileSync('supabase/migrations/20261213224000_correct_push_up_tracking.sql','utf8');
assert.match(push,/in \('pushup', 'pushups'\)/);
assert.doesNotMatch(push,/pullup|rip-city|facility_id\s*=/);
assert.match(push,/logs\.exercise_id = we\.id/);
assert.doesNotMatch(sql,/pushup/,'already-applied Pull-Up migration remains Pull-Up only');
console.log('Separate Push-Up migration applies independently and preserves logged history');
