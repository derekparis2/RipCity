import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const nodes = new Map();
const element = tag => ({ tag, children: [], events: {}, hidden: false,
  setAttribute() {}, removeAttribute() {}, append(...children) { this.children.push(...children); for (const child of children) if (child.id) nodes.set(child.id, child); },
  replaceChildren() { this.children = []; }, addEventListener(name, fn) { this.events[name] = fn; },
  remove() { if (this.id) nodes.delete(this.id); this.removed = true; },
});
let session = { access_token: 'transient-token', user: { id: 'coach' } };
const jobs = [
  { id: 'ready-job', facility_id: 'facility-1', mode: 'program', status: 'ready', unread: true },
  { id: 'failed-job', facility_id: 'facility-1', mode: 'workout', status: 'failed', unread: true },
  { id: 'running-job', facility_id: 'facility-1', mode: 'program', status: 'running', completed: 3, total: 16 },
];
const dispatches = []; const actions = []; let rpcCalls = 0; let rejectPause = false;
const context = vm.createContext({
  window: { location: { href: 'https://preview.netlify.app/coach-dashboard.html' }, crypto: { randomUUID: () => 'new-job' } },
  document: { body: element('body'), getElementById: id => nodes.get(id), createElement: element, addEventListener() {} },
  AbortSignal, URL, setInterval() {},
  db: { auth: { getSession: async () => ({ data: { session } }) }, rpc: async (_name, args) => {
    rpcCalls++; actions.push(args);
    if (args.p_action === 'pause' && rejectPause) return { error: { message: 'Current facility staff access is required.' } };
    if (args.p_action === 'pause') { const job = jobs.find(job => job.id === args.p_job_id); job.status = 'paused'; job.unread = true; }
    if (args.p_action === 'list') return { data: jobs };
    if (args.p_action === 'ack') jobs.find(job => job.id === args.p_job_id).unread = false;
    if (args.p_action === 'create') return { data: { id: args.p_job_id } };
    if (args.p_action === 'enqueue') { jobs.find(job => job.id === args.p_job_id).status = 'queued'; return { data: { id: args.p_job_id, dispatch: true } }; }
    return { data: { id: args.p_job_id } };
  } },
  fetch: async (url, options) => {
    if (url.endsWith('ai-generation')) return Response.json({ enabled: true });
    assert.equal(options.headers.Authorization, 'Bearer transient-token');
    assert.ok(['new-job','running-job'].includes(JSON.parse(options.body).job_id));
    dispatches.push(url); return new Response(null, { status: 202 });
  },
});
vm.runInContext(fs.readFileSync('js/shared/ai-jobs.js', 'utf8'), context);
const client = context.window.RipCityAIJobs;
let updated = 0; client.subscribe(() => { updated++; });
await client.poll();
const inbox = nodes.get('ai-job-inbox');
assert.equal(inbox.children.length, 3);
assert.equal(inbox.children[0].children[0].textContent, 'AI draft ready to review');
const programLink = inbox.children[0].children[1].href;
assert.match(programLink, /coach-programming.html/);
assert.match(programLink, /facility_id=facility-1/);
assert.match(programLink, /ai_job=ready-job/);
assert.match(programLink, /view=programs/);
assert.equal(inbox.children[1].children[0].textContent, 'AI generation needs attention');
assert.match(inbox.children[1].children[1].href, /coach-workouts.html/);
assert.match(inbox.children[2].children[0].textContent, /3\/16/);
assert.equal(inbox.children[0].children[2].tag, 'progress');
assert.equal(inbox.children[2].children[2].max, 16);
assert.equal(inbox.children[2].children[2].value, 3);
await inbox.children[0].children[3].events.click();
await client.poll();
assert.equal(inbox.children.length, 2, 'acknowledgement persists across subsequent polls');
assert.ok(updated >= 2);
await client.start({ mode: 'workout', prompt: 'Upper' }, 'facility-1');
await new Promise(resolve => setImmediate(resolve));
assert.equal(dispatches.length, 1);
assert.ok(dispatches[0].endsWith('ai-generation-background'));
jobs.push({ id: 'planning-job', facility_id: 'facility-1', mode: 'program', status: 'running', phase: 'planning', total: 16, completed: 0 });
await client.poll();
const planning = inbox.children.find(item => item.children[0].textContent.includes('Planning schedule'));
assert.equal(planning.children[0].textContent, 'Planning schedule: 0/16 workouts');
assert.equal(planning.children[2].max, 16);
assert.equal(planning.children[2].value, 0, 'planning displays a real zero, not an animated indeterminate bar');
jobs.push({ id: 'legacy-job', facility_id: 'facility-1', mode: 'program', status: 'running', total: 0, completed: 0 });
await client.poll();
const unknown = inbox.children.find(item => item.children[0].textContent === 'Planning schedule');
assert.equal(unknown.children[2].hidden, true, 'unknown legacy totals never show a bouncing progress bar');
let runningNotice = inbox.children.find(item => item.children[0].textContent.includes('3/16'));
let stop = runningNotice.children.find(child => child.textContent === 'Stop');
assert.ok(stop, 'active jobs have Stop on any coach page');
rejectPause = true;
await stop.events.click();
assert.match(runningNotice.children[0].textContent, /staff access/);
assert.equal(stop.disabled, false, 'failed controls re-enable and expose their error');
rejectPause = false;
await stop.events.click();
assert.ok(actions.some(action => action.p_action === 'pause' && action.p_job_id === 'running-job'));
assert.equal(jobs.find(job => job.id === 'running-job').completed, 3);
await client.poll();
const pausedNotice = inbox.children.find(item => item.children[0].textContent.includes('paused: 3/16'));
const resumeButton = pausedNotice.children.find(child => child.textContent === 'Resume');
assert.ok(resumeButton);
await resumeButton.events.click();
await new Promise(resolve => setImmediate(resolve));
assert.ok(actions.some(action => action.p_action === 'enqueue' && action.p_job_id === 'running-job'));
assert.equal(jobs.find(job => job.id === 'running-job').completed, 3, 'Resume never resets completed work');
assert.equal(actions.some(action => action.p_action === 'consume'), false, 'bar controls never discard a draft');
session = null; await client.poll();
assert.equal(nodes.has('ai-job-inbox'), false, 'sign-out removes another account’s draft notices');
const before = rpcCalls;
await client.poll(); assert.equal(rpcCalls, before, 'no job reads while signed out');
console.log('Ready/failed notifications, progress, scoped deep links, acknowledgement, dispatch and signed-out isolation passed');
