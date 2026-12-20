// Read-only exercise results, scoped to the signed-in member and current facility.
function normalizeExerciseHistoryName(name) {
  return String(name || '').trim().replace(/\s+/g, ' ').toLocaleLowerCase();
}

function matchesExerciseHistory(log, exercise, scope) {
  const previous = log.exercise;
  if (!previous || log.member_profile_id !== scope.memberId || previous.workout?.facility_id !== scope.facilityId) return false;
  if (log.workout_assignment_id === scope.assignmentId) return false;
  if ((previous.input_type || 'completion') !== (exercise.input_type || 'completion')) return false;
  if (Boolean(previous.is_unilateral) !== Boolean(exercise.is_unilateral)) return false;
  if (previous.exercise_template_id) return Boolean(exercise.exercise_template_id && previous.exercise_template_id === exercise.exercise_template_id);
  // Exact normalized names are only a fallback for historical exercises without a library link.
  return normalizeExerciseHistoryName(previous.name) === normalizeExerciseHistoryName(exercise.name);
}

async function loadExerciseHistoryPage(exercise, scope, offset = 0) {
  const size = 100;
  let query = db.from('exercise_set_logs').select(`
    id,member_profile_id,workout_assignment_id,set_number,completed,weight,reps_completed,band_color,time_value,distance_value,logged_at,
    assignment:workout_assignments!inner(id,assigned_date),
    exercise:workout_exercises!inner(id,name,exercise_template_id,input_type,is_unilateral,workout:workouts!inner(facility_id,title))
  `).eq('member_profile_id', scope.memberId)
    .eq('exercise.workout.facility_id', scope.facilityId)
    .neq('workout_assignment_id', scope.assignmentId)
    .lte('logged_at', scope.asOf);
  if (exercise.exercise_template_id) {
    // Only database IDs enter this filter; names are compared locally, never interpolated into a query.
    if (!/^[0-9a-f-]{36}$/i.test(exercise.exercise_template_id)) throw new Error('Exercise history is unavailable for this library reference.');
    query = query.or(`exercise_template_id.eq.${exercise.exercise_template_id},exercise_template_id.is.null`, { referencedTable: 'exercise' });
  } else query = query.is('exercise.exercise_template_id', null);
  const { data, error } = await query.order('logged_at', { ascending: false }).order('id', { ascending: false }).range(offset, offset + size - 1);
  if (error) throw error;
  const rows = data || [];
  return { rows: rows.filter(log => matchesExerciseHistory(log, exercise, scope)), offset: offset + rows.length, hasMore: rows.length === size };
}

function groupExerciseHistory(rows) {
  const sessions = new Map();
  for (const row of rows) {
    let session = sessions.get(row.workout_assignment_id);
    if (!session) {
      session = { id: row.workout_assignment_id, date: row.assignment?.assigned_date, title: row.exercise.workout.title, rows: [] };
      sessions.set(session.id, session);
    }
    if (!session.rows.some(existing => existing.id === row.id)) session.rows.push(row);
  }
  return [...sessions.values()].sort((a, b) => String(b.date).localeCompare(String(a.date)) || a.id.localeCompare(b.id));
}

function renderExerciseHistoryResults(state) {
  const text = window.RipCityUI.text;
  const sessions = groupExerciseHistory(state.rows);
  const weightReps = state.exercise.input_type === 'weight_reps';
  const dateLabel = value => value ? new Date(`${value}T12:00:00`).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }) : 'Previous session';
  return sessions.slice(0, 5).map(session => `<section class="exercise-history-session">
    <h4>${text(dateLabel(session.date))}</h4><p class="exercise-history-workout">${text(session.title)}</p>
    <table><thead><tr><th scope="col">Set</th>${weightReps ? '<th scope="col">Weight (lb)</th><th scope="col">Reps</th>' : '<th scope="col">Result</th>'}</tr></thead>
    <tbody>${session.rows.sort((a,b) => a.set_number - b.set_number).map(log => `<tr><th scope="row">${Number(log.set_number)}</th>${weightReps
      ? `<td>${text(log.weight == null ? '—' : log.weight)}</td><td>${text(log.reps_completed == null ? '—' : log.reps_completed)}${state.exercise.is_unilateral ? ' / side' : ''}${!log.completed ? ' · Partial' : ''}</td>`
      : `<td>${text([log.reps_completed != null ? log.reps_completed + ' reps' : '', log.band_color, log.time_value, log.distance_value].filter(Boolean).join(' · ') || (log.completed ? 'Completed' : 'Partial'))}</td>`}</tr>`).join('')}</tbody></table>
  </section>`).join('') || `<p>${state.loading ? 'Loading previous results…' : 'No previous results for this exercise yet.'}</p>`;
}

function renderExerciseHistoryDialog(dialog) {
  const state = dialog.historyState;
  const content = dialog.querySelector('[data-exercise-history-results]');
  content.innerHTML = renderExerciseHistoryResults(state);
  const status = dialog.querySelector('[data-exercise-history-status]');
  status.textContent = state.error ? 'Could not load exercise history. Try again.' : state.loading ? 'Loading previous results…' : '';
  status.setAttribute('role', state.error ? 'alert' : 'status');
  const retry = dialog.querySelector('[data-exercise-history-retry]');
  retry.hidden = !state.error;
  retry.disabled = state.loading;
}

async function loadExerciseHistory(dialog) {
  const state = dialog.historyState;
  if (state.loading) return;
  const request = ++dialog.historyRequest;
  state.loading = true;
  state.error = false;
  renderExerciseHistoryDialog(dialog);
  try {
    // Read older pages only until the five latest matching sessions are found.
    while (state.hasMore && groupExerciseHistory(state.rows).length < 5) {
      const page = await loadExerciseHistoryPage(state.exercise, state.scope, state.offset);
      if (!dialog.open || request !== dialog.historyRequest) return;
      state.rows.push(...page.rows);
      state.offset = page.offset;
      state.hasMore = page.hasMore;
      if (!page.hasMore) break;
    }
  } catch (error) {
    if (!dialog.open || request !== dialog.historyRequest) return;
    state.error = true;
  } finally {
    if (dialog.open && request === dialog.historyRequest) {
      state.loading = false;
      renderExerciseHistoryDialog(dialog);
    }
  }
}

function openExerciseHistory(exercise, trigger) {
  let dialog = document.getElementById('session-exercise-history');
  if (!dialog) {
    dialog = document.createElement('dialog');
    dialog.id = 'session-exercise-history';
    dialog.className = 'session-block-preview-dialog exercise-history-dialog';
    dialog.setAttribute('aria-labelledby', 'exercise-history-title');
    document.body.append(dialog);
    dialog.historyRequest = 0;
    dialog.addEventListener('click', event => {
      if (event.target !== dialog) return;
      const bounds = dialog.getBoundingClientRect();
      if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) dialog.close();
    });
    dialog.addEventListener('close', () => {
      dialog.historyRequest++;
      document.body.classList.remove('has-exercise-history');
      if (dialog.historyTrigger?.isConnected) dialog.historyTrigger.focus({ preventScroll: true });
    });
  }
  dialog.historyRequest++;
  dialog.historyTrigger = trigger;
  dialog.historyState = { exercise, rows: [], offset: 0, hasMore: true, loading: false, error: false,
    scope: { memberId: workoutMemberProfile.id, facilityId: workoutSessionAccess.membership.facility_id, assignmentId: workoutAssignment.id, asOf: new Date().toISOString() } };
  dialog.innerHTML = `<section class="session-block-preview-content"><div class="session-block-preview-heading"><div><p class="eyebrow">LAST 5 SESSIONS</p><h3 id="exercise-history-title">${window.RipCityUI.text(exercise.name)}</h3></div><button class="outline-btn" type="button" data-close-exercise-history autofocus aria-label="Close exercise history">Close ×</button></div><div data-exercise-history-results></div><p data-exercise-history-status aria-live="polite"></p><button class="outline-btn small-inline-btn" type="button" data-exercise-history-retry hidden>Try again</button></section>`;
  dialog.querySelector('[data-close-exercise-history]').addEventListener('click', () => dialog.close());
  dialog.querySelector('[data-exercise-history-retry]').addEventListener('click', () => loadExerciseHistory(dialog));
  if (!dialog.open) dialog.showModal();
  document.body.classList.add('has-exercise-history');
  return loadExerciseHistory(dialog);
}
