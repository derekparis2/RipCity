// AI responses stay separate from the builder until the coach explicitly imports.
(() => {
  let result = null;
  let busy = false;
  let programJob = null;
  let controller = null;
  let checkpointKey = null;
  let checkpointFailed = false;
  let backgroundJobId = null;
  let backgroundStatus = null;
  let backgroundPrompt = "";
  let backgroundUpdate = null;
  const dayNames = ['Monday','Tuesday','Wednesday','Thursday','Friday','Saturday','Sunday'];
  const mode = () => node('ai-workout-panel')?.dataset?.aiMode || 'workout';
  const node = id => document.getElementById(id);
  function checkpoint() {
    if (!checkpointKey) return;
    try {
      if (!programJob && !result && !backgroundJobId) window.sessionStorage.removeItem(checkpointKey);
      else window.sessionStorage.setItem(checkpointKey, JSON.stringify({ version: 1, savedAt: Date.now(),
        programJob, result, backgroundJobId, prompt: node('ai-workout-prompt').value }));
      checkpointFailed = false;
    } catch { checkpointFailed = true; }
  }
  function message(value, error = false) {
    const element = node('ai-workout-message');
    element.textContent = value + (checkpointFailed ? ' Progress could not be saved in this browser. Keep this page open.' : '');
    element.classList.toggle('error-message', error);
  }
  function lock(value) {
    busy = value;
    for (const id of ['ai-workout-generate', 'ai-workout-use', 'ai-workout-discard', 'ai-workout-prompt', 'ai-workout-mode', 'ai-program-weeks']) { const element = node(id); if (element) element.disabled = value; }
    for (const input of node('ai-program-days')?.querySelectorAll('input') || []) input.disabled = value;
    node('ai-workout-generate').textContent = value ? 'Drafting…' : programJob ? 'Resume Program' : backgroundJobId && ['failed','paused','queued'].includes(backgroundStatus) ? 'Resume Generation' : result ? 'Revise Draft' : 'Generate Draft';
    const stop = node('ai-workout-cancel'); if (stop) stop.hidden = !value || (!controller && !backgroundJobId);
    node('ai-workout-panel').setAttribute('aria-busy', String(value));
  }
  function render() {
    const preview = node('ai-workout-preview');
    preview.replaceChildren();
    if (!result) { preview.hidden = true; node('ai-workout-use').hidden = true; node('ai-workout-discard').hidden = !programJob && !backgroundJobId; return; }
    const add = (tag, text, parent = preview) => { const element = document.createElement(tag); element.textContent = text; parent.append(element); return element; };
    function renderWorkout(workout, parent) {
      add('p', `${workout.focus} · ${workout.estimated_minutes} min`, parent);
      add('p', workout.description, parent);
      for (const block of workout.workout_blocks) {
        add('h5', block.name, parent);
        const list = add('ul', '', parent);
        for (const e of block.workout_exercises) add('li', `${e.name}${e.new_exercise ? " [New exercise]" : ""} — ${e.sets} × ${e.reps}${e.rest_time ? ` · Rest ${e.rest_time}` : ''}${e.coach_note ? ` · ${e.coach_note}` : ''}`, list);
      }
    }
    if (result.program) {
      const program = result.program;
      add('h4', program.name);
      add('p', `${program.duration_weeks} weeks · ${program.schedule.length} sessions · ${program.workouts.length} unique workouts`);
      add('p', program.description);
      for (let week = 1; week <= program.duration_weeks; week++) {
        add('h5', `Week ${week}`);
        const list = add('ul', '');
        for (const slot of program.schedule.filter(s => s.week_number === week)) {
          add('li', `${dayNames[slot.day_of_week - 1]} — ${program.workouts[slot.workout_index].title} (Workout ${slot.workout_index + 1})`, list);
        }
      }
      add('h5', 'Review every workout');
      program.workouts.forEach((workout, index) => {
        const details = add('details', '');
        add('summary', `Workout ${index + 1}: ${workout.title}`, details);
        renderWorkout(workout, details);
      });
    } else {
      add('h4', result.workout.title);
      renderWorkout(result.workout, preview);
    }
    node('ai-workout-use').textContent = result.program ? 'Approve & Save Program and Workouts' : 'Use Draft';
    preview.hidden = false;
    node('ai-workout-use').hidden = false;
    node('ai-workout-discard').hidden = false;
  }
  function clearBackground() {
    if (backgroundJobId) window.RipCityAIJobs?.consume(backgroundJobId).catch(() => {});
    backgroundJobId = null; backgroundStatus = null; backgroundPrompt = ''; backgroundUpdate = null;
  }
  async function openBackground(id) {
    try {
      const job = await window.RipCityAIJobs.read(id);
      if (job.facility_id !== workoutCoachAccess.membership.facility_id || job.mode !== mode()) throw new Error('Open this draft in its original facility and draft page.');
      if (job.status === 'consumed') { clearBackground(); checkpoint(); return; }
      backgroundJobId = job.id; backgroundStatus = job.status; backgroundPrompt = job.input.prompt;
      node('ai-workout-panel').open = true;
      if (job.input.options) {
        node('ai-program-weeks').value = String(job.input.options.weeks);
        for (const input of node('ai-program-days').querySelectorAll('input')) input.checked = job.input.options.days.includes(Number(input.value));
      }
      if (job.status === 'ready') { result = job.result; programJob = null; node('ai-workout-prompt').value = ''; }
      else node('ai-workout-prompt').value = job.input.prompt;
      render(); lock(['queued','running'].includes(job.status)); checkpoint();
      const progress = node('ai-program-progress');
      if (progress) { progress.hidden = false; progress.max = job.mode === 'program' ? job.input.options.weeks * job.input.options.days.length : 1; progress.value = job.status === 'ready' ? progress.max : job.completed; }
      message(job.status === 'ready' ? 'Your AI draft is ready. Review every workout before approving. Nothing has been assigned.'
        : job.message || 'Generating in the background. You can use another page.');
      window.RipCityAIJobs.acknowledge(id).catch(() => {});
    } catch (error) { message(error.message || 'Could not open your AI draft.', true); }
  }
  window.RipCityAIJobs?.subscribe(jobs => {
    const job = jobs.find(item => item.id === backgroundJobId);
    if (!job || backgroundUpdate === job.updated_at) return;
    backgroundUpdate = job.updated_at;
    const previousStatus = backgroundStatus; backgroundStatus = job.status;
    if (job.status === 'ready' && previousStatus !== 'ready') { openBackground(job.id); return; }
    if (job.status === 'ready') return;
    const running = ['queued','running'].includes(job.status);
    lock(running); checkpoint();
    const progress = node('ai-program-progress');
    if (progress && job.total) { progress.hidden = false; progress.max = job.total; progress.value = job.completed; }
    message(job.message || (running ? 'Generating in the background. You can use another page.' : 'Resume generation when ready.'), job.status === 'failed');
  });
  window.initializeAIWorkoutDraft = () => {
    const panel = node('ai-workout-panel');
    if (!panel) return;
    // Schedule/slot edits must not accidentally import a new workout into a live edit.
    panel.hidden = Boolean(editingProgrammingAssignmentId || editingProgramItemId);
    if (panel.hidden) return;
    const access = typeof workoutCoachAccess === 'undefined' ? null : workoutCoachAccess;
    if (!access?.profile?.id || !access.membership?.facility_id) return;
    // Session storage survives page navigation/reload in this tab. Never store
    // access tokens, and never restore another account/facility's draft.
    const key = `onebetter:ai-draft:v1:${access.profile.id}:${access.membership.facility_id}:${mode()}`;
    if (checkpointKey === key) return;
    controller?.abort(); programJob = null; result = null;
    backgroundJobId = null; backgroundStatus = null; backgroundPrompt = ''; backgroundUpdate = null;
    checkpointKey = key; checkpointFailed = false;
    if (window.RipCityAIJobs) {
      const requestedJob = new URLSearchParams(window.location?.search || '').get('ai_job');
      if (requestedJob) { openBackground(requestedJob); return; }
    }
    try {
      const saved = JSON.parse(window.sessionStorage.getItem(key) || 'null');
      if (!saved) return;
      if (saved.version !== 1 || !Number.isFinite(saved.savedAt) || Date.now() - saved.savedAt > 86400000) {
        window.sessionStorage.removeItem(key); return;
      }
      if (saved.programJob && saved.programJob.facilityId !== access.membership.facility_id ||
          saved.result && saved.result.facility_id !== access.membership.facility_id) {
        window.sessionStorage.removeItem(key); return;
      }
      programJob = saved.programJob || null; result = saved.result || null;
      const requestedJob = saved.backgroundJobId;
      if (requestedJob && window.RipCityAIJobs) { openBackground(requestedJob); return; }
      const options = programJob?.options || (result?.program ? {
        weeks: result.program.duration_weeks, days: result.program.days,
      } : null);
      if (options) {
        node('ai-program-weeks').value = String(options.weeks);
        for (const input of node('ai-program-days').querySelectorAll('input')) input.checked = options.days.includes(Number(input.value));
      }
      node('ai-workout-prompt').value = saved.prompt || programJob?.prompt || '';
      render(); lock(false);
      if (programJob) {
        const progress = node('ai-program-progress');
        progress.hidden = false; progress.max = programJob.options.weeks * programJob.options.days.length;
        progress.value = programJob.sessions.length;
        message(`Restored ${programJob.sessions.length}/${progress.max} workouts. Choose Resume Program to continue. Nothing has been assigned.`);
      } else if (result) message('Restored your draft preview. Review it before using or saving. Nothing has been assigned.');
    } catch {
      programJob = null; result = null;
      try { window.sessionStorage.removeItem(key); } catch { checkpointFailed = true; }
      render(); lock(false);
    }
  };
  document.addEventListener('DOMContentLoaded', () => {
    if (!node('ai-workout-panel')) return;
    for (const id of ['ai-program-weeks','ai-program-days']) node(id)?.addEventListener('change', () => {
      programJob = null; result = null; const progress = node('ai-program-progress'); if (progress) progress.hidden = true; render(); lock(false);
      clearBackground(); checkpoint(); message('Draft settings changed. Generate a new preview.');
    });
    node('ai-workout-discard').addEventListener('click', () => {
      programJob = null; result = null; const progress = node('ai-program-progress'); if (progress) progress.hidden = true; render(); lock(false); clearBackground(); checkpoint(); message('Draft discarded. Your builder is unchanged.');
    });
    node('ai-workout-cancel')?.addEventListener('click', async () => {
      if (backgroundJobId && ['queued','running'].includes(backgroundStatus)) {
        try { await window.RipCityAIJobs.pause(backgroundJobId); backgroundStatus = 'paused'; render(); lock(false); checkpoint(); message('Generation paused. Resume when ready.'); }
        catch (error) { message(error.message, true); }
      } else controller?.abort();
    });
    node('ai-workout-generate').addEventListener('click', async () => {
      if (busy) return;
      const prompt = node('ai-workout-prompt').value.trim() || programJob?.prompt || '';
      if (!prompt) { message('Describe the workout or the change you want.', true); return; }
      if (!workoutCoachAccess || editingProgrammingAssignmentId || editingProgramItemId) { message('Open a new workout before generating a draft.', true); return; }
      if (result && /^(that'?s good|looks good|use (the )?draft|approved)[.!]?$/i.test(prompt)) {
        message(result.program ? 'Ready when you are—choose Approve & Save after reviewing the full preview.' : 'Ready when you are—choose Use Draft to review it in the builder.'); return;
      }
      const options = mode() === 'program' ? { weeks: Number(node('ai-program-weeks').value), days: Array.from(node('ai-program-days').querySelectorAll('input:checked')).map(input => Number(input.value)) } : undefined;
      if (mode() === 'program' && (!Number.isInteger(options.weeks) || options.weeks < 1 || options.weeks > 8 || !options.days.length || options.weeks * options.days.length > 32)) {
        message('Choose 1–8 weeks and training days, up to 32 total sessions.', true); return;
      }
      const progressBar = node('ai-program-progress');
      if (progressBar) {
        progressBar.hidden = false;
        progressBar.max = options ? options.weeks * options.days.length : 1;
        if (!programJob && (!backgroundJobId || backgroundStatus === 'ready' || prompt !== backgroundPrompt)) progressBar.value = 0;
      }
      controller = new AbortController();
      lock(true); message('Creating a draft for your review…');
      try {
        const { data, error } = await db.auth.getSession();
        if (error || !data.session) throw new Error('Sign in again to generate a draft.');
        if (!programJob && window.RipCityAIJobs && await window.RipCityAIJobs.available()) {
          if (backgroundJobId && ['failed','paused','queued'].includes(backgroundStatus) && prompt === backgroundPrompt) {
            await window.RipCityAIJobs.resume(backgroundJobId);
          } else {
            const priorId = backgroundJobId;
            try {
              backgroundJobId = await window.RipCityAIJobs.start({ mode: mode(), prompt, options, draft: result?.draft || null }, workoutCoachAccess.membership.facility_id);
            } catch (error) { if (error.jobId) { backgroundJobId = error.jobId; backgroundStatus = 'paused'; backgroundPrompt = prompt; } throw error; }
            if (priorId) window.RipCityAIJobs.acknowledge(priorId).catch(() => {});
          }
          backgroundStatus = 'queued'; backgroundPrompt = prompt; render(); checkpoint();
          message('Generating in the background. You can use another page; AI Drafts will notify you when it finishes or needs attention.');
          return;
        }
        const request = async (body, signal) => {
          const response = await fetch('/.netlify/functions/ai-workout', { method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${data.session.access_token}` },
            body: JSON.stringify(body), signal: AbortSignal.any([signal, AbortSignal.timeout(70000)]) });
          let payload;
          try { payload = await response.json(); } catch { throw Object.assign(new Error(response.status === 429 ? 'Rate limit reached. Wait a minute, then resume; completed sessions are kept.' : 'AI drafts are unavailable. Completed sessions and your previous draft are kept.'), { retryable: [500,502,503,504].includes(response.status) }); }
          if (!response.ok) throw Object.assign(new Error(payload.error || 'Could not create a draft. Completed sessions are kept; resume to retry.'), { retryable: payload.retryable === true });
          return payload;
        };
        let payload;
        if (mode() === 'program') {
          if (programJob && programJob.prompt !== prompt && programJob.sessions.length && !window.confirm('Changing the instructions will restart generation. Discard the partially generated program?')) return;
          if (!programJob || programJob.prompt !== prompt) programJob = window.RipCityAIProgramGeneration.createJob({ prompt, options,
            facilityId: workoutCoachAccess.membership.facility_id, previous: result?.draft || null });
          checkpoint();
          payload = await window.RipCityAIProgramGeneration.run(programJob, { request, signal: controller.signal,
            onProgress: ({ completed, total, slot, planning, waiting, retrying, delayMs, attempt, maxRetries, error }) => {
              checkpoint();
              const progress = node('ai-program-progress'); if (progress) { progress.hidden = false; progress.max = total; progress.value = completed; }
              message(retrying ? `${completed}/${total} workouts ready.${slot ? ` Week ${slot.week_number}, ${dayNames[slot.day_of_week - 1]}.` : " Planning."} ${error?.message || "Temporary interruption."} Retrying in ${delayMs / 1000}s (${attempt}/${maxRetries})…` : planning ? `Planning ${total} separate workouts…` : `${completed}/${total} workouts ready.${slot ? ` Week ${slot.week_number}, ${dayNames[slot.day_of_week - 1]}.` : ''}${waiting ? ' Pacing requests for the free tier…' : ' Generating the next session…'}`);
            } });
          programJob = null;
        } else payload = await window.RipCityAIProgramGeneration.retry(() => request({ facility_id: workoutCoachAccess.membership.facility_id,
          mode: 'workout', prompt, draft: result?.draft || null }, controller.signal), { signal: controller.signal,
          onRetry: ({ delayMs, attempt, maxRetries, error }) => message(`${error?.message || "Temporary interruption."} Retrying in ${delayMs / 1000}s (${attempt}/${maxRetries})…`) });
        if (mode() === 'program' ? !payload.program : !payload.workout) throw new Error('The response did not match this draft type. Try again.');
        result = { ...payload, import_id: window.crypto?.randomUUID?.() || createClientId(), facility_id: workoutCoachAccess.membership.facility_id };
        render(); node('ai-workout-prompt').value = '';
        if (progressBar) progressBar.value = progressBar.max;
        checkpoint();
        message(result.program ? 'Review the entire schedule and each workout. Request changes or explicitly approve saving. Nothing is saved or assigned yet.' : 'Review the draft below. Request changes, or choose Use Draft. Nothing is saved yet.');
      } catch (error) { message(error.name === 'AbortError' ? 'Generation stopped. Completed sessions are kept in this tab; choose Resume Program to continue.' : error.name === 'TimeoutError' ? 'Generation timed out. Completed sessions are kept; resume to retry.' : error.message, true); }
      finally { checkpoint(); controller = null; if (programJob) node('ai-workout-discard').hidden = false; lock(Boolean(backgroundJobId && ['queued','running'].includes(backgroundStatus))); }
    });
    node('ai-workout-use').addEventListener('click', async () => {
      if (busy || !result) return;
      if (result.facility_id !== workoutCoachAccess?.membership.facility_id || editingProgrammingAssignmentId || editingProgramItemId) { message('Facility or edit context changed. Generate a new draft.', true); return; }
      if (result.program) {
        if (!window.confirm(`Save “${result.program.name}” with ${result.program.workouts.length} workouts and ${result.program.schedule.length} scheduled sessions? New exercises marked in the preview will also be added to the library. Nothing will be assigned.`)) return;
        lock(true); message('Saving the program and all workouts…');
        try {
          const { data: programId, error } = await db.rpc('save_ai_program_draft', {
            p_facility_id: result.facility_id, p_group_id: null, p_import_id: result.import_id, p_draft: result.draft,
          });
          if (error) throw error;
          if (!programId) throw new Error('Could not confirm the saved program. Retry with this same draft.');
          result = null; clearBackground(); checkpoint(); render();
          message('Program and workouts saved. Review and launch the program below.');
          if (typeof loadWorkoutPrograms === 'function') {
            try { await Promise.all([loadWorkoutPrograms(), loadRecentWorkouts()]); }
            catch { message('Program saved. Reload the Programs tab to see it.'); }
          }
          const link = document.createElement('a'); link.href = 'coach-programming.html?view=programs';
          link.textContent = 'Open Programs'; link.className = 'outline-link'; node('ai-workout-message').append(link);
        } catch (error) {
          message(['PGRST202','42883'].includes(error.code) ? 'The AI program migration needs to be applied before saving. Your preview is still here.' : error.message || 'Save could not be confirmed. Retry this draft; it will not create duplicates.', true);
        } finally { lock(false); }
        return;
      }
      if (workoutFormDirty && !window.confirm('Replace the unsaved workout in the builder with this AI draft?')) return;
      loadWorkoutIntoBuilder(result.workout, { aiDraft: true });
      node('workout-target-type').value = 'group';
      const member = node('workout-member'); if (member) member.value = '';
      updateAssignmentControls();
      for (const input of node('workout-group').querySelectorAll('input[type="checkbox"]')) input.checked = false;
      updateWorkoutBuilderOutline();
      result = null; clearBackground(); checkpoint(); render(); lock(false);
      message('Draft loaded. Review the workout, group, and dates below, then save or assign.');
    });
  });
})();
