import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const template = fs.readFileSync('docs/AI_COACH_PROMPT_GUIDE.md','utf8');
function page({mode='program',offline=false,clipboardDenied=false,modern=false}={}) {
  const nodes=new Map(); let ready; let requests=0; let clipboard='';
  const node=id=>{if(!nodes.has(id))nodes.set(id,{value:'',hidden:false,disabled:false,dataset:{},events:{},attributes:{},textContent:'',addEventListener(event,fn){this.events[event]=fn;},setAttribute(key,value){this.attributes[key]=value;},focus(){this.focused=true;},select(){this.selected=true;}});return nodes.get(id);};
  node('ai-workout-panel').dataset.aiMode=mode; node('ai-prompt-format').hidden=true;
  node('ai-workout-prompt').value='My existing training instructions';
  const context=vm.createContext({document:{getElementById:node,addEventListener(_event,fn){ready=fn;}},
    fetch:async url=>{requests++;assert.match(url,/^\/docs\/AI_COACH_PROMPT_GUIDE\.md\?/);return {ok:!offline,text:async()=>template};},
    ...(modern ? {Blob,ClipboardItem:class {constructor(data){this.data=data;}}} : {}),
    navigator:{clipboard:{...(modern ? {write:async items=>{const blob=await items[0].data['text/plain'];clipboard=await blob.text();}} : {}),writeText:async value=>{if(clipboardDenied)throw Error('denied');clipboard=value;}}}});
  vm.runInContext(fs.readFileSync('js/coach/workouts/ai-prompt-format.js','utf8'),context);ready();
  return {node,get requests(){return requests;},get clipboard(){return clipboard;},online(){offline=false;}};
}
const p=page();assert.equal(p.requests,0,'format loads only on copy');
await p.node('ai-prompt-format-copy').events.click();
assert.match(p.clipboard,/Tempo: \[exact notation/);
assert.doesNotMatch(p.clipboard.split('WEEK 1')[0],/Session duration:/,'duration belongs to individual workouts');
assert.match(p.node('ai-prompt-format-status').textContent,/Copied/);
await p.node('ai-prompt-format-copy').events.click();assert.equal(p.requests,1,'repeated copy reuses the loaded format');
assert.equal(p.node('ai-workout-prompt').value,'My existing training instructions','copy does not overwrite coach prompt');
const single=page({mode:'workout'});await single.node('ai-prompt-format-copy').events.click();
assert.match(single.clipboard,/return ONE workout/);
const denied=page({clipboardDenied:true});await denied.node('ai-prompt-format-copy').events.click();
assert.match(denied.node('ai-prompt-format-status').textContent,/Could not copy/);assert.equal(denied.node('ai-prompt-format-copy').disabled,false);
const failure=page({offline:true});await failure.node('ai-prompt-format-copy').events.click();
assert.match(failure.node('ai-prompt-format-status').textContent,/try again/);
failure.online();await failure.node('ai-prompt-format-copy').events.click();assert.match(failure.clipboard,/PROGRAM/,'failed loads can retry');
for(const file of ['coach-programming.html','coach-workouts.html']){
 const html=fs.readFileSync(file,'utf8');assert.match(html,/id="ai-prompt-format-copy">Copy prompt format/);assert.doesNotMatch(html,/ai-prompt-format-text|ai-prompt-format-toggle|ai-prompt-format-close/);assert.match(html,/ai-prompt-format\.js\?v=/);
}
console.log('Direct prompt-format copying, per-workout duration, clipboard failure, retry, and prompt preservation passed');

const modern=page({modern:true});await modern.node('ai-prompt-format-copy').events.click();assert.match(modern.clipboard,/PROGRAM/);assert.match(modern.node('ai-prompt-format-status').textContent,/Copied/);
