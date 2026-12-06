import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';
const source=await readFile('js/shared/facility-shell.js','utf8');
const listeners=new Map();
const location={pathname:'/member-dashboard.html',search:'',href:'member-dashboard.html'};
const document={documentElement:{dataset:{}},readyState:'loading',addEventListener(name,handler){listeners.set(name,handler);}};
const window={location,sessionStorage:{getItem(){return null;}}};
const context=vm.createContext({window,document,URLSearchParams,console});
vm.runInContext(source,context);
assert.equal(document.documentElement.dataset.memberState,'loading','the head script gates the first paint');
let signOutCalls=0;
const button={disabled:false,textContent:'Log Out'};
let stopped=0;
const event={target:{closest:()=>button},preventDefault(){},stopImmediatePropagation(){stopped++;}};
const click=listeners.get('click');
const first=click(event);
assert.equal(button.disabled,true);
assert.equal(button.textContent,'Signing Out…');
await click(event);
assert.equal(signOutCalls,0,'sign-out waits for dependencies instead of dropping the early click');
window.AppFeedback={async signOut(){signOutCalls++;return true;}};
document.readyState='interactive';
listeners.get('DOMContentLoaded')();
await first;
assert.equal(signOutCalls,1,'repeated early clicks cause one sign-out');
assert.equal(location.href,'login.html');
assert.equal(stopped,2,'existing page handlers cannot submit a second logout');
location.href='member-dashboard.html';
window.AppFeedback.signOut=async()=>false;
await click(event);
assert.equal(location.href,'member-dashboard.html','a failed sign-out never navigates away');
assert.equal(button.disabled,false,'failed sign-out can be retried');
assert.equal(button.textContent,'Log Out');
const html=await readFile('member-dashboard.html','utf8');
assert.equal((html.match(/<h2>Dashboard<\/h2>/g)||[]).length,1,'dashboard has one page title');
const profile=await readFile('profile.html','utf8');
assert.match(profile,/<h2 id="profile-hero-heading">Profile<\/h2>/);
const css=await readFile('css/styles.css','utf8');
assert.match(css,/data-member-state="ready"/);
assert.match(css,/:not\(\.member-loading-message\):not\(\.auth-message\)/,'loading never hides its own message');
console.log('Member first-paint and early sign-out regression checks passed');

// Page content remains gated until its final data request settles, and a failed
// request keeps placeholders hidden while exposing an actionable error.
const memberSource=await readFile('js/member/member-dashboard.js','utf8');
const initSource=memberSource.slice(memberSource.indexOf('async function initMemberPage()'),memberSource.indexOf('// Logs out the current user.'));
let releaseGoals;
const loadingNote={textContent:'Loading',setAttribute(name,value){this[name]=value;}};
const page=vm.createContext({
  document:{body:{dataset:{memberPage:'goals'}},documentElement:{dataset:{}},querySelector:()=>loadingNote},
  window:{RipCityAccess:{isModuleEnabled:()=>false}},console:{error(){}},
  showH2KMessage(){},getApprovedUserAccess:async()=>({membership:{id:'membership'},facilityConfig:{}}),
  getTodayString:()=> '2026-11-28',getMonthStart:v=>v,parseAssignmentDate:v=>v,
  setMemberTypeText(){},getMemberTypeLabel:()=> 'Member',getMemberProfile:async()=>({id:'member'}),
  updateMemberShell(){},getCurrentMemberGroupIds:async()=>[],applyMemberModuleVisibility(){},
  loadMemberGoals:()=>new Promise(resolve=>{releaseGoals=resolve;})
});
vm.runInContext(initSource,page);
const startup=page.initMemberPage();
// Wait for the controlled final request rather than using a wall-clock delay.
while(!releaseGoals)await Promise.resolve();
assert.equal(page.document.documentElement.dataset.memberState,'loading');
releaseGoals();await startup;
assert.equal(page.document.documentElement.dataset.memberState,'ready');
page.getApprovedUserAccess=async()=>{throw new Error('Connection failed');};
await page.initMemberPage();
assert.equal(page.document.documentElement.dataset.memberState,'error');
assert.equal(loadingNote.role,'alert');
assert.match(loadingNote.textContent,/Connection failed.*Reload to try again/);
