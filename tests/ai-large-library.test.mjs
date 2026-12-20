import assert from 'node:assert/strict';
import {createHandler,loadAIExerciseLibrary} from '../netlify/functions/ai-workout.mjs';
const facility='11111111-1111-4111-8111-111111111111';
const foreignFacility='22222222-2222-4222-8222-222222222222';
const id=index=>`33333333-3333-4333-8333-${String(index).padStart(12,'0')}`;
const records=Array.from({length:1205},(_,index)=>({id:id(index),name:`Exercise ${String(index).padStart(4,'0')}`,input_type:'weight_reps',facility_id:facility,active:true}));
records.push({id:id(9999),name:'Foreign exercise',input_type:'weight_reps',facility_id:foreignFacility,active:true});
const env={AI_WORKOUT_ENABLED:'true',GEMINI_API_KEY:'secret',GEMINI_MODEL:'test',AI_SUPABASE_URL:'https://xjgmjliqqkhfnqphigbk.supabase.co',AI_SUPABASE_PUBLISHABLE_KEY:'public',AI_WORKOUT_ALLOWED_PROFILE_IDS:'coach'};
let providerDraft,providerCalls=0,providerBody,failedOffset=null;
const pages=[];
const fetcher=async(raw,options)=>{
 const url=new URL(raw);
 if(url.hostname==='generativelanguage.googleapis.com') {
  providerCalls++;providerBody=JSON.parse(options.body);
  return Response.json({candidates:[{content:{parts:[{text:JSON.stringify(providerDraft)}]}}]});
 }
 assert.equal(options.headers.Authorization,'Bearer member-token');
 if(url.pathname==='/auth/v1/user')return Response.json({id:'coach'});
 if(url.pathname.endsWith('/get_current_facility_staff_access'))return Response.json({allowed:true});
 if(url.pathname.endsWith('/get_facility_configuration'))return Response.json({status:'active',modules:[{module_key:'workouts',enabled:true}],programs:[]});
 if(url.pathname.endsWith('/facility_members'))return Response.json([{id:'staff'}]);
 if(url.pathname.endsWith('/exercise_templates')) {
  assert.equal(url.searchParams.get('facility_id'),`eq.${facility}`);
  assert.equal(url.searchParams.get('active'),'eq.true');assert.equal(url.searchParams.get('order'),'name.asc,id.asc');
  const offset=Number(url.searchParams.get('offset')),limit=Number(url.searchParams.get('limit'));pages.push(offset);
  if(offset===failedOffset)return new Response('{}',{status:503});
  return Response.json(records.filter(row=>row.facility_id===facility && row.active).slice(offset,offset+limit));
 }
 throw new Error(`Unexpected path ${url.pathname}`);
};
const handler=createHandler({env,fetcher});
const target=records[1177];
const draft=template_id=>({title:'Friday strength',focus:'Strength',description:'Friday work.',estimated_minutes:30,blocks:[{name:'Main',exercises:[{template_id,requested_name:target.name,sets:3,reps:'8',rest_time:'60 sec'}]}]});
const request=body=>new Request('https://preview.netlify.app/.netlify/functions/ai-workout',{method:'POST',headers:{Authorization:'Bearer member-token'},body:JSON.stringify({facility_id:facility,group_id:null,prompt:`Friday: ${target.name} 3 x 8.`,...body})});
providerDraft=draft('exercise_1178');
let response=await handler(request({}));assert.equal(response.status,200);
let payload=await response.json();assert.equal(payload.workout.workout_blocks[0].workout_exercises[0].exercise_template_id,target.id);
assert.equal(pages.join(','),'0,200,400,600,800,1000,1200');
const context=JSON.parse(providerBody.contents[0].parts[0].text);assert.equal(context.library.length,1205);assert.ok(!context.library.some(row=>row.name==='Foreign exercise'));
const references=providerBody.generationConfig.responseJsonSchema.anyOf[0].properties.blocks.items.properties.exercises.items.properties.template_id;
assert.equal(references.enum,undefined,'large catalogs do not create giant provider enums');assert.ok(new RegExp(references.pattern).test('exercise_1178'));
const plan={name:'Friday Program',description:'',sessions:[{week_number:1,day_of_week:5,title:'Friday',brief:'Strength'}]};
response=await handler(request({mode:'program',stage:'session',options:{weeks:1,days:[5]},plan,session_index:0,exercise_bindings:[{requested_name:target.name,template_id:target.id}]}));
assert.equal(response.status,200,'Friday program generation works above the former cap');payload=await response.json();assert.equal(payload.workout.workout_blocks[0].workout_exercises[0].exercise_template_id,target.id);
assert.equal(JSON.parse(providerBody.contents[0].parts[0].text).exercise_bindings[0].template_id,'exercise_1178','completed-session choices keep their canonical mapping');
response=await handler(request({draft:payload.draft}));assert.equal(response.status,200,'canonical references beyond the first pages remain valid during revision');
providerDraft=draft(id(9999));response=await handler(request({}));assert.equal(response.ok,false);assert.match((await response.json()).error,/unavailable/,'foreign references remain rejected');
providerDraft=draft('exercise_99999');response=await handler(request({}));assert.equal(response.ok,false);assert.match((await response.json()).error,/unavailable/,'invented aliases remain rejected by server validation');
failedOffset=400;const before=providerCalls;response=await handler(request({}));assert.notEqual(response.status,200);assert.equal(providerCalls,before,'a failed library page cannot silently generate against a partial library');
const exactPages=[];const exact=await loadAIExerciseLibrary(async path=>{const url=new URL(path,'https://example.test');const offset=Number(url.searchParams.get('offset'));exactPages.push(offset);return records.slice(0,400).slice(offset,offset+200);},facility);
assert.equal(exact.length,400);assert.equal(exactPages.join(','),'0,200,400');
console.log('Large AI library: 1,205 entries, pagination, Friday generation, revisions, bindings, bounded schema and facility/source validation passed.');
