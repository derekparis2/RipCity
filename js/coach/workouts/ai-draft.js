// AI responses stay separate from the builder until the coach explicitly imports.
(() => {
  let result = null;
  let busy = false;
  const node = id => document.getElementById(id);
  function message(value, error = false) {
    const element = node('ai-workout-message');
    element.textContent = value;
    element.classList.toggle('error-message', error);
  }
  function lock(value) {
    busy = value;
    for (const id of ['ai-workout-generate', 'ai-workout-use', 'ai-workout-discard', 'ai-workout-group', 'ai-workout-prompt']) node(id).disabled = value;
    node('ai-workout-generate').textContent = value ? 'Drafting…' : result ? 'Revise Draft' : 'Generate Draft';
    node('ai-workout-panel').setAttribute('aria-busy', String(value));
  }
  function render() {
    const preview = node('ai-workout-preview');
    preview.replaceChildren();
    if (!result) { preview.hidden = true; node('ai-workout-use').hidden = true; node('ai-workout-discard').hidden = true; return; }
    const add = (tag, text, parent = preview) => { const element = document.createElement(tag); element.textContent = text; parent.append(element); return element; };
    add('h4', result.workout.title);
    add('p', `${result.workout.focus} · ${result.workout.estimated_minutes} min`);
    add('p', result.workout.description);
    for (const block of result.workout.workout_blocks) {
      add('h5', block.name);
      const list = add('ul', '');
      for (const e of block.workout_exercises) {
        add('li', `${e.name} — ${e.sets} × ${e.reps}${e.rest_time ? ` · Rest ${e.rest_time}` : ''}${e.coach_note ? ` · ${e.coach_note}` : ''}`, list);
      }
    }
    preview.hidden = false;
    node('ai-workout-use').hidden = false;
    node('ai-workout-discard').hidden = false;
  }
  window.initializeAIWorkoutDraft = () => {
    const panel = node('ai-workout-panel');
    if (!panel) return;
    // Schedule/slot edits must not accidentally import a new workout into a live edit.
    panel.hidden = Boolean(editingProgrammingAssignmentId || editingProgramItemId);
    const select = node('ai-workout-group');
    select.replaceChildren(new Option('Choose a group', ''));
    for (const group of availableGroups) select.add(new Option(group.name, group.id));
  };
  document.addEventListener('DOMContentLoaded', () => {
    if (!node('ai-workout-panel')) return;
    node('ai-workout-group').addEventListener('change', () => {
      result = null; render(); lock(false); message('Group changed. Generate a new draft for this group.');
    });
    node('ai-workout-discard').addEventListener('click', () => {
      result = null; render(); lock(false); message('Draft discarded. Your builder is unchanged.');
    });
    node('ai-workout-generate').addEventListener('click', async () => {
      if (busy) return;
      const prompt = node('ai-workout-prompt').value.trim();
      if (!prompt) { message('Describe the workout or the change you want.', true); return; }
      if (!workoutCoachAccess || editingProgrammingAssignmentId || editingProgramItemId) { message('Open a new workout before generating a draft.', true); return; }
      if (!node('ai-workout-group').value) {
        const matches = availableGroups.filter(group => prompt.toLowerCase().includes(group.name.toLowerCase()));
        if (matches.length === 1) node('ai-workout-group').value = matches[0].id;
      }
      if (!node('ai-workout-group').value) { message('Choose the group this workout is for.', true); return; }
      if (result && /^(that'?s good|looks good|use (the )?draft|approved)[.!]?$/i.test(prompt)) {
        message('Ready when you are—choose Use Draft to review it in the builder.'); return;
      }
      lock(true); message('Creating a draft for your review…');
      try {
        const { data, error } = await db.auth.getSession();
        if (error || !data.session) throw new Error('Sign in again to generate a draft.');
        const response = await fetch('/.netlify/functions/ai-workout', { method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${data.session.access_token}` },
          body: JSON.stringify({ facility_id: workoutCoachAccess.membership.facility_id,
            group_id: node('ai-workout-group').value, prompt, draft: result?.draft || null }),
          signal: AbortSignal.timeout(45000) });
        let payload;
        try { payload = await response.json(); } catch { throw new Error(response.status === 429 ? 'Too many requests. Wait a minute and try again.' : 'AI drafts are unavailable. Your builder is unchanged.'); }
        if (!response.ok) throw new Error(payload.error || 'Could not create a draft.');
        result = { ...payload, facility_id: workoutCoachAccess.membership.facility_id };
        render(); node('ai-workout-prompt').value = '';
        message('Review the draft below. Request changes, or choose Use Draft. Nothing is saved yet.');
      } catch (error) { message(error.name === 'TimeoutError' ? 'Generation timed out. Your previous draft and builder are unchanged.' : error.message, true); }
      finally { lock(false); }
    });
    node('ai-workout-use').addEventListener('click', () => {
      if (busy || !result) return;
      if (result.facility_id !== workoutCoachAccess?.membership.facility_id || editingProgrammingAssignmentId || editingProgramItemId) { message('Facility or edit context changed. Generate a new draft.', true); return; }
      if (workoutFormDirty && !window.confirm('Replace the unsaved workout in the builder with this AI draft?')) return;
      loadWorkoutIntoBuilder(result.workout, { aiDraft: true });
      node('workout-target-type').value = 'group';
      updateAssignmentControls();
      for (const input of node('workout-group').querySelectorAll('input[type="checkbox"]')) input.checked = input.value === result.group_id;
      updateWorkoutBuilderOutline();
      result = null; render(); lock(false);
      message('Draft loaded. Review the workout, group, and dates below, then save or assign.');
    });
  });
})();
