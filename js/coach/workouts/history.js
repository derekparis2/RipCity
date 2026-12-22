// =====================================================
// COACH WORKOUT HISTORY
// =====================================================
// Owns loading, filtering, rendering, editing, and deleting saved workouts.

function buildRecentWorkoutSelect(includeOptionalExerciseColumns = true) {
  const optionalExerciseColumns = includeOptionalExerciseColumns
    ? "exercise_template_id, is_unilateral,"
    : "";

  return `
    id,
    title,
    focus,
    description,
    estimated_minutes,
    created_by,
    created_at,
    updated_at,
    workout_kind,
    source_workout_id,
    creator:profiles!workouts_created_by_fkey (
      id,
      full_name
    ),
    workout_blocks (
      id,
      name,
          completion_mode,
          checklist_rounds,
      block_order,
      workout_exercises (
          id,
          name,
          description,
          tempo,
          sets,
          reps,
          rest_time,
          input_type,
          video_url,
          coach_note,
          ${optionalExerciseColumns}
          exercise_order
      )
    ),
    workout_assignments (
      id,
      assigned_date,
      calendar_removed_at,
      assigned_by,
      assigner:profiles!workout_assignments_assigned_by_fkey (
        id,
        full_name
      ),
      target_type,
      target_facility_id,
      target_group_id,
      target_member_profile_id,
      workout_assignment_exclusions(member_profile_id)
    )
  `;
}

function isMissingExerciseTemplateColumnError(error) {
  return /exercise_template_id/i.test(error?.message || "") ||
    /exercise_template_id/i.test(error?.details || "") ||
    /is_unilateral/i.test(error?.message || "") ||
    /is_unilateral/i.test(error?.details || "");
}

async function fetchRecentWorkoutRows(includeOptionalExerciseColumns = true) {
  const rows = [];
  const pageSize = 200;
  for (let offset = 0; ; offset += pageSize) {
    const { data, error } = await db
      .from("workouts")
      .select(buildRecentWorkoutSelect(includeOptionalExerciseColumns))
      .eq("facility_id", workoutCoachAccess.membership.facility_id)
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .range(offset, offset + pageSize - 1);
    if (error) return { data: null, error };
    rows.push(...(data || []));
    if (!data || data.length < pageSize) return { data: rows, error: null };
  }
}

async function loadRecentWorkouts() {
  const list = document.getElementById("recent-workouts-list");

  if (list) list.innerHTML = `<div class="empty-state">Loading workouts...</div>`;

  let { data, error } = await fetchRecentWorkoutRows(true);

  if (error && isMissingExerciseTemplateColumnError(error)) {
    ({ data, error } = await fetchRecentWorkoutRows(false));
  }

  if (error) {
    console.error(error);
    recentWorkoutRows = [];
    renderRecentWorkouts();
    if (list) list.innerHTML = `<div class="empty-state">Could not load workouts.</div>`;
    return;
  }

  recentWorkoutRows = data || [];
  if (typeof refreshAssignmentAvailability === "function") refreshAssignmentAvailability();
  renderRecentWorkoutAssignerOptions();
  renderRecentWorkouts();
  if (typeof renderProgrammingCalendar === "function") renderProgrammingCalendar();
}

function getReusableWorkoutRows() {
  return recentWorkoutRows.filter(workout => !workout.workout_kind || workout.workout_kind === "saved");
}

function openWorkoutInBuilder(workout) {
  if (!workout) return;

  if (document.getElementById("workout-form")) {
    loadWorkoutIntoBuilder(workout);
    return;
  }

  window.location.href = `coach-workouts.html?template=${encodeURIComponent(workout.id)}`;
}

function renderRecentWorkoutAssignerOptions() {
  const select = document.getElementById("recent-workout-assigner-filter");
  if (!select) return;

  const selectedValue = select.value || "all";
  const staff = new Map();
  getReusableWorkoutRows().forEach(workout => {
    ((workout.workout_assignments || []).filter(assignment => !assignment.calendar_removed_at)).forEach(assignment => {
      if (assignment.assigned_by) {
        staff.set(assignment.assigned_by, window.RipCityWorkoutData.getProfileName(assignment.assigner));
      }
    });
  });

  select.innerHTML = `<option value="all">All staff</option>${[...staff.entries()]
    .sort((a, b) => a[1].localeCompare(b[1]))
    .map(([id, name]) => `<option value="${window.RipCityUI.attr(id)}">${window.RipCityUI.text(name)}</option>`)
    .join("")}`;
  select.value = staff.has(selectedValue) ? selectedValue : "all";
}

function getRecentWorkoutFilters() {
  return {
    search: getInputValue("recent-workout-search").toLowerCase(),
    assignedDate: getInputValue("recent-workout-date-filter"),
    targetType: getInputValue("recent-workout-target-filter") || "all",
    assignerId: getInputValue("recent-workout-assigner-filter") || "all"
  };
}

function workoutMatchesRecentFilters(workout, filters) {
  const assignments = (workout.workout_assignments || []).filter(assignment => !assignment.calendar_removed_at);
  const targetLabels = assignments.map(getAssignmentTargetLabel);
  const searchableText = [
    workout.title,
    workout.focus,
    workout.description,
    ...targetLabels,
    ...(workout.workout_blocks || []).map(block => block.name),
    ...(workout.workout_blocks || []).flatMap(block =>
      (block.workout_exercises || []).map(exercise => exercise.name)
    )
  ].filter(Boolean).join(" ").toLowerCase();

  if (filters.search && !searchableText.includes(filters.search)) return false;

  if (filters.assignedDate && !assignments.some(row => row.assigned_date === filters.assignedDate)) {
    return false;
  }

  if (filters.targetType === "unassigned") {
    return assignments.length === 0;
  }

  if (filters.targetType !== "all" && !assignments.some(row => row.target_type === filters.targetType)) {
    return false;
  }

  if (filters.assignerId !== "all" &&
      !assignments.some(row => row.assigned_by === filters.assignerId)) {
    return false;
  }

  return true;
}

function renderRecentWorkouts() {
  const list = document.getElementById("recent-workouts-list");
  const count = document.getElementById("recent-workouts-count");
  if (!list) return;

  const reusableWorkouts = getReusableWorkoutRows();
  if (!reusableWorkouts.length) {
    if (count) count.textContent = "No workouts yet";
    list.innerHTML = `<div class="empty-state">Your Workout Library is empty. <a class="outline-link" href="${window.RipCityUI.attr(window.RipCityAccess.getFacilityPageUrl("coach-workouts.html#workout-details-step"))}">Create your first workout</a></div>`;
    return;
  }

  const filters = getRecentWorkoutFilters();
  const filteredWorkouts = reusableWorkouts.filter(workout =>
    workoutMatchesRecentFilters(workout, filters)
  );

  if (count) {
    count.textContent = `${filteredWorkouts.length} of ${reusableWorkouts.length} shown`;
  }

  if (!filteredWorkouts.length) {
    list.innerHTML = `<div class="empty-state">No workouts match these filters. Clear the search or choose a different filter.</div>`;
    return;
  }

  list.innerHTML = filteredWorkouts.map(workout => {
    const assignments = (workout.workout_assignments || []).filter(assignment => !assignment.calendar_removed_at);
    const canManageAssignments = canManageWorkoutAssignments(workout);
    const targetLabels = assignments.map(getAssignmentTargetLabel);
    const targetLabel = targetLabels.length
      ? [...new Set(targetLabels)].join(", ")
      : "Unassigned";
    const assignedDate = assignments[0]?.assigned_date || "No date";

    const blocks = [...(workout.workout_blocks || [])]
        .sort((a, b) => a.block_order - b.block_order);

    return `
      <article class="recent-workout-card">
        <div>
          <p class="eyebrow">${window.RipCityUI.text(workout.focus, "Workout")}</p>
          <h4>${window.RipCityUI.text(workout.title)}</h4>
          <p>${window.RipCityUI.text(workout.description, "No description added.")}</p>
          <small>Created by ${window.RipCityUI.text(window.RipCityWorkoutData.getProfileName(workout.creator))}</small>
        </div>

        <div class="workout-meta-row">
          <span>${workout.estimated_minutes || "—"} min</span>
          <span>${window.RipCityUI.text(targetLabel)}</span>
          <span>${window.RipCityUI.text(formatDisplayDate(assignedDate))}</span>
        </div>

        <div class="recent-workout-actions">
          ${canManageAssignments ? `
            <button class="outline-btn small-inline-btn" type="button" data-toggle-reassign-workout="${window.RipCityUI.attr(workout.id)}">
              Assign Again
            </button>
          ` : ""}
          <button class="outline-btn small-inline-btn" type="button" data-load-workout-template="${window.RipCityUI.attr(workout.id)}">
            Load in Builder
          </button>
          <button class="outline-btn small-inline-btn" type="button" data-toggle-workout-edit="${window.RipCityUI.attr(workout.id)}">
            Edit Details
          </button>
          ${canManageAssignments ? `
            <button class="outline-btn small-inline-btn danger-outline-btn" type="button" data-delete-workout="${window.RipCityUI.attr(workout.id)}">
              Delete Workout
            </button>
          ` : ""}
        </div>

        <details class="recent-assignment-list">
          <summary class="recent-assignment-heading">
            <strong>Calendar Assignments</strong>
            <span>${assignments.length ? `${assignments.length} assignment${assignments.length === 1 ? "" : "s"}` : "No assignments"}</span>
          </summary>
          <div class="recent-assignment-content">
          ${assignments.length ? assignments.map(assignment => `
            <div class="recent-assignment-row">
              <span>
                <strong>${window.RipCityUI.text(formatDisplayDate(assignment.assigned_date))}</strong>
                ${window.RipCityUI.text(getAssignmentTargetLabel(assignment))} · Assigned by ${window.RipCityUI.text(window.RipCityWorkoutData.getProfileName(assignment.assigner))}
              </span>
              ${canManageAssignments ? `
                <button class="outline-btn small-inline-btn danger-outline-btn" type="button" data-remove-assignment="${window.RipCityUI.attr(assignment.id)}">
                  Remove Assignment
                </button>
              ` : ""}
            </div>
          `).join("") : `<div class="empty-state compact-empty-state">This workout is saved but not assigned to a date.</div>`}
          </div>
        </details>

        <form class="recent-workout-edit-form hidden" data-workout-edit-form="${window.RipCityUI.attr(workout.id)}">
          <label>
            Title
            <input type="text" value="${window.RipCityUI.attr(workout.title || "")}" data-edit-workout-title required />
          </label>
          <div class="form-row">
            <label>
              Focus
              <input type="text" value="${window.RipCityUI.attr(workout.focus || "")}" data-edit-workout-focus />
            </label>
            <label>
              Estimated Minutes
              <input type="number" value="${window.RipCityUI.attr(workout.estimated_minutes || "")}" data-edit-workout-minutes />
            </label>
          </div>
          <label>
            Description
            <textarea rows="2" data-edit-workout-description>${window.RipCityUI.text(workout.description || "")}</textarea>
          </label>
          <div class="recent-workout-actions">
            <button class="primary-btn small-inline-btn" type="submit">Save Details</button>
            <button class="outline-btn small-inline-btn" type="button" data-cancel-workout-edit="${window.RipCityUI.attr(workout.id)}">Cancel</button>
          </div>
        </form>

        ${canManageAssignments ? `<div class="recent-reassign-card hidden" data-reassign-workout-card="${window.RipCityUI.attr(workout.id)}">
          <div>
            <strong>Assign this workout again</strong>
            <span>Reuse the same blocks and exercises for another date, group, or athlete.</span>
          </div>

          <div class="recent-reassign-grid">
            <label>
              Assign To
              <select data-reuse-target-type="${window.RipCityUI.attr(workout.id)}">
                <option value="group">Groups</option>
                <option value="member">Individual Member</option>
                <option value="facility">Entire Facility</option>
              </select>
            </label>

            <label>
              Assigned Dates
              <span class="workout-date-input-row">
                <input type="date" value="${window.RipCityAccess?.getFacilityDateKey?.() || formatLocalDate(new Date())}" data-reuse-date="${window.RipCityUI.attr(workout.id)}" />
                <button class="outline-btn small-inline-btn" type="button" data-add-reuse-date="${window.RipCityUI.attr(workout.id)}">Add Date</button>
              </span>
              <span class="workout-selected-dates" data-reuse-selected-dates="${window.RipCityUI.attr(workout.id)}">
                <span class="muted-small">One date selected unless you add more.</span>
              </span>
            </label>

            <label data-reuse-group-field="${window.RipCityUI.attr(workout.id)}">
              Groups
              <select multiple size="4" data-reuse-groups="${window.RipCityUI.attr(workout.id)}">
                ${renderAllGroupOptions()}
              </select>
            </label>

            <label class="hidden" data-reuse-member-field="${window.RipCityUI.attr(workout.id)}">
              Member
              <select data-reuse-member="${window.RipCityUI.attr(workout.id)}">
                <option value="">Select member...</option>
                ${renderAllMemberOptions()}
              </select>
            </label>
          </div>

          <button class="outline-btn full-btn" type="button" data-assign-existing-workout="${window.RipCityUI.attr(workout.id)}">
            Assign Existing Workout
          </button>
        </div>` : ""}

        <details class="workout-preview-details">
          <summary>
            <span>Workout Preview</span>
            <small>${blocks.reduce((total, block) => total + (block.workout_exercises || []).length, 0)} exercises</small>
          </summary>

          <div class="workout-block-preview">
            ${blocks.map(block => {
                const exercises = [...(block.workout_exercises || [])]
                .sort((a, b) => a.exercise_order - b.exercise_order);

                return `
                <div class="workout-block-preview-item">
                    <strong>${window.RipCityUI.text(block.name)}</strong>
                    <ul class="workout-exercise-preview">
                    ${exercises.map(exercise => `
                        <li>
                        ${window.RipCityUI.text(exercise.name)}
                        ${exercise.sets || exercise.reps ? `<span>${window.RipCityUI.text(exercise.sets || "")} x ${window.RipCityUI.text(exercise.reps || "")}${exercise.is_unilateral ? " each side" : ""}</span>` : ""}
                        </li>
                    `).join("")}
                    </ul>
                </div>
                `;
            }).join("")}
          </div>
        </details>
      </article>
    `;
  }).join("");

  if (typeof refreshAssignmentAvailability === "function") refreshAssignmentAvailability();
  list.querySelectorAll("[data-reuse-target-type]").forEach(select => {
    select.addEventListener("change", () => updateRecentAssignmentControls(select.dataset.reuseTargetType));
    updateRecentAssignmentControls(select.dataset.reuseTargetType);
  });

  list.querySelectorAll("[data-assign-existing-workout]").forEach(button => {
    button.addEventListener("click", () => {
      const workout = recentWorkoutRows.find(row => row.id === button.dataset.assignExistingWorkout);
      assignExistingWorkout(workout);
    });
  });

  list.querySelectorAll("[data-add-reuse-date]").forEach(button => {
    button.addEventListener("click", () => addExistingWorkoutDate(button.dataset.addReuseDate));
  });

  list.querySelectorAll("[data-toggle-reassign-workout]").forEach(button => {
    button.addEventListener("click", () => {
      const panel = document.querySelector(`[data-reassign-workout-card="${button.dataset.toggleReassignWorkout}"]`);
      const isHidden = panel?.classList.toggle("hidden");
      button.textContent = isHidden ? "Assign Again" : "Hide Assign";
    });
  });

  list.querySelectorAll("[data-remove-assignment]").forEach(button => {
    button.addEventListener("click", () => removeWorkoutAssignment(button.dataset.removeAssignment));
  });

  list.querySelectorAll("[data-delete-workout]").forEach(button => {
    button.addEventListener("click", () => deleteWorkout(button.dataset.deleteWorkout));
  });

  list.querySelectorAll("[data-load-workout-template]").forEach(button => {
    button.addEventListener("click", () => {
      const workout = recentWorkoutRows.find(row => row.id === button.dataset.loadWorkoutTemplate);
      openWorkoutInBuilder(workout);
    });
  });

  list.querySelectorAll("[data-toggle-workout-edit]").forEach(button => {
    button.addEventListener("click", () => {
      document
        .querySelector(`[data-workout-edit-form="${button.dataset.toggleWorkoutEdit}"]`)
        ?.classList.toggle("hidden");
    });
  });

  list.querySelectorAll("[data-cancel-workout-edit]").forEach(button => {
    button.addEventListener("click", () => {
      document
        .querySelector(`[data-workout-edit-form="${button.dataset.cancelWorkoutEdit}"]`)
        ?.classList.add("hidden");
    });
  });

  list.querySelectorAll("[data-workout-edit-form]").forEach(form => {
    form.addEventListener("submit", event => saveWorkoutDetails(event, form.dataset.workoutEditForm));
  });
}

async function deleteWorkout(workoutId) {
  const workout = recentWorkoutRows.find(row => row.id === workoutId);
  if (!workout) return;
  if (!canManageWorkoutAssignments(workout)) {
    showWorkoutMessage("Only the workout creator or a facility admin can delete this workout.", true);
    return;
  }

  const assignmentCount = workout.workout_assignments?.length || 0;
  const confirmed = window.confirm(
    [
      "Delete this workout?",
      "",
      `Workout: ${workout.title}`,
      assignmentCount ? `Assignments: ${assignmentCount}` : "Assignments: none",
      "",
      "Only unused drafts can be deleted. Assigned or program workouts and saved member results are protected.",
      "This cannot be undone."
    ].join("\n")
  );

  if (!confirmed) return;

  showWorkoutMessage("Deleting workout...");

  try {
    const { error } = await db.rpc("delete_workout_draft", {
      p_workout_id: workoutId
    });

    if (error) throw error;

    showWorkoutMessage("Workout deleted.");
    await loadRecentWorkouts();
  } catch (error) {
    console.error(error);
    showWorkoutMessage(error.message || "Could not delete workout.", true);
  }
}

async function saveWorkoutDetails(event, workoutId) {
  event.preventDefault();

  const form = event.currentTarget;
  const title = form.querySelector("[data-edit-workout-title]").value.trim();
  const minutes = form.querySelector("[data-edit-workout-minutes]").value;

  if (!title) {
    showWorkoutMessage("Workout title is required.", true);
    return;
  }

  showWorkoutMessage("Saving workout details...");

  try {
    const { data, error } = await db
      .from("workouts")
      .update({
        title,
        focus: form.querySelector("[data-edit-workout-focus]").value.trim() || null,
        description: form.querySelector("[data-edit-workout-description]").value.trim() || null,
        estimated_minutes: minutes ? Number(minutes) : null
      })
      .eq("id", workoutId)
      .eq("facility_id", workoutCoachAccess.membership.facility_id)
      .select("id");

    if (error) throw error;
    if (!data?.length) throw new Error("Only unused drafts can be edited here. Use the calendar pencil to change an unstarted occurrence.");

    showWorkoutMessage("Workout details saved.");
    await loadRecentWorkouts();
  } catch (error) {
    console.error(error);
    showWorkoutMessage(error.message || "Could not save workout details.", true);
  }
}
