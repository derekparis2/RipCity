import { randomUUID } from 'node:crypto';
import { createHandler } from '../ai-workout.mjs';
import '../../../js/coach/workouts/ai-program-generation.js';
const generation = globalThis.RipCityAIProgramGeneration;
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

export function isTrustedJobOrigin(origin, env) {
  const url = new URL(origin);
  const mainOrigins = ['https://onebetterperformance.com','https://www.onebetterperformance.com',
    'https://rip-city-training.netlify.app','https://onebetterperformance-staging.netlify.app', env.URL]
    .filter(Boolean).map(value => { try { return new URL(value).origin; } catch { return ''; } });
  if (mainOrigins.includes(url.origin)) return true;
  // SITE_NAME and URL exist at function runtime. DEPLOY_URL/DEPLOY_PRIME_URL
  // are build-only and cannot authorize a running Deploy Preview worker.
  if (url.protocol !== 'https:' || url.port) return false;
  for (const site of new Set(['onebetterperformance-staging', env.SITE_NAME].filter(Boolean))) {
    if (!/^[a-z0-9][a-z0-9-]*$/.test(site)) continue;
    const suffix = `--${site}.netlify.app`;
    if (url.hostname.endsWith(suffix) && /^(deploy-preview-\d+|[a-f0-9]{24})$/.test(url.hostname.slice(0, -suffix.length))) return true;
  }
  return false;
}

export function createJobRunner({ env = process.env, fetcher = fetch, now = Date.now, pause = delay,
  generate = createHandler({ env, fetcher }), workerId = randomUUID, logger = console } = {}) {
  return async request => {
    const token = request.headers.get('authorization');
    const origin = new URL(request.url).origin;
    if (!isTrustedJobOrigin(origin, env)) { logger.warn('AI background startup rejected', { stage: 'origin' }); return; }
    const project = ['onebetterperformance.com','www.onebetterperformance.com','rip-city-training.netlify.app']
      .includes(new URL(request.url).hostname) ? 'fdzmfohcuratbuitkwoy' : 'xjgmjliqqkhfnqphigbk';
    if (!/^Bearer \S+$/.test(token || '')) { logger.warn('AI background startup rejected', { stage: 'authentication' }); return; }
    if (env.AI_SUPABASE_URL !== `https://${project}.supabase.co` || !env.AI_SUPABASE_PUBLISHABLE_KEY) {
      logger.warn('AI background startup rejected', { stage: 'environment' }); return;
    }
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
    try { job = await rpc('claim'); } catch { logger.error('AI background startup failed', { stage: 'claim' }); return; }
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
        if (!response.ok) throw Object.assign(new Error(data.error || 'AI generation failed.'), { retryable: data.retryable === true, batchFallback: data.batchFallback === true });
        return data;
      };
      const pauseAndRenew = async ms => { await persist(); await pause(ms); };
      let result;
      if (job.mode === 'program') {
        result = await generation.run(state, { now, pause: pauseAndRenew, request: call,
          batchSize: env.AI_PROGRAM_BATCH_SIZE === '1' ? 1 : env.AI_PROGRAM_BATCH_SIZE === '2' ? 2 : 4,
          onCheckpoint: () => persist(),
          onProgress: info => { progress = info.splittingBatch ? `${info.completed}/${info.total} ready. Continuing one workout at a time to preserve the full prescription.` : info.retrying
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
