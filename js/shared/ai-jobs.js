// In-app job inbox on every coach page. No browser notification permission,
// credentials in storage, automatic approval, or automatic assignment.
(() => {
  let enabled;
  let checking = false;
  let currentUser = null;
  const listeners = new Set();
  const rpc = async (action, jobId, payload, facilityId) => {
    const { data, error } = await db.rpc('ai_generation_job', { p_action: action, p_job_id: jobId || null,
      p_facility_id: facilityId || null, p_payload: payload || {} });
    if (error) throw new Error(error.message || 'Could not load AI drafts.');
    return data;
  };
  async function available() {
    if (enabled !== undefined) return enabled;
    try {
      const response = await fetch('/.netlify/functions/ai-generation', { signal: AbortSignal.timeout(10000) });
      if (!response.ok) return false;
      const data = await response.json();
      enabled = data.enabled === true;
      return enabled;
    } catch { return false; }
  }
  async function dispatch(jobId) {
    const { data, error } = await db.auth.getSession();
    if (error || !data.session) throw new Error('Sign in again to resume your AI draft.');
    const response = await fetch('/.netlify/functions/ai-generation-background', { method: 'POST',
      headers: { Authorization: `Bearer ${data.session.access_token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ job_id: jobId }), signal: AbortSignal.timeout(15000) });
    if (response.status !== 202) throw new Error('Could not start background generation. Your draft is kept in AI Drafts; open it and resume.');
    poll();
  }
  async function start(input, facilityId) {
    const id = window.crypto.randomUUID();
    const created = await rpc('create', id, input, facilityId);
    // Once create succeeds, retain its ID even if dispatch cannot be confirmed.
    try { await dispatch(created.id); } catch (error) {
      try { await rpc('pause', created.id); } catch {}
      error.jobId = created.id; poll(); throw error;
    }
    return created.id;
  }
  async function resume(id) {
    const job = await rpc('enqueue', id);
    if (job.dispatch) await dispatch(id);
  }
  function jobLink(job) {
    const url = new URL(job.mode === 'program' ? 'coach-programming.html' : 'coach-workouts.html', window.location.href);
    if (job.mode === 'program') url.searchParams.set('view', 'programs');
    url.searchParams.set('facility_id', job.facility_id);
    url.searchParams.set('ai_job', job.id);
    url.hash = 'ai-workout-panel';
    return url.pathname + url.search + url.hash;
  }
  function inbox() {
    let element = document.getElementById('ai-job-inbox');
    if (!element) {
      element = document.createElement('aside'); element.id = 'ai-job-inbox'; element.className = 'ai-job-inbox';
      element.setAttribute('aria-label', 'AI drafts'); document.body.append(element);
    }
    return element;
  }
  async function poll() {
    if (checking) return;
    checking = true;
    try {
      if (!await available()) return;
      const { data } = await db.auth.getSession();
      if (!data.session) { document.getElementById('ai-job-inbox')?.remove(); currentUser = null; return; }
      if (currentUser !== data.session.user.id) { document.getElementById('ai-job-inbox')?.remove(); currentUser = data.session.user.id; }
      const jobs = await rpc('list');
      const element = inbox(); element.replaceChildren();
      const visible = jobs.filter(job => ['running','queued'].includes(job.status) || job.unread);
      element.hidden = !visible.length;
      for (const job of visible.slice(0, 4)) {
        const item = document.createElement('div'); item.className = 'ai-job-notice';
        const label = document.createElement('p'); label.setAttribute('role', 'status');
        const total = job.total || (job.mode === 'workout' ? 1 : 0);
        const count = total ? `: ${Math.min(job.completed || 0, total)}/${total} workouts` : '';
        label.textContent = job.status === 'ready' ? 'AI draft ready to review' : job.status === 'failed' ? 'AI generation needs attention'
          : job.status === 'paused' ? `AI generation paused${count}` : job.phase === 'queued' ? `AI queued${count}`
          : job.phase === 'planning' || !total ? `Planning schedule${count}` : `AI generating${count}`;
        const link = document.createElement('a'); link.href = jobLink(job); link.textContent = job.status === 'ready' ? 'Review draft' : 'Open AI draft';
        item.append(label, link);
        const progress = document.createElement('progress');
        progress.setAttribute('aria-label', 'AI draft generation progress');
        if (total) {
          progress.max = total;
          progress.value = job.status === 'ready' ? total : Math.min(job.completed || 0, total);
        } else progress.hidden = true; // Unknown totals must not look like measurable progress.
        item.append(progress);
        if (['queued','running','paused','failed'].includes(job.status)) {
          const control = document.createElement('button');
          const isRunning = ['queued','running'].includes(job.status);
          control.type = 'button'; control.className = 'ai-job-toggle';
          control.textContent = isRunning ? 'Stop' : 'Resume';
          control.setAttribute('aria-label', isRunning ? 'Stop AI generation and keep progress' : 'Resume AI generation');
          control.addEventListener('click', async () => {
            if (control.disabled) return;
            control.disabled = true;
            label.textContent = isRunning ? 'Stopping generation; completed workouts will be kept…' : 'Resuming generation…';
            try {
              if (isRunning) await rpc('pause', job.id);
              else await resume(job.id);
              await poll();
            } catch (error) {
              label.textContent = error.message || 'Could not update generation. Try again.';
              control.disabled = false;
            }
          });
          item.append(control);
        }
        if (['ready','failed','paused'].includes(job.status)) {
          const dismiss = document.createElement('button'); dismiss.type = 'button'; dismiss.textContent = 'Dismiss';
          dismiss.addEventListener('click', async () => { try { await rpc('ack', job.id); item.remove(); } catch { label.textContent = 'Could not dismiss. Try again.'; } });
          item.append(dismiss);
        }
        element.append(item);
      }
      for (const listener of listeners) listener(jobs);
    } catch { /* Network or no job migration: leave the normal coach page usable. */ }
    finally { checking = false; }
  }
  window.RipCityAIJobs = { available, start, resume, read: id => rpc('read', id), pause: id => rpc('pause', id),
    consume: id => rpc('consume', id), acknowledge: id => rpc('ack', id), poll,
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); } };
  document.addEventListener('DOMContentLoaded', () => { poll(); setInterval(poll, 15000); });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) poll(); });
})();
