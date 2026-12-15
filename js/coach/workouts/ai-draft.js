// AI responses stay separate from the builder until the coach explicitly imports.
(() => {
  let result = null;
  let busy = false;
  let exerciseSearchCommits = [];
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
    for (const input of node('ai-workout-preview').querySelectorAll('input, textarea, select')) input.disabled = value;
    const stop = node('ai-workout-cancel'); if (stop) stop.hidden = !value || (!controller && !backgroundJobId);
    node('ai-workout-panel').setAttribute('aria-busy', String(value));
  }
  function render() {
    const preview = node('ai-workout-preview');
    preview.replaceChildren();
    exerciseSearchCommits = [];
    if (!result) { preview.hidden = true; node('ai-workout-use').hidden = true; node('ai-workout-discard').hidden = !programJob && !backgroundJobId; return; }
    const refreshers = [];
    const add = (tag, text, parent = preview) => { const element = document.createElement(tag); element.textContent = text; parent.append(element); return element; };
    function exerciseSearch(parent, labelText, library, initial = '', onChange = null) {
      const wrapper = add('div', '', parent); wrapper.className = 'ai-draft-exercise-search';
      const label = add('label', '', wrapper); label.className = 'ai-draft-field'; add('span', labelText, label);
      const input = add('input', '', label); input.type = 'text'; input.value = initial; input.maxLength = 120;
      input.placeholder = 'Type an exercise name'; input.autocomplete = 'off';
      const suggestions = add('div', '', wrapper); suggestions.className = 'exercise-template-suggestions ai-draft-search-results'; suggestions.hidden = true;
      const normalize = value => value.trim().toLowerCase().replace(/\s+/g, ' ');
      const selected = () => {
        const name = input.value.trim();
        if (!name || name.length > 120) return null;
        return library.find(template => normalize(template.name) === normalize(name)) || { id: null, name, input_type: 'weight_reps' };
      };
      let committed = initial;
      function commit() {
        if (busy || !onChange || input.value === committed) return;
        const template = selected();
        input.setCustomValidity(template ? '' : 'Enter an exercise name (up to 120 characters).');
        if (!template) return;
        committed = input.value = template.name; onChange(template);
      }
      exerciseSearchCommits.push(commit);
      function search() {
        suggestions.replaceChildren();
        const query = normalize(input.value);
        const matches = query ? library.filter(template => normalize(template.name).includes(query))
          .sort((a,b) => Number(normalize(b.name).startsWith(query)) - Number(normalize(a.name).startsWith(query)) || a.name.localeCompare(b.name)).slice(0,8) : [];
        for (const template of matches) {
          const choice = add('button', template.name, suggestions); choice.type = 'button'; choice.className = 'exercise-template-suggestion';
          choice.addEventListener('click', () => { if (busy) return; input.value = template.name; input.setCustomValidity(''); suggestions.hidden = true; commit(); });
          choice.addEventListener('keydown', event => { if (event.key === 'Escape') { suggestions.hidden = true; input.focus(); } });
        }
        suggestions.hidden = matches.length === 0;
      }
      input.addEventListener('input', () => { input.setCustomValidity(input.value.trim() && input.value.trim().length <= 120 ? '' : onChange ? 'Enter an exercise name.' : ''); search(); });
      input.addEventListener('focus', search);
      input.addEventListener('change', commit);
      input.addEventListener('keydown', event => {
        if (event.key === 'Escape') suggestions.hidden = true;
        if (event.key === 'ArrowDown' && !suggestions.hidden) { event.preventDefault(); suggestions.querySelectorAll('button')[0]?.focus(); }
        if (event.key === 'Enter') { event.preventDefault(); commit(); suggestions.hidden = true; }
      });
      return { input, selected, clear() { input.value = ''; input.setCustomValidity(''); suggestions.hidden = true; } };
    }
    // Edit the normalized preview and approval payload together. Library sources
    // remain unchanged; changing a prescription never creates a new exercise.
    function field(parent, label, current, raw, key, { max = 120, required = false, numeric = false, min = 1, upper = 10, multiline = false, onChange = null } = {}) {
      if (!raw) { add('p', `${label}: ${current[key] ?? ''}`, parent); return; }
      const wrapper = add('label', '', parent); wrapper.className = 'ai-draft-field';
      add('span', label, wrapper);
      const input = add(multiline ? 'textarea' : 'input', '', wrapper);
      input.value = current[key] ?? ''; input.required = required;
      if (numeric) { input.type = 'number'; input.min = min; input.max = upper; input.step = 1; }
      else { input.maxLength = max; if (!multiline) input.type = 'text'; }
      input.addEventListener('input', () => {
        if (busy) return;
        const value = numeric ? Number(input.value) : input.value.trim();
        const invalid = numeric ? !Number.isInteger(value) || value < min || value > upper : value.length > max || required && !value;
        input.setCustomValidity(invalid ? `Enter ${numeric ? `a whole number from ${min} to ${upper}` : required ? 'a value within the character limit' : 'text within the character limit'}.` : '');
        if (invalid) return;
        current[key] = value; raw[key] = value;
        result.locally_edited = true;
        onChange?.(value); refreshers.forEach(refresh => refresh()); checkpoint();
        message('Draft updated. Nothing has been saved or assigned.');
      });
      return input;
    }
    function renderWorkout(workout, parent, index = null, summary = null) {
      const raw = index === null ? result.draft : result.draft?.workouts?.[index];
      workout.workout_blocks.forEach((block, b) => block.workout_exercises.forEach((exercise, e) => {
        const source = raw?.blocks?.[b]?.exercises?.[e];
        const suffix = /(?:(?:^|\s+)(?:per|each)\s+side|\s*\/\s*side)\s*$/i;
        if (suffix.test(exercise.reps || '')) {
          exercise.reps = exercise.reps.replace(suffix, '').trim(); exercise.is_unilateral = true;
          if (source) { source.reps = exercise.reps; source.is_unilateral = true; result.locally_edited = true; }
        }
      }));
      const editor = add('div', '', parent); editor.className = 'ai-draft-inline';
      const info = add('details', '', editor); info.className = 'ai-draft-metadata';
      const infoSummary = add('summary', '', info);
      refreshers.push(() => { infoSummary.textContent = `${workout.focus} · ${workout.estimated_minutes} min — Edit workout details`; });
      const description = add('p', workout.description, editor); description.className = 'ai-draft-description';
      refreshers.push(() => { description.textContent = workout.description; });
      field(info, 'Workout title', workout, raw, 'title', { required: true, onChange: value => {
        if (summary) summary.textContent = `Workout ${index + 1}: ${value}`;
        for (const slot of preview.querySelectorAll(`[data-draft-workout="${index}"]`)) {
          slot.textContent = `${dayNames[Number(slot.dataset.day) - 1]} — ${value} (Workout ${index + 1})`;
        }
      } });
      const meta = add('div', '', info); meta.className = 'ai-draft-prescription';
      field(meta, 'Focus', workout, raw, 'focus', { required: true });
      field(meta, 'Minutes', workout, raw, 'estimated_minutes', { numeric: true, required: true, min: 5, upper: 180 });
      field(info, 'Description', workout, raw, 'description', { multiline: true, max: 2000 });
      const exerciseCount = () => workout.workout_blocks.reduce((total, block) => total + block.workout_exercises.length, 0);
      function refreshWorkout(blockIndex, exerciseIndex = null) {
        result.locally_edited = true; checkpoint(); render();
        for (const detail of preview.querySelectorAll('details')) {
          if (detail.dataset.previewWorkout === String(index) || exerciseIndex !== null && detail.dataset.workoutIndex === String(index) && detail.dataset.blockIndex === String(blockIndex) && detail.dataset.exerciseIndex === String(exerciseIndex)) detail.open = true;
        }
        lock(false);
      }
      function addControl(parent, blockIndex = null) {
        if (!raw) return;
        const block = blockIndex === null ? null : workout.workout_blocks[blockIndex];
        const container = add('details', '', parent); container.className = block ? 'ai-draft-add' : 'ai-draft-add ai-draft-add-block';
        add('summary', block ? '+ Exercise' : '+ Block', container);
        const form = add('div', '', container); form.className = 'ai-draft-add-controls';
        let name;
        if (!block) {
          const label = add('label', '', form); label.className = 'ai-draft-field'; add('span', 'Block name', label);
          name = add('input', '', label); name.type = 'text'; name.maxLength = 80; name.value = `Block ${workout.workout_blocks.length + 1}`;
        }
        const library = typeof exerciseTemplates === 'undefined' ? [] : exerciseTemplates;
        const picker = exerciseSearch(form, block ? 'Exercise to add' : 'First exercise', library);
        const actions = add('div', '', form); actions.className = 'ai-draft-add-actions';
        const button = add('button', block ? 'Add exercise' : 'Add block', actions); button.type = 'button'; button.className = 'outline-btn small-inline-btn';
        const cancel = add('button', 'Cancel', actions); cancel.type = 'button'; cancel.className = 'outline-btn small-inline-btn';
        cancel.addEventListener('click', () => { container.open = false; picker.clear(); });
        button.addEventListener('click', () => {
          if (busy || !validPreview()) return;
          if (exerciseCount() >= 30 || block && block.workout_exercises.length >= 10 || !block && workout.workout_blocks.length >= 8) {
            message('A draft supports up to 8 blocks, 10 exercises per block, and 30 exercises per workout.', true); return;
          }
          const template = picker.selected();
          if (!template) { message('Enter an exercise name first.', true); return; }
          const blockName = name?.value.trim();
          if (!block && (!blockName || blockName.length > 80)) { message('Enter a block name (up to 80 characters).', true); return; }
          let targetBlock = block; let rawBlock = block ? raw.blocks[blockIndex] : null;
          if (!targetBlock) {
            targetBlock = { name: blockName, block_order: workout.workout_blocks.length, workout_exercises: [], draft_added: true };
            rawBlock = { name: blockName, exercises: [] };
            workout.workout_blocks.push(targetBlock); raw.blocks.push(rawBlock);
          }
          const exercise = { name: template.name, requested_name: template.name, exercise_template_id: template.id,
            input_type: template.input_type, description: template.description || '', video_url: template.video_url || '',
            is_unilateral: Boolean(template.is_unilateral), new_exercise: template.id ? null : { name: template.name, input_type: template.input_type, description: '', equipment: '', category: '' }, sets: 1, reps: '', tempo: '', rest_time: '', coach_note: '',
            exercise_order: targetBlock.workout_exercises.length, draft_added: true };
          targetBlock.workout_exercises.push(exercise);
          rawBlock.exercises.push({ ...(exercise.new_exercise ? { new_exercise: { ...exercise.new_exercise } } : { template_id: template.id }), requested_name: template.name, is_unilateral: exercise.is_unilateral,
            sets: 1, reps: '', tempo: '', rest_time: '', coach_note: '' });
          refreshWorkout(workout.workout_blocks.indexOf(targetBlock), targetBlock.workout_exercises.length - 1);
          message('Added to the draft. Set the target and review its prescription before approval.');
        });
      }
      workout.workout_blocks.forEach((block, blockIndex) => {
        const blockDetails = add('details', '', editor); blockDetails.className = 'ai-draft-block-heading';
        const blockSummary = add('summary', block.name, blockDetails);
        field(blockDetails, 'Block name', block, raw?.blocks?.[blockIndex], 'name', { required: true, max: 80, onChange: value => { blockSummary.textContent = value; } });
        block.checklist_rounds ??= 1;
        const flowLabel = add('label', '', blockDetails); flowLabel.className = 'ai-draft-field';
        add('span', 'Member flow', flowLabel);
        const flow = add('select', '', flowLabel);
        for (const [value, label] of [['tracked','Track exercises'],['checklist','Checklist — complete together']]) { const option = add('option', label, flow); option.value = value; }
        flow.value = block.completion_mode || 'tracked';
        const rounds = field(blockDetails, 'Checklist rounds', block, raw?.blocks?.[blockIndex], 'checklist_rounds', { numeric: true, min: 1, upper: 20 });
        const modeRefreshers = [];
        const syncRounds = () => { if (rounds) rounds.closest('label').hidden = flow.value !== 'checklist'; modeRefreshers.forEach(refresh => refresh()); };
        syncRounds();
        flow.addEventListener('change', () => { block.completion_mode = flow.value; raw.blocks[blockIndex].completion_mode = flow.value; syncRounds(); refreshers.forEach(refresh => refresh()); result.locally_edited = true; checkpoint(); });
        for (const [exerciseIndex, exercise] of block.workout_exercises.entries()) {
          const row = add('details', '', editor); row.className = 'ai-draft-exercise';
          row.dataset.exerciseIndex = String(exerciseIndex); row.dataset.blockIndex = String(blockIndex); row.dataset.workoutIndex = String(index);
          const rowSummary = add('summary', '', row);
          const heading = add('span', '', rowSummary); heading.className = 'ai-draft-exercise-heading';
          const note = add('span', '', rowSummary); note.className = 'ai-draft-exercise-note';
          refreshers.push(() => {
            heading.textContent = `${exercise.name}${exercise.new_exercise ? ' [New exercise]' : ''} — ${block.completion_mode === 'checklist' ? '' : `${exercise.sets} × `}${exercise.reps}${exercise.is_unilateral ? ' each side' : ''}${exercise.tempo ? ` · Tempo ${exercise.tempo}` : ''}${exercise.rest_time ? ` · Rest ${exercise.rest_time}` : ''}`;
            note.textContent = exercise.coach_note || ''; note.hidden = !exercise.coach_note;
          });
          const controls = add('div', '', row); controls.className = 'ai-draft-exercise-controls';
          const source = raw?.blocks?.[blockIndex]?.exercises?.[exerciseIndex];
          const library = typeof exerciseTemplates === 'undefined' ? [] : exerciseTemplates;
          let targetInput, noteInput, sideToggle, typePicker, typeLabel;
          if (source) {
            exerciseSearch(controls, 'Exercise', library, exercise.name, template => {
              const type = template.id ? template.input_type : exercise.input_type || 'weight_reps';
              const inputChanged = type !== exercise.input_type;
              const proposed = template.id ? null : { name: template.name, input_type: type, description: '', equipment: '', category: '' };
              Object.assign(exercise, { exercise_template_id: template.id, requested_name: template.name,
                name: template.name, input_type: type, new_exercise: proposed,
                description: template.description || '', video_url: template.video_url || '', coach_note: '',
                is_unilateral: template.id ? Boolean(template.is_unilateral) : Boolean(exercise.is_unilateral) });
              if (proposed) { delete source.template_id; source.new_exercise = { ...proposed }; }
              else { source.template_id = template.id; delete source.new_exercise; }
              source.requested_name = template.name; source.coach_note = ''; source.is_unilateral = exercise.is_unilateral;
              if (inputChanged) { exercise.reps = ''; source.reps = ''; if (targetInput) targetInput.value = ''; }
              if (noteInput) noteInput.value = '';
              if (sideToggle) sideToggle.checked = exercise.is_unilateral;
              if (typeLabel) typeLabel.hidden = !proposed || block.completion_mode === 'checklist';
              if (typePicker) typePicker.value = type;
              result.locally_edited = true; refreshers.forEach(refresh => refresh()); checkpoint();
              message(proposed ? 'New exercise kept in the draft. Review its tracking type and target; it will be created only on approval.' : 'Library exercise selected. Review its target and notes.');
            });
            typeLabel = add('label', '', controls); typeLabel.className = 'ai-draft-field'; typeLabel.hidden = !exercise.new_exercise;
            add('span', 'Tracking', typeLabel); typePicker = add('select', '', typeLabel);
            for (const [value, text] of [['weight_reps','Weight + Reps'],['band_color','Band + Reps'],['time','Time'],['distance','Distance'],['completion','Completion'],['custom','Custom']]) {
              const option = add('option', text, typePicker); option.value = value; option.selected = value === exercise.input_type;
            }
            typePicker.value = exercise.input_type;
            typePicker.addEventListener('change', () => {
              if (busy || !exercise.new_exercise) return;
              exercise.input_type = typePicker.value; exercise.new_exercise.input_type = typePicker.value; source.new_exercise.input_type = typePicker.value;
              exercise.reps = ''; source.reps = ''; if (targetInput) targetInput.value = '';
              result.locally_edited = true; refreshers.forEach(refresh => refresh()); checkpoint(); message('Tracking type changed. Enter the target for this exercise.');
            });
          } else add('h5', exercise.name, controls);
          const prescription = add('div', '', controls); prescription.className = 'ai-draft-prescription';
          const rawExercise = raw?.blocks?.[blockIndex]?.exercises?.[exerciseIndex];
          const setsInput = field(prescription, 'Sets', exercise, rawExercise, 'sets', { numeric: true, required: true });
          targetInput = field(prescription, 'Reps / duration / distance', exercise, rawExercise, 'reps', { required: true });
          field(prescription, 'Tempo', exercise, rawExercise, 'tempo', { max: 80 });
          field(prescription, 'Rest', exercise, rawExercise, 'rest_time', { max: 80 });
          if (rawExercise) {
            const label = add('label', '', prescription); label.className = 'ai-draft-side-toggle';
            const toggle = add('input', '', label); sideToggle = toggle; toggle.type = 'checkbox'; toggle.checked = Boolean(exercise.is_unilateral);
            add('span', 'Each Side', label);
            toggle.addEventListener('change', () => {
              if (busy) return;
              exercise.is_unilateral = toggle.checked; rawExercise.is_unilateral = toggle.checked;
              result.locally_edited = true; refreshers.forEach(refresh => refresh()); checkpoint(); message('Each-side setting updated in this draft.');
            });
          }
          let wasChecklist = false;
          let trackedSets = exercise.sets;
          const syncExerciseMode = () => {
            const checklist = block.completion_mode === 'checklist';
            if (checklist && !wasChecklist) { trackedSets = exercise.sets; exercise.sets = 1; }
            if (!checklist && wasChecklist) exercise.sets = trackedSets;
            if (rawExercise) rawExercise.sets = exercise.sets;
            if (setsInput) { setsInput.value = exercise.sets; if (checklist) setsInput.setCustomValidity(''); setsInput.disabled = checklist; setsInput.closest('label').hidden = checklist; }
            if (typeLabel) typeLabel.hidden = checklist || !exercise.new_exercise;
            wasChecklist = checklist;
          };
          modeRefreshers.push(syncExerciseMode); syncExerciseMode();
          noteInput = field(controls, 'Coach notes', exercise, rawExercise, 'coach_note', { multiline: true, max: 500 });
          const done = add('button', 'Done', controls); done.type = 'button'; done.className = 'outline-btn small-inline-btn';
          done.addEventListener('click', () => { exerciseSearchCommits.forEach(commit => commit()); if (validPreview()) row.open = false; });
          if (exercise.draft_added) {
            const remove = add('button', 'Remove added exercise', controls); remove.type = 'button'; remove.className = 'outline-btn small-inline-btn';
            remove.addEventListener('click', () => {
              if (busy) return;
              if (block.workout_exercises.length === 1 && !block.draft_added) { message('Each block needs at least one exercise.', true); return; }
              block.workout_exercises.splice(exerciseIndex, 1); raw.blocks[blockIndex].exercises.splice(exerciseIndex, 1);
              block.workout_exercises.forEach((entry, order) => { entry.exercise_order = order; });
              if (!block.workout_exercises.length) { workout.workout_blocks.splice(blockIndex, 1); raw.blocks.splice(blockIndex, 1); }
              workout.workout_blocks.forEach((entry, order) => { entry.block_order = order; });
              refreshWorkout(blockIndex); message('Addition removed from the draft.');
            });
          }
        }
        addControl(editor, blockIndex);
      });
      addControl(editor);
    }
    if (result.program) {
      const program = result.program;
      const programHeading = add('h4', program.name);
      add('p', 'Click an exercise to edit its prescription. Changes stay in the draft until approval.');
      const programInfo = add('details', '', preview); programInfo.className = 'ai-draft-metadata';
      add('summary', 'Edit program name and description', programInfo);
      field(programInfo, 'Program name', program, result.draft, 'name', { required: true, onChange: value => { programHeading.textContent = value; } });
      add('p', `${program.duration_weeks} weeks · ${program.schedule.length} sessions · ${program.workouts.length} unique workouts`);
      field(programInfo, 'Program description', program, result.draft, 'description', { multiline: true, max: 2000 });
      const programDescription = add('p', program.description);
      refreshers.push(() => { programDescription.textContent = program.description; });
      for (let week = 1; week <= program.duration_weeks; week++) {
        add('h5', `Week ${week}`);
        const list = add('ul', '');
        for (const slot of program.schedule.filter(s => s.week_number === week)) {
          const item = add('li', `${dayNames[slot.day_of_week - 1]} — ${program.workouts[slot.workout_index].title} (Workout ${slot.workout_index + 1})`, list);
          item.dataset.draftWorkout = String(slot.workout_index); item.dataset.day = String(slot.day_of_week);
        }
      }
      add('h5', 'Review every workout');
      program.workouts.forEach((workout, index) => {
        const details = add('details', ''); details.dataset.previewWorkout = String(index);
        const summary = add('summary', `Workout ${index + 1}: ${workout.title}`, details);
        renderWorkout(workout, details, index, summary);
      });
    } else {
      add('h4', 'Workout draft');
      add('p', 'Click an exercise to edit its prescription before using the draft.');
      renderWorkout(result.workout, preview);
    }
    refreshers.forEach(refresh => refresh());
    node('ai-workout-use').textContent = result.program ? 'Approve & Save Program and Workouts' : 'Use Draft';
    preview.hidden = false;
    node('ai-workout-use').hidden = false;
    node('ai-workout-discard').hidden = false;
  }
  function validPreview() {
    exerciseSearchCommits.forEach(commit => commit());
    const invalid = Array.from(node('ai-workout-preview').querySelectorAll('input, textarea, select')).find(input => !input.checkValidity());
    if (!invalid) return true;
    let details = invalid.closest('details');
    while (details) { details.open = true; details = details.parentElement?.closest('details'); }
    invalid.reportValidity(); message('Correct the draft field before continuing.', true); return false;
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
      const keepLocalEdits = backgroundJobId === job.id && result?.locally_edited && job.status === 'ready';
      backgroundJobId = job.id; backgroundStatus = job.status; backgroundPrompt = job.input.prompt;
      node('ai-workout-panel').open = true;
      if (job.input.options) {
        node('ai-program-weeks').value = String(job.input.options.weeks);
        for (const input of node('ai-program-days').querySelectorAll('input')) input.checked = job.input.options.days.includes(Number(input.value));
      }
      if (job.status === 'ready') { if (!keepLocalEdits) result = job.result; programJob = null; node('ai-workout-prompt').value = ''; }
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
      if (requestedJob) {
        try {
          const local = JSON.parse(window.sessionStorage.getItem(key) || 'null');
          if (local?.version === 1 && Date.now() - local.savedAt <= 86400000 && local.backgroundJobId === requestedJob && local.result?.locally_edited && local.result.facility_id === access.membership.facility_id) { result = local.result; backgroundJobId = requestedJob; }
        } catch {}
        openBackground(requestedJob); return;
      }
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
      if (requestedJob && window.RipCityAIJobs) { backgroundJobId = requestedJob; openBackground(requestedJob); return; }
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
      if (!validPreview()) return;
      const prompt = node('ai-workout-prompt').value.trim() || programJob?.prompt || '';
      if (!prompt) { message('Describe the workout or the change you want.', true); return; }
      if (!workoutCoachAccess || editingProgrammingAssignmentId || editingProgramItemId) { message('Open a new workout before generating a draft.', true); return; }
      if (result && /^(that'?s good|looks good|use (the )?draft|approved)[.!]?$/i.test(prompt)) {
        message(result.program ? 'Ready when you are—choose Approve & Save after reviewing the full preview.' : 'Ready when you are—choose Use Draft to review it in the builder.'); return;
      }
      const options = mode() === 'program' ? { weeks: Number(node('ai-program-weeks').value), days: Array.from(node('ai-program-days').querySelectorAll('input:checked')).map(input => Number(input.value)) } : undefined;
      if (mode() === 'program' && (!Number.isInteger(options.weeks) || options.weeks < 1 || options.weeks > 12 || !options.days.length || options.weeks * options.days.length > 84)) {
        message('Choose 1–12 weeks and training days, up to 84 total sessions.', true); return;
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
      if (!validPreview()) return;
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
            try {
              const facilityId = workoutCoachAccess.membership.facility_id;
              const libraryRefresh = typeof loadExerciseTemplates === 'function'
                ? loadExerciseTemplates(facilityId).then(rows => { if (workoutCoachAccess.membership.facility_id === facilityId) exerciseTemplates = rows; })
                : Promise.resolve();
              await Promise.all([loadWorkoutPrograms(), loadRecentWorkouts(), libraryRefresh]);
            } catch { message('Program saved. Reload this page to refresh programs and the exercise library.'); }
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
