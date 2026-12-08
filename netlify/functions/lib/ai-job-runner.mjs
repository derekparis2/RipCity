import { randomUUID } from 'node:crypto';
import { createHandler } from '../ai-workout.mjs';
import '../../../js/coach/workouts/ai-program-generation.js';
const generation = globalThis.RipCityAIProgramGeneration;
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

export function createJobRunner({ env = process.env, fetcher = fetch, now = Date.now, pause = delay,
  generate = createHandler({ env, fetcher }), workerId = randomUUID } = {}) {
  return async request => {
    const token = request.headers.get('authorization');
    const origin = new URL(request.url).origin;
    const trustedOrigins = ['https://onebetterperformance.com','https://www.onebetterperformance.com',
      'https://rip-city-training.netlify.app','https://onebetterperformance-staging.netlify.app',
      env.URL, env.DEPLOY_URL, env.DEPLOY_PRIME_URL].filter(Boolean).map(value => { try { return new URL(value).origin; } catch { return ''; } });
    if (!trustedOrigins.includes(origin)) return;
    const project = ['onebetterperformance.com','www.onebetterperformance.com','rip-city-training.netlify.app']
      .includes(new URL(request.url).hostname) ? 'fdzmfohcuratbuitkwoy' : 'xjgmjliqqkhfnqphigbk';
    if (!/^Bearer \S+$/.test(token || '') || env.AI_SUPABASE_URL !== `https://${project}.supabase.co` || !env.AI_SUPABASE_PUBLISHABLE_KEY) return;
    let body;
    try { const raw = await request.text(); if (raw.length > 2000) return; body = JSON.parse(raw); } catch { return; }
    if (!/^[0-9a-f-]{36}$/i.test(body.job_id || '')) return;
    const lease = workerId();
    const rpc = async (action, payload = {}) => {
      const response = await fetcher(`${env.AI_SUPABASE_URL}/rest/v1/rpc/ai_generation_job`, {
        method: 'POST', signal: AbortSignal.timeout(15000), headers: { apikey: env.AI_SUPABASE_PUBLISHABLE_KEY,
          Authorization: token, 'Content-Type': 'application/json' },
        body: JSON.stringify({ p_action: action, p_job_id: body.job_id, p_worker_id: lease, p_payload: payload }),
      });
      if (!response.ok) throw new Error('Could not update generation progress. Reopen AI Drafts and resume.');
      return response.json();
    };
    let job;
    try { job = await rpc('claim'); } catch { return; }
    if (!job) return; // Duplicate delivery or an already finished job.
    let state = job.checkpoint?.prompt ? job.checkpoint : generation.createJob({
      prompt: job.input.prompt, options: job.input.options, facilityId: job.facility_id, previous: job.input.draft || null,
    });
    let progress = 'Generating draft…';
    const persist = (status = 'running', result = null, message = progress) => rpc('checkpoint', { status, checkpoint: state, result, message });
    const start = now();
    try {
      if (env.AI_BACKGROUND_ENABLED !== 'true' || env.AI_WORKOUT_ENABLED !== 'true') throw new Error('Background AI generation is disabled. Contact your platform owner.');
      const call = async payload => {
        if (now() - start > 600000) throw Object.assign(new Error('Continue in another worker'), { yieldWorker: true });
        await persist(); // Renew lease and observe a coach's Pause before each AI call.
        const response = await generate(new Request(`${new URL(request.url).origin}/.netlify/functions/ai-workout`, {
          method: 'POST', headers: { Authorization: token, 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
        }));
        const data = await response.json();
        if (!response.ok) throw Object.assign(new Error(data.error || 'AI generation failed.'), { retryable: data.retryable === true });
        return data;
      };
      const pauseAndRenew = async ms => { await persist(); await pause(ms); };
      let result;
      if (job.mode === 'program') {
        result = await generation.run(state, { now, pause: pauseAndRenew, request: call,
          onCheckpoint: () => persist(),
          onProgress: info => { progress = info.retrying
            ? `${info.completed}/${info.total} ready. ${info.error.message} Retrying in ${info.delayMs / 1000}s.`
            : `${info.completed}/${info.total} workouts ready.`; },
        });
      } else {
        result = await generation.retry(() => call({ facility_id: job.facility_id, mode: 'workout', prompt: job.input.prompt, draft: job.input.draft }),
          { pause: pauseAndRenew, onRetry: info => { progress = `${info.error.message} Retrying in ${info.delayMs / 1000}s.`; } });
      }
      await persist('ready', { ...result, import_id: job.id, facility_id: job.facility_id }, 'Your AI draft is ready to review. Nothing has been assigned.');
    } catch (error) {
      if (error.yieldWorker) {
        // Yield well before Netlify's 15-minute limit. Only a tiny job ID and
        // transient user JWT cross invocations; no token is stored in the DB.
        try {
          await persist('queued', null, 'Continuing generation…');
          const next = await fetcher(`${new URL(request.url).origin}/.netlify/functions/ai-generation-background`, {
            method: 'POST', headers: { Authorization: token, 'Content-Type': 'application/json' }, body: JSON.stringify({ job_id: job.id }),
            signal: AbortSignal.timeout(15000),
          });
          if (next.status !== 202) throw new Error('Continuation was not accepted');
        } catch { /* Stale queued jobs become failed/resumable in the inbox. */ }
      } else {
        // If Pause revoked the lease, or auth expired, leave the checkpoint
        // intact. The inbox detects stale leases if this write cannot succeed.
        try { await persist('failed', null, error.message); } catch {}
      }
    }
  };
}
