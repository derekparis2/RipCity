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
  async function retry(operation, { signal, pause = wait, onRetry = () => {}, budget = { remaining: 2 } } = {}) {
    for (let attempt = 0; ; attempt++) {
      signal?.throwIfAborted();
      try { return await operation(); }
      catch (error) {
        if (signal?.aborted || error.name === 'AbortError') throw error;
        const temporary = error.retryable === true || error.name === 'TimeoutError' || (error.name === 'TypeError' && error.retryable !== false);
        if (!temporary || attempt >= 2 || budget.remaining <= 0) throw error;
        budget.remaining--;
        const delayMs = 15000 * (2 ** attempt);
        onRetry({ attempt: attempt + 1, maxRetries: 2, delayMs, error });
        await pause(delayMs, signal);
      }
    }
  }
  function createJob({ prompt, options, facilityId, previous = null }) {
    return { prompt, options, facilityId, previous, plan: null, sessions: [], lastRequestAt: null };
  }
  function exerciseBindings(job) {
    const bindings = new Map();
    for (const session of job.sessions) {
      for (const [blockIndex, block] of (session.draft.blocks || []).entries()) {
        for (const [exerciseIndex, exercise] of block.exercises.entries()) {
          const requested = exercise.requested_name || exercise.new_exercise?.name ||
            session.workout.workout_blocks?.[blockIndex]?.workout_exercises?.[exerciseIndex]?.name;
          if (!requested || bindings.has(requested.trim().toLowerCase())) continue;
          bindings.set(requested.trim().toLowerCase(), { requested_name: requested,
            ...(exercise.new_exercise ? { new_exercise: exercise.new_exercise } : { template_id: exercise.template_id }) });
        }
      }
    }
    return [...bindings.values()];
  }
  async function run(job, { request, onProgress = () => {}, onCheckpoint = async () => {}, signal, pause = wait, now = Date.now, batchSize = 1 }) {
    const budget = { remaining: 6 };
    const call = (body, verify) => retry(async () => {
      signal?.throwIfAborted();
      const remaining = job.lastRequestAt === null ? 0 : 15000 - (now() - job.lastRequestAt);
      if (remaining > 0) {
        onProgress({ completed: job.sessions.length, total: job.plan?.sessions.length || job.options.weeks * job.options.days.length, waiting: true });
        await pause(remaining, signal);
      }
      signal?.throwIfAborted();
      job.lastRequestAt = now();
      let response;
      try { response = await request({ facility_id: job.facilityId, mode: 'program', options: job.options, prompt: job.prompt, ...body }, signal); }
      catch (error) {
        if (body.stage === 'batch' && error.batchFallback) error.retryable = false;
        throw error;
      }
      signal?.throwIfAborted();
      verify(response);
      return response;
    }, { signal, pause, budget, onRetry: info => onProgress({ completed: job.sessions.length,
      total: job.plan?.sessions.length || job.options.weeks * job.options.days.length,
      slot: job.plan?.sessions[job.sessions.length], retrying: true, ...info }) });
    if (!job.plan) {
      onProgress({ completed: 0, total: job.options.weeks * job.options.days.length, planning: true });
      const response = await call({ stage: 'plan', draft: job.previous }, response => {
        if (!response.plan?.sessions?.length) throw Object.assign(new Error('The program plan was incomplete. Try again.'), { retryable: true });
      });
      job.plan = response.plan;
      await onCheckpoint(job);
    }
    while (job.sessions.length < job.plan.sessions.length) {
      const index = job.sessions.length;
      const slot = job.plan.sessions[index];
      onProgress({ completed: index, total: job.plan.sessions.length, slot });
      if ([2,4].includes(batchSize) && !job.singleSessionFallback && index + 1 < job.plan.sessions.length) {
        const indices = Array.from({ length: Math.min(batchSize, job.plan.sessions.length - index) }, (_, offset) => index + offset);
        try {
          const response = await call({ stage: 'batch', plan: job.plan, session_indices: indices,
            exercise_bindings: exerciseBindings(job), drafts: indices.map(session_index => {
              const current = job.plan.sessions[session_index];
              const previous = job.previous?.schedule.find(s => s.week_number === current.week_number && s.day_of_week === current.day_of_week);
              return { session_index, draft: previous ? job.previous.workouts[previous.workout_index] : null };
            }) }, response => {
            if (!Array.isArray(response.sessions) || response.sessions.length !== indices.length ||
              response.sessions.some((session, offset) => session.session_index !== indices[offset] || !session.workout || !session.draft)) {
              throw Object.assign(new Error('The AI batch was incomplete. Continuing one workout at a time.'), { batchFallback: true, retryable: false });
            }
          });
          job.sessions.push(...response.sessions.map(session => ({ workout: session.workout, draft: session.draft })));
          await onCheckpoint(job);
          onProgress({ completed: job.sessions.length, total: job.plan.sessions.length, slot });
          continue;
        } catch (error) {
          if (!error.batchFallback || signal?.aborted) throw error;
          job.singleSessionFallback = true;
          await onCheckpoint(job);
          onProgress({ completed: index, total: job.plan.sessions.length, slot, splittingBatch: true });
        }
      }
      const oldSlot = job.previous?.schedule.find(s => s.week_number === slot.week_number && s.day_of_week === slot.day_of_week);
      const response = await call({ stage: 'session', plan: job.plan, session_index: index,
        exercise_bindings: exerciseBindings(job),
        draft: oldSlot ? job.previous.workouts[oldSlot.workout_index] : null }, response => {
        if (!response.workout || !response.draft || response.session_index !== index) throw Object.assign(new Error('The AI returned the wrong session. Resume to retry it.'), { retryable: true });
      });
      job.sessions.push({ workout: response.workout, draft: response.draft });
      await onCheckpoint(job);
      onProgress({ completed: job.sessions.length, total: job.plan.sessions.length, slot });
    }
    const schedule = job.plan.sessions.map((slot, workout_index) => ({ week_number: slot.week_number, day_of_week: slot.day_of_week, workout_index }));
    const common = { name: job.plan.name, description: job.plan.description, duration_weeks: job.options.weeks,
      days: [...job.options.days].sort((a,b) => a-b), schedule };
    return { mode: 'program',
      draft: { ...common, workouts: job.sessions.map(s => s.draft) },
      program: { ...common, workouts: job.sessions.map(s => s.workout) } };
  }
  root.RipCityAIProgramGeneration = { createJob, run, retry, exerciseBindings };
})(typeof window === 'undefined' ? globalThis : window);
