// Generation is resumable in this tab; nothing is saved until the full preview is approved.
(function (root) {
  function wait(ms, signal) {
    return new Promise((resolve, reject) => {
      if (signal?.aborted) return reject(new DOMException('Stopped', 'AbortError'));
      const timer = setTimeout(() => { signal?.removeEventListener('abort', abort); resolve(); }, ms);
      function abort() { clearTimeout(timer); reject(new DOMException('Stopped', 'AbortError')); }
      signal?.addEventListener('abort', abort, { once: true });
    });
  }
  function createJob({ prompt, options, facilityId, groupId, previous = null }) {
    return { prompt, options, facilityId, groupId, previous, plan: null, sessions: [], lastRequestAt: null };
  }
  async function run(job, { request, onProgress = () => {}, signal, pause = wait, now = Date.now }) {
    const call = async body => {
      signal?.throwIfAborted();
      const remaining = job.lastRequestAt === null ? 0 : 15000 - (now() - job.lastRequestAt);
      if (remaining > 0) {
        onProgress({ completed: job.sessions.length, total: job.plan?.sessions.length || job.options.weeks * job.options.days.length, waiting: true });
        await pause(remaining, signal);
      }
      signal?.throwIfAborted();
      job.lastRequestAt = now();
      return request({ facility_id: job.facilityId, group_id: job.groupId, mode: 'program', options: job.options, prompt: job.prompt, ...body }, signal);
    };
    if (!job.plan) {
      onProgress({ completed: 0, total: job.options.weeks * job.options.days.length, planning: true });
      const response = await call({ stage: 'plan', draft: job.previous });
      if (!response.plan?.sessions?.length) throw new Error('The program plan was incomplete. Try again.');
      job.plan = response.plan;
    }
    while (job.sessions.length < job.plan.sessions.length) {
      const index = job.sessions.length;
      const slot = job.plan.sessions[index];
      onProgress({ completed: index, total: job.plan.sessions.length, slot });
      const oldSlot = job.previous?.schedule.find(s => s.week_number === slot.week_number && s.day_of_week === slot.day_of_week);
      const response = await call({ stage: 'session', plan: job.plan, session_index: index,
        draft: oldSlot ? job.previous.workouts[oldSlot.workout_index] : null });
      if (!response.workout || !response.draft || response.session_index !== index) throw new Error('The AI returned the wrong session. Resume to retry it.');
      job.sessions.push({ workout: response.workout, draft: response.draft });
      onProgress({ completed: job.sessions.length, total: job.plan.sessions.length, slot });
    }
    const schedule = job.plan.sessions.map((slot, workout_index) => ({ week_number: slot.week_number, day_of_week: slot.day_of_week, workout_index }));
    const common = { name: job.plan.name, description: job.plan.description, duration_weeks: job.options.weeks,
      days: [...job.options.days].sort((a,b) => a-b), schedule };
    return { mode: 'program', group_id: job.groupId,
      draft: { ...common, workouts: job.sessions.map(s => s.draft) },
      program: { ...common, workouts: job.sessions.map(s => s.workout) } };
  }
  root.RipCityAIProgramGeneration = { createJob, run };
})(typeof window === 'undefined' ? globalThis : window);
