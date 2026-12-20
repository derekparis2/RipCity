import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const nodes=new Map(),classes=new Set();let focus=0;
const trigger={isConnected:true,focus:()=>focus++};
function makeDialog(){const buttons=new Map();return {events:{},open:false,setAttribute(){},querySelector(selector){if(!buttons.has(selector))buttons.set(selector,{addEventListener(_type,fn){this.click=fn;}});return buttons.get(selector);},addEventListener(type,fn){this.events[type]=fn;},showModal(){this.open=true;},close(){this.open=false;this.events.close();},remove(){nodes.delete(this.id);},getBoundingClientRect:()=>({left:100,top:100,right:500,bottom:600})};}
const context=vm.createContext({document:{activeElement:trigger,getElementById:id=>nodes.get(id),createElement:makeDialog,body:{append:node=>nodes.set(node.id,node),classList:{add:n=>classes.add(n),remove:n=>classes.delete(n)}}},window:{RipCityUI:{text:v=>String(v).replaceAll('<','&lt;').replaceAll('>','&gt;')}}});
vm.runInContext(fs.readFileSync('js/coach/workouts/programming-calendar.js','utf8'),context);
const error={message:'Could not unassign the selected workouts. Nothing was removed.\nWeek 1 Friday — Week 1: Friday - Full <body> — Dec 11, 2026: this member has saved activity; started workouts are protected.\nDeselect the blocked workouts and try again.'};
let pending=context.confirmStartedWorkoutUnassignment(error);let dialog=nodes.get('confirm-started-unassignment');
assert.equal(dialog.open,true);assert.match(dialog.innerHTML,/Unassign started workout\?/);assert.match(dialog.innerHTML,/Saved results stay in history/);assert.match(dialog.innerHTML,/<details><summary>View affected workouts \(1\)/);assert.match(dialog.innerHTML,/Full &lt;body&gt;/);assert.doesNotMatch(dialog.innerHTML,/Could not unassign|Deselect the blocked|Force unassign|Week 1/,'verbose server error is not repeated');assert.match(dialog.innerHTML,/data-cancel-unassign autofocus/,'safe action receives initial focus');
assert.equal(await context.confirmStartedWorkoutUnassignment(error),false,'second confirmation cannot stack');
dialog.querySelector('[data-cancel-unassign]').click();assert.equal(await pending,false);assert.equal(nodes.size,0);assert.equal(classes.size,0);assert.equal(focus,1);
pending=context.confirmStartedWorkoutUnassignment(error);dialog=nodes.get('confirm-started-unassignment');dialog.querySelector('[data-confirm-unassign]').click();assert.equal(await pending,true);
pending=context.confirmStartedWorkoutUnassignment(error);dialog=nodes.get('confirm-started-unassignment');dialog.close();assert.equal(await pending,false,'Escape/native dismissal cancels');
pending=context.confirmStartedWorkoutUnassignment(error);dialog=nodes.get('confirm-started-unassignment');dialog.events.click({target:dialog,clientX:10,clientY:10});assert.equal(await pending,false,'outside tap cancels');
console.log('Short unassign dialog: optional affected list, safe focus, explicit confirm, Cancel/Escape/backdrop and duplicate protection passed.');
