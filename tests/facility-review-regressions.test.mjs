import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';
const selectorSource=await readFile('js/auth/facility-select.js','utf8');
async function runSelector(failureCode) {
 const list={children:[],append(node){this.children.push(node);}};
 const message={textContent:'',classList:{add(){}}};
 const visited=[];
 const context=vm.createContext({
  document:{getElementById:id=>id==='facility-choice-list'?list:id==='facility-choice-message'?message:{addEventListener(){}},createElement:()=>({addEventListener(){}})},
  window:{location:{replace(){}},AppFeedback:{error(){}},RipCityAccess:{
   getSession:async()=>({user:{id:'user'}}),getCurrentLegalAcceptance:async()=>({accepted:true}),
   getProfileWithMemberships:async()=>({facility_members:[{status:'approved',facility_id:'archived'},{status:'approved',facility_id:'active'}]}),
   async getFacilityConfiguration(id){visited.push(id);if(id==='archived')throw {code:failureCode,message:'Configuration failed'};return {name:'Active Facility',status:'active'};},
   getCurrentUserIsPlatformOwner:async()=>false
  }}
 });
 await vm.runInContext(selectorSource,context);
 return {list,message,visited};
}
let result=await runSelector('42501');
assert.deepEqual(result.visited,['archived','active']);assert.equal(result.list.children[0].textContent,'Active Facility');
result=await runSelector('NETWORK');assert.deepEqual(result.visited,['archived']);assert.match(result.message.textContent,/Configuration failed/);
const source=await readFile('js/coach/coach-testing.js','utf8');
let rendered='',summary='';
const context=vm.createContext({
 testingAccess:{facilityId:'facility'},selectedTestingGroupIds:new Set(),selectedTestingMemberIds:new Set(),
 normalizeJoinedOne:value=>value,
 window:{RipCityUI:{text:v=>v,attr:v=>v},RipCityFacility:{programs:{recovery:{display_name:'Recovery'}}},RipCityAccess:{getProgramLabel:(config,key)=>config.programs[key]?.display_name || key}},
 document:{getElementById:id=>id==='testing-group-list'?{set innerHTML(value){rendered=value;}}:null},
 db:{from(table){return {select(columns){if(table!=='group_members')assert.match(columns,/program_key/);return this;},eq(){return this;},order(){return this;},in(){return this;},then(resolve){return Promise.resolve(resolve({data:table==='groups'?[{id:'group',name:'Rehab',member_type:'both',program_key:'recovery'}]:table==='facility_members'?[{id:'membership',role:'h2k_member',program_key:'recovery',profile:{full_name:'Member'},member_profile:{id:'member',member_type:'h2k'}}]:[]}));}};}}
});
vm.runInContext(source.slice(source.indexOf('async function loadTestingFoundation'),source.indexOf('function renderTestingGroups')),context);
vm.runInContext(source.slice(source.indexOf('function renderTestingGroups'),source.indexOf('function renderTestingMembers')),context);
vm.runInContext('renderTestingMembers=()=>{};updateTestingRosterSummary=()=>{};loadTestingTemplates=async()=>{};',context);
await context.loadTestingFoundation();
assert.match(rendered,/Recovery/);assert.doesNotMatch(rendered,/All programs/);
assert.equal(vm.runInContext('testingMembers[0].programKey',context),'recovery');
assert.equal(context.getTestingGroupProgramLabel({member_type:'both'}),'All programs');
assert.equal(context.getTestingGroupProgramLabel({member_type:'athlete'}),'athlete');
// Use the real feedback service to prove that success removes the persistent error.
const errors=new Set();let fail=true;
const cardFeedback={textContent:'',classList:{add(){},remove(){}}};
const card={dataset:{testingDayCard:'day'},querySelector:()=>cardFeedback};
const actionContext=vm.createContext({
 testingDays:[{id:'day',name:'Test',status:'scheduled'}],console:{error(){}},
 window:{confirm:()=>true,AppFeedback:{dismiss:key=>errors.delete(key),error:(message,{key})=>errors.add(key)}},
 document:{},db:{rpc:async()=>({error:fail?{message:'Record a result, mark Not Tested, or mark the athlete absent'}:null})},
 showTestingMessage(message){errors.delete('testing-day-message');summary=message;},loadTestingDays:async()=>{}
});
vm.runInContext(source.slice(source.indexOf('async function handleTestingDayAction'),source.indexOf('async function updateTestingParticipantStatus')),actionContext);
const button={dataset:{testingAction:'finish'},closest:()=>card,isConnected:true};
await actionContext.handleTestingDayAction(button);assert.ok(errors.has('testing-day-message'));
fail=false;await actionContext.handleTestingDayAction(button);
assert.equal(errors.size,0);assert.match(summary,/Testing Day finished/);assert.equal(cardFeedback.textContent,'');assert.equal(button.disabled,false);
console.log('Archived facility, configured Testing Day labels and Finish retry regression checks passed');
