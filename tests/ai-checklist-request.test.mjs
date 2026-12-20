import assert from 'node:assert/strict';
import {applyRequestedBlockFormats,validateDraft,createHandler} from '../netlify/functions/ai-workout.mjs';
const id='33333333-3333-4333-8333-333333333333';
const library=[{id,name:'March',input_type:'time'}];
const raw={title:'Strength',focus:'Training',estimated_minutes:30,blocks:[{name:'Preparation',completion_mode:'tracked',checklist_rounds:1,exercises:[{template_id:id,sets:3,reps:'20 sec'}]},{name:'Strength',completion_mode:'checklist',checklist_rounds:2,exercises:[{template_id:id,sets:3,reps:'20 sec'}]}]};
const prompt=`MONDAY — Upper Strength
Block 1 — Preparation
Format: Complete as a list
Rounds: 2
- March: 20 seconds
Block 2 — Strength
Format: Log each set
THURSDAY — Lower Strength
Block 1 — Preparation
Block format: Log each set
Block 2 — Strength
Format: Log each set`;
const monday=validateDraft(applyRequestedBlockFormats(raw,prompt,{week_number:1,day_of_week:1}),library);
assert.equal(monday.workout_blocks[0].completion_mode,'checklist');assert.equal(monday.workout_blocks[0].checklist_rounds,2);assert.equal(monday.workout_blocks[0].workout_exercises[0].sets,1);
assert.equal(monday.workout_blocks[1].completion_mode,'tracked');assert.equal(monday.workout_blocks[1].workout_exercises[0].sets,3,'explicit tracked mode applied before checklist normalization');
assert.equal(applyRequestedBlockFormats(raw,prompt,{week_number:1,day_of_week:4}).blocks[0].completion_mode,'tracked','weekday-specific directive does not leak to Thursday');
assert.equal(applyRequestedBlockFormats(raw,'Please use a warmup.',{}),raw,'never infer checklist from a warmup name');
assert.throws(()=>applyRequestedBlockFormats({...raw,blocks:[raw.blocks[1]]},prompt,{day_of_week:1}),/omitted a block/);
const weeks='WEEK 1 — MONDAY\nBlock A — Preparation\nFormat: Complete as a list\nRounds: 1\nWEEK 2 — MONDAY\nBlock A — Preparation\nFormat: Complete as a list\nRounds: 3';
assert.equal(applyRequestedBlockFormats(raw,weeks,{week_number:2,day_of_week:1}).blocks[0].checklist_rounds,3);
const facility='11111111-1111-4111-8111-111111111111';let provider=raw,body;
const handler=createHandler({env:{AI_WORKOUT_ENABLED:'true',GEMINI_API_KEY:'secret',GEMINI_MODEL:'test',AI_SUPABASE_URL:'https://xjgmjliqqkhfnqphigbk.supabase.co',AI_SUPABASE_PUBLISHABLE_KEY:'public',AI_WORKOUT_ALLOWED_PROFILE_IDS:'coach'},fetcher:async(url,options)=>{
 if(url.includes('generativelanguage')){body=JSON.parse(options.body);return Response.json({candidates:[{content:{parts:[{text:JSON.stringify(provider)}]}}]});}
 if(url.endsWith('/auth/v1/user'))return Response.json({id:'coach'});
 if(url.includes('get_current_facility_staff_access'))return Response.json({allowed:true});
 if(url.includes('facility_members?'))return Response.json([{id:'staff'}]);
 if(url.includes('exercise_templates?'))return Response.json(library);
 if(url.includes('/rpc/'))return Response.json({status:'active',modules:[{module_key:'workouts',enabled:true}],programs:[]});
 throw new Error(url);
}});
const plan={name:'Test',sessions:[{week_number:1,day_of_week:1,title:'Monday',brief:'Preparation and strength'},{week_number:1,day_of_week:4,title:'Thursday',brief:'Preparation and strength'}]};
const req=extra=>new Request('https://preview.netlify.app/.netlify/functions/ai-workout',{method:'POST',headers:{Authorization:'Bearer token'},body:JSON.stringify({facility_id:facility,prompt,mode:'program',options:{weeks:1,days:[1,4]},plan,...extra})});
let response=await handler(req({stage:'session',session_index:0}));assert.equal(response.status,200);let result=await response.json();assert.equal(result.workout.workout_blocks[0].completion_mode,'checklist');assert.equal(result.draft.blocks[0].checklist_rounds,2);
assert.ok(body.generationConfig.responseJsonSchema.anyOf[0].properties.blocks.items.required.includes('completion_mode'));assert.ok(body.generationConfig.responseJsonSchema.anyOf[0].properties.blocks.items.required.includes('checklist_rounds'));
provider={sessions:[{session_index:0,workout:raw},{session_index:1,workout:raw}]};response=await handler(req({stage:'batch',session_indices:[0,1]}));assert.equal(response.status,200);result=await response.json();assert.equal(result.sessions[0].workout.workout_blocks[0].completion_mode,'checklist');assert.equal(result.sessions[1].workout.workout_blocks[0].completion_mode,'tracked');
console.log('AI block formats: explicit list/rounds override incorrect model output, weekdays/weeks remain scoped, tracked sets survive, schemas and session/batch responses retain modes.');
