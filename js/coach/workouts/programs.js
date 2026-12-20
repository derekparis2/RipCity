// =====================================================
// REUSABLE WORKOUT PROGRAMS
// =====================================================
// Programs remain linked to future, unstarted calendar assignments. Editing a
// program updates those future occurrences while preserving started history.

let workoutPrograms = [];
let workoutProgramItems = [];
let workoutProgramLaunches = [];
let editingProgramId = null;
let programBuilderItems = [];

const PROGRAM_DAY_NAMES = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

function showProgramsMessage(message, isError = false) {
  const element = document.getElementById("programs-message");
  if (window.AppFeedback) { window.AppFeedback.show(element, message, isError, { key: "programs-message" }); return; }
  if (!element) return;
  element.textContent = message || "";
  element.classList.toggle("error-message", Boolean(isError));
}

function isMissingProgramsMigration(error) {
  const text = `${error?.code || ""} ${error?.message || ""} ${error?.details || ""}`;
  return /workout_program/i.test(text) || /PGRST205/i.test(text) || /42P01/i.test(text);
}

function getProgramDefaultStartDate() {
  const today = window.RipCityWorkoutData.getTodayString();
  const date = new Date(`${today}T12:00:00`);
  const day = date.getDay();
  date.setDate(date.getDate() + (day === 1 ? 0 : day === 0 ? 1 : 8 - day));
  return formatProgrammingIsoDate(date);
}

function getProgramSourceWorkout(item) {
  return recentWorkoutRows.find(workout => workout.id === item.source_workout_id) || null;
}

function getProgramWorkoutMatches(item) {
  const query = String(item.workout_search || "").trim().toLowerCase();
  const rows = typeof getReusableWorkoutRows === "function" ? getReusableWorkoutRows() : recentWorkoutRows;
  return rows.filter(workout => !query || [workout.title, workout.focus, workout.creator?.full_name]
    .some(value => String(value || "").toLowerCase().includes(query))).slice(0, 8);
}

function addProgramWorkoutItem(item = {}) {
  programBuilderItems.push({
    id: item.id || null,
    key: item.key || `program-item-${Date.now()}-${Math.random().toString(16).slice(2)}`,
    source_workout_id: item.source_workout_id || "",
    workout_search: item.workout_search || "",
    week_number: Number(item.week_number) || 1,
    day_of_week: Number(item.day_of_week) || 1
  });
  renderProgramWorkoutItems();
}

function renderProgramWorkoutItems() {
  const list = document.getElementById("program-workout-list");
  if (!list) return;
  const duration = Number(document.getElementById("program-duration-weeks")?.value) || 4;

  if (!programBuilderItems.length) {
    list.innerHTML = `<div class="empty-state">Add the first workout to the program schedule.</div>`;
    return;
  }

  list.innerHTML = programBuilderItems.map((item, index) => {
    const selectedWorkout = getProgramSourceWorkout(item);
    const editUrl = item.id && selectedWorkout
      ? `coach-workouts.html?template=${encodeURIComponent(selectedWorkout.id)}&programItem=${encodeURIComponent(item.id)}&return=${encodeURIComponent("coach-programming.html?view=programs")}`
      : "";
    return `
    <article class="program-workout-row" data-program-item="${window.RipCityUI.attr(item.key)}">
      <span class="program-workout-number">${index + 1}</span>
      <div class="program-workout-picker">
        <label>Saved Workout
          <input type="search" data-program-workout-search value="${window.RipCityUI.attr(item.workout_search)}" placeholder="Search saved workouts..." autocomplete="off" />
        </label>
        ${selectedWorkout ? `<div class="program-selected-workout">
          <span><strong>${window.RipCityUI.text(selectedWorkout.title)}</strong>${selectedWorkout.focus ? `<small>${window.RipCityUI.text(selectedWorkout.focus)}</small>` : ""}</span>
          ${editUrl ? `<a class="outline-btn small-inline-btn" href="${window.RipCityUI.attr(editUrl)}">Open & Edit This Slot</a>` : `<small>Save the program before editing this slot separately.</small>`}
        </div>` : ""}
        <div class="program-workout-results" data-program-workout-results></div>
      </div>
      <label>
        Week
        <select data-program-item-field="week_number">
          ${Array.from({ length: duration }, (_, weekIndex) => `
            <option value="${weekIndex + 1}" ${item.week_number === weekIndex + 1 ? "selected" : ""}>Week ${weekIndex + 1}</option>
          `).join("")}
        </select>
      </label>
      <label>
        Day
        <select data-program-item-field="day_of_week">
          ${PROGRAM_DAY_NAMES.map((day, dayIndex) => `
            <option value="${dayIndex + 1}" ${item.day_of_week === dayIndex + 1 ? "selected" : ""}>${day}</option>
          `).join("")}
        </select>
      </label>
      <div class="program-workout-row-actions">
        <button class="outline-btn small-inline-btn" type="button" data-move-program-item="up" ${index === 0 ? "disabled" : ""} aria-label="Move workout up">↑</button>
        <button class="outline-btn small-inline-btn" type="button" data-move-program-item="down" ${index === programBuilderItems.length - 1 ? "disabled" : ""} aria-label="Move workout down">↓</button>
        <button class="outline-btn small-inline-btn danger-outline-btn" type="button" data-remove-program-item aria-label="Remove workout">Remove</button>
      </div>
    </article>
    `;
  }).join("");

  list.querySelectorAll("[data-program-item]").forEach(row => {
    const index = programBuilderItems.findIndex(item => item.key === row.dataset.programItem);
    const search = row.querySelector("[data-program-workout-search]");
    const results = row.querySelector("[data-program-workout-results]");
    const renderMatches = () => {
      const matches = getProgramWorkoutMatches(programBuilderItems[index]);
      results.innerHTML = matches.length ? matches.map(workout => `
        <button type="button" data-select-program-workout="${window.RipCityUI.attr(workout.id)}">
          <strong>${window.RipCityUI.text(workout.title)}</strong>${workout.focus ? `<small>${window.RipCityUI.text(workout.focus)}</small>` : ""}
        </button>`).join("") : `<small>No reusable workouts match.</small>`;
      results.querySelectorAll("[data-select-program-workout]").forEach(button => button.addEventListener("click", () => {
        programBuilderItems[index].source_workout_id = button.dataset.selectProgramWorkout;
        programBuilderItems[index].workout_search = "";
        renderProgramWorkoutItems();
      }));
    };
    search?.addEventListener("input", () => {
      programBuilderItems[index].workout_search = search.value;
      renderMatches();
    });
    search?.addEventListener("focus", renderMatches);
    row.querySelectorAll("[data-program-item-field]").forEach(field => {
      field.addEventListener("change", () => {
        const name = field.dataset.programItemField;
        programBuilderItems[index][name] = Number(field.value);
      });
    });
    row.querySelector("[data-remove-program-item]")?.addEventListener("click", () => {
      programBuilderItems.splice(index, 1);
      renderProgramWorkoutItems();
    });
    row.querySelectorAll("[data-move-program-item]").forEach(button => {
      button.addEventListener("click", () => {
        const destination = button.dataset.moveProgramItem === "up" ? index - 1 : index + 1;
        if (destination < 0 || destination >= programBuilderItems.length) return;
        [programBuilderItems[index], programBuilderItems[destination]] = [programBuilderItems[destination], programBuilderItems[index]];
        renderProgramWorkoutItems();
      });
    });
  });
}

function openProgramBuilder(programId = null, seed = null) {
  const builder = document.getElementById("workout-program-builder");
  if (!builder) return;
  editingProgramId = programId;
  const program = workoutPrograms.find(row => row.id === programId);
  const items = workoutProgramItems
    .filter(item => item.program_id === programId)
    .sort((a, b) => a.week_number - b.week_number || a.day_of_week - b.day_of_week || a.item_order - b.item_order);

  document.getElementById("program-name").value = program?.name || seed?.name || "";
  document.getElementById("program-description").value = program?.description || seed?.description || "";
  document.getElementById("program-duration-weeks").value = String(program?.duration_weeks || seed?.durationWeeks || 4);
  const startingItems = program ? items : (seed?.items || []);
  programBuilderItems = startingItems.map(item => ({ ...item, workout_search: "", id: item.id || null, key: item.id || item.key || `program-item-${Date.now()}-${Math.random().toString(16).slice(2)}` }));
  if (!programBuilderItems.length) addProgramWorkoutItem();
  else renderProgramWorkoutItems();
  document.getElementById("workout-program-builder-heading").textContent = program ? "Edit the program" : "Build the program";
  document.getElementById("save-program-btn").textContent = program ? "Update Program" : "Save Program";
  builder.classList.remove("hidden");
  builder.scrollIntoView({ behavior: "smooth", block: "start" });
}

function closeProgramBuilder() {
  editingProgramId = null;
  programBuilderItems = [];
  document.getElementById("workout-program-builder")?.classList.add("hidden");
}

async function saveWorkoutProgram() {
  const name = document.getElementById("program-name")?.value.trim() || "";
  const description = document.getElementById("program-description")?.value.trim() || "";
  const durationWeeks = Number(document.getElementById("program-duration-weeks")?.value) || 4;
  if (!name) return showProgramsMessage("Add a program name before saving.", true);
  if (!Number.isInteger(durationWeeks) || durationWeeks < 1 || durationWeeks > 52) {
    return showProgramsMessage("Program duration must be between 1 and 52 weeks.", true);
  }
  if (!programBuilderItems.length || programBuilderItems.some(item => !item.source_workout_id)) {
    return showProgramsMessage("Choose a saved workout for every program row.", true);
  }

  const button = document.getElementById("save-program-btn");
  const wasEditing = Boolean(editingProgramId);
  button.disabled = true;
  button.textContent = "Saving...";
  showProgramsMessage("Saving program...");
  try {
    const { error } = await db.rpc("save_workout_program", {
      check_program_id: editingProgramId,
      check_facility_id: workoutCoachAccess.membership.facility_id,
      check_name: name,
      check_description: description,
      check_duration_weeks: durationWeeks,
      check_items: programBuilderItems.map((item, index) => ({
        id: item.id,
        source_workout_id: item.source_workout_id,
        week_number: item.week_number,
        day_of_week: item.day_of_week,
        item_order: index
      }))
    });
    if (error) throw error;
    closeProgramBuilder();
    await Promise.all([loadWorkoutPrograms(), loadRecentWorkouts()]);
    showProgramsMessage("Program saved.");
  } catch (error) {
    if (await window.RipCityAccess.handleStaffAuthorizationError?.(error, workoutCoachAccess.membership.facility_id)) return;
    console.error(error);
    showProgramsMessage(isMissingProgramsMigration(error)
      ? "Run the workout-program migration in staging before saving programs."
      : error.message || "Could not save program.", true);
  } finally {
    button.disabled = false;
    button.textContent = wasEditing ? "Update Program" : "Save Program";
  }
}

function getProgramTargetOptions(type) {
  const options = type === "group"
    ? availableGroups.map(group => ({ id: group.id, label: group.name }))
    : availableMembers.map(member => ({ id: member.memberProfileId, label: member.name }));
  return options.map(option => `<option value="${window.RipCityUI.attr(option.id)}">${window.RipCityUI.text(option.label)}</option>`).join("");
}

function getProgramLaunchTarget(launch) {
  if (launch.target_type === "group") return availableGroups.find(group => group.id === launch.target_group_id)?.name || "Group";
  return availableMembers.find(member => member.memberProfileId === launch.target_member_profile_id)?.name || "Member";
}

function renderWorkoutPrograms() {
  const list = document.getElementById("workout-program-list");
  if (!list) return;
  const coachFilter = document.getElementById("program-coach-filter")?.value || "all";
  const visiblePrograms = workoutCoachAccess?.isAdmin && coachFilter !== "all"
    ? workoutPrograms.filter(program => program.created_by === coachFilter)
    : workoutPrograms;
  if (!visiblePrograms.length) {
    list.innerHTML = `<div class="empty-state">No programs yet. Create one from your saved workout library.</div>`;
    return;
  }

  list.innerHTML = visiblePrograms.map(program => {
    const items = workoutProgramItems
      .filter(item => item.program_id === program.id)
      .sort((a, b) => a.week_number - b.week_number || a.day_of_week - b.day_of_week || a.item_order - b.item_order);
    const workoutCount = new Set(items.map(item => item.source_workout_id)).size;
    const launches = workoutProgramLaunches.filter(launch => launch.program_id === program.id);
    return `
      <article class="workout-program-card" data-program-card="${window.RipCityUI.attr(program.id)}">
        <div class="workout-program-card-summary">
          <div>
            <p class="eyebrow">${program.duration_weeks} WEEK PROGRAM</p>
            <h4>${window.RipCityUI.text(program.name)}</h4>
            <p>${window.RipCityUI.text(program.description, "No description added.")}</p>
            <small>${items.length} scheduled workout${items.length === 1 ? "" : "s"} · ${workoutCount} saved workout${workoutCount === 1 ? "" : "s"}${workoutCoachAccess?.isAdmin ? ` · Created by ${window.RipCityUI.text(program.creator?.full_name || program.creator?.email || "facility staff")}` : ""}</small>
          </div>
          <div class="recent-workout-actions">
            <button class="outline-btn small-inline-btn" type="button" data-edit-program>Edit Program</button>
            <button class="outline-btn small-inline-btn danger-outline-btn" type="button" data-archive-program>Archive</button>
            <button class="primary-btn small-inline-btn" type="button" data-toggle-program-launch>Start Program</button>
          </div>
        </div>
        <details class="program-schedule-preview">
          <summary>View ${items.length} scheduled workout${items.length === 1 ? "" : "s"}</summary>
          <div>
            ${items.map(item => {
              const workout = recentWorkoutRows.find(row => row.id === item.source_workout_id);
              return `
                <span>Week ${item.week_number} · ${PROGRAM_DAY_NAMES[item.day_of_week - 1]}</span>
                <strong>${window.RipCityUI.text(workout?.title || "Saved workout")}</strong>
              `;
            }).join("")}
          </div>
        </details>
        ${launches.length ? `<details class="program-launch-history">
          <summary>Assigned ${launches.length} time${launches.length === 1 ? "" : "s"}</summary>
          <div>${launches.map(launch => `<div><p><strong>${window.RipCityUI.text(getProgramLaunchTarget(launch))}</strong> · starts ${formatDisplayDate(launch.start_date)} · assigned by ${window.RipCityUI.text(launch.assigner?.full_name || launch.assigner?.email || "facility staff")}</p><button class="outline-btn small-inline-btn" type="button" data-edit-launch="${window.RipCityUI.attr(launch.id)}">Edit Schedule</button><div data-launch-editor="${window.RipCityUI.attr(launch.id)}" class="hidden"></div></div>`).join("")}</div>
        </details>` : ""}
        <div class="program-launch-form hidden" data-program-launch-form>
          <div class="program-launch-grid">
            <label>
              Assign To
              <select data-program-target-type>
                <option value="group">Group</option>
                <option value="member">Individual Member</option>
              </select>
            </label>
            <label>
              <span data-program-target-label>Group</span>
              <select data-program-target-id>${getProgramTargetOptions("group")}</select>
            </label>
            <label>
              Starting week
              <input type="date" data-program-start-date value="${getProgramDefaultStartDate()}" />
            </label>
          </div>
          <p class="field-help">Choose any date in the starting week. Week 1 begins that Monday; workouts keep their scheduled weekdays, which may fall before the date you select. Future, unstarted workouts stay linked; completed history stays unchanged.</p>
          <div data-program-launch-preview aria-live="polite"></div>
          <button class="primary-btn" type="button" data-launch-program>Confirm & Start Program</button>
        </div>
      </article>
    `;
  }).join("");

  list.querySelectorAll("[data-program-card]").forEach(card => {
    const programId = card.dataset.programCard;
    const launchForm = card.querySelector("[data-program-launch-form]");
    const targetType = card.querySelector("[data-program-target-type]");
    const targetId = card.querySelector("[data-program-target-id]");
    card.querySelectorAll("[data-edit-launch]").forEach(button => button.addEventListener("click", () => openProgramScheduleEditor(button.dataset.editLaunch, card)));
    card.querySelector("[data-edit-program]")?.addEventListener("click", () => openProgramBuilder(programId));
    card.querySelector("[data-archive-program]")?.addEventListener("click", event => archiveWorkoutProgram(programId, event.currentTarget));
    card.querySelector("[data-toggle-program-launch]")?.addEventListener("click", () => {
      launchForm.classList.toggle("hidden");
      if (!launchForm.classList.contains("hidden")) renderProgramLaunchPreview(programId, card);
    });
    card.querySelector("[data-program-start-date]")?.addEventListener("change", () => renderProgramLaunchPreview(programId, card));
    targetType?.addEventListener("change", () => {
      card.querySelector("[data-program-target-label]").textContent = targetType.value === "group" ? "Group" : "Member";
      targetId.innerHTML = getProgramTargetOptions(targetType.value);
      renderProgramLaunchPreview(programId, card);
    });
    targetId?.addEventListener('change', () => renderProgramLaunchPreview(programId, card));
    card.querySelector("[data-launch-program]")?.addEventListener("click", event => launchWorkoutProgram(programId, card, event.currentTarget));
  });
}

async function openProgramScheduleEditor(launchId, card) {
  const launch = workoutProgramLaunches.find(row => row.id === launchId);
  const editor = card.querySelector(`[data-launch-editor="${launchId}"]`);
  if (!launch || !editor) return;
  editor.classList.remove("hidden");
  editor.innerHTML = `<div class="program-launch-grid">
    <label>Assign To<select data-edit-launch-type><option value="group">Group</option><option value="member">Individual Member</option></select></label>
    <label>Recipient<select data-edit-launch-target></select></label>
    <label>Starting week<input type="date" data-edit-launch-date value="${window.RipCityUI.attr(launch.start_date)}"></label>
    </div><p class="field-help">Dates move together by whole weeks, including started and completed workouts. Saved results are preserved. Reassigning keeps existing results in the original recipient’s history.</p>
    <p data-launch-edit-message role="status" aria-live="polite"></p>
    <div class="recent-workout-actions"><button type="button" class="primary-btn" data-save-launch>Save Changes</button><button type="button" class="outline-btn" data-cancel-launch>Cancel</button><button type="button" class="outline-btn danger-outline-btn" data-remove-launch>Remove from Calendar</button></div>`;
  const type = editor.querySelector("[data-edit-launch-type]");
  const target = editor.querySelector("[data-edit-launch-target]");
  type.value = launch.target_type;
  const options = () => { target.innerHTML = getProgramTargetOptions(type.value); };
  options(); target.value = launch.target_group_id || launch.target_member_profile_id;
  type.addEventListener("change", options);
  editor.querySelector("[data-cancel-launch]").addEventListener("click", () => editor.classList.add("hidden"));
  editor.querySelector("[data-save-launch]").addEventListener("click", () => saveProgramSchedule(launch, editor, false));
  editor.querySelector("[data-remove-launch]").addEventListener("click", () => saveProgramSchedule(launch, editor, true));
}

async function saveProgramSchedule(launch, editor, remove) {
  const type = editor.querySelector("[data-edit-launch-type]").value;
  const target = editor.querySelector("[data-edit-launch-target]");
  const rawDate = editor.querySelector("[data-edit-launch-date]").value;
  const date = rawDate ? formatProgrammingIsoDate(getProgrammingWeekStart(parseProgrammingDate(rawDate))) : "";
  const message = editor.querySelector("[data-launch-edit-message]");
  const feedback = (text, error = false) => {
    if (window.AppFeedback) window.AppFeedback.show(message, text, error, {key:"program-schedule-edit"});
    else message.textContent = text;
  };
  if (!remove && (!target.value || !date)) return feedback("Choose a recipient and starting week.", true);
  const buttons = [...editor.querySelectorAll("button")];
  buttons.forEach(button => button.disabled = true);
  try {
    const {data:summary,error:summaryError} = await db.rpc("get_program_schedule_edit_summary", {check_launch_id:launch.id});
    if (summaryError) throw summaryError;
    const action = remove ? `Remove ${summary.workouts} workouts from the calendar?` : `Change the starting week from ${formatDisplayDate(launch.start_date)} to ${formatDisplayDate(date)} for ${target.selectedOptions[0]?.textContent || "this recipient"}? ${summary.workouts} workouts will be updated.`;
    if (!window.confirm(`${action} ${summary.with_activity} workouts already have saved activity. Saved results will be preserved${remove ? " in history" : "; dates will move even for completed workouts. If you change recipients, existing results stay in the original recipient’s history"}. The reusable program is unchanged.`)) return;
    const {error} = await db.rpc("edit_program_launch_schedule", {
      check_launch_id:launch.id,check_target_type:type,check_target_id:target.value || null,
      check_start_date:date || null,check_remove:remove,check_expected_activity:summary.with_activity
    });
    if (error) throw error;
    await Promise.all([loadRecentWorkouts(),loadWorkoutPrograms()]);
    renderProgrammingCalendar();
    showProgramsMessage(remove ? "Program removed from the calendar. Saved results remain in history." : "Program schedule updated. Saved results were preserved.");
  } catch(error) {
    if (await window.RipCityAccess.handleStaffAuthorizationError?.(error, workoutCoachAccess.membership.facility_id)) return;
    feedback(error.message || "Could not update this program schedule.", true);
  } finally { buttons.forEach(button => button.disabled = false); }
}

// Use local calendar arithmetic so DST never moves a prescribed weekday.
function getProgramLaunchSchedule(items, rawStartDate) {
  if (!rawStartDate) return [];
  const monday = getProgrammingWeekStart(parseProgrammingDate(rawStartDate));
  return items.map(item => {
    const date = new Date(monday);
    date.setDate(date.getDate() + (Number(item.week_number) - 1) * 7 + Number(item.day_of_week) - 1);
    return { ...item, assigned_date: formatProgrammingIsoDate(date) };
  }).sort((a, b) => a.assigned_date.localeCompare(b.assigned_date) || Number(a.item_order || 0) - Number(b.item_order || 0));
}

function renderProgramLaunchPreview(programId, card) {
  const container = card.querySelector("[data-program-launch-preview]");
  if (!container) return;
  const schedule = getProgramLaunchSchedule(workoutProgramItems.filter(item => item.program_id === programId), card.querySelector("[data-program-start-date]")?.value);
  if (!schedule.length) { container.textContent = "Choose a starting week to preview the schedule."; return; }
  let availability = card.querySelector('[data-program-availability]');
  if (!availability) { availability = document.createElement('div'); availability.dataset.programAvailability = ''; container.before(availability); }
  if (typeof renderAssignmentAvailability === 'function') renderAssignmentAvailability(availability, {type:card.querySelector('[data-program-target-type]').value, ids:[card.querySelector('[data-program-target-id]').value], dateInput:card.querySelector('[data-program-start-date]'), plannedDates:schedule.map(item=>item.assigned_date)});
  const weeks = [...new Set(schedule.map(item => item.week_number))];
  container.innerHTML = `<p><strong>First workout: ${window.RipCityUI.text(formatDisplayDate(schedule[0].assigned_date))}</strong></p>${weeks.map((week, weekIndex) => `<details ${weekIndex === 0 ? "open" : ""}><summary>Week ${Number(week)}</summary><div class="program-launch-week">${PROGRAM_DAY_NAMES.map((day, index) => {
    const workouts = schedule.filter(item => item.week_number === week && Number(item.day_of_week) === index + 1);
    const date = parseProgrammingDate(schedule.find(item => item.week_number === week).assigned_date);
    const monday = getProgrammingWeekStart(date); monday.setDate(monday.getDate() + index);
    return `<div><strong>${day}</strong><small>${window.RipCityUI.text(formatDisplayDate(formatProgrammingIsoDate(monday)))}</small>${workouts.length ? workouts.map(item => `<p>${window.RipCityUI.text(recentWorkoutRows.find(row => row.id === item.source_workout_id)?.title || "Saved workout")}</p>`).join("") : '<p>Rest / no workout</p>'}</div>`;
  }).join("")}</div></details>`).join("")}`;
}

async function archiveWorkoutProgram(programId, button) {
  const program = workoutPrograms.find(row => row.id === programId);
  if (!program || !window.confirm(`Archive ${program.name}? Existing calendar workouts will stay unchanged.`)) return;
  button.disabled = true;
  button.textContent = "Archiving...";
  try {
    const { error } = await db.rpc("archive_workout_program", { check_program_id: programId });
    if (error) throw error;
    await loadWorkoutPrograms();
    showProgramsMessage("Program archived. Existing assigned workouts were not changed.");
  } catch (error) {
    if (await window.RipCityAccess.handleStaffAuthorizationError?.(error, workoutCoachAccess.membership.facility_id)) return;
    console.error(error);
    showProgramsMessage(error.message || "Could not archive program.", true);
    button.disabled = false;
    button.textContent = "Archive";
  }
}

async function launchWorkoutProgram(programId, card, button) {
  const targetType = card.querySelector("[data-program-target-type]")?.value || "group";
  const targetId = card.querySelector("[data-program-target-id]")?.value || "";
  const startDateInput = card.querySelector("[data-program-start-date]");
  const rawStartDate = startDateInput?.value || "";
  const startDate = rawStartDate
    ? formatProgrammingIsoDate(getProgrammingWeekStart(parseProgrammingDate(rawStartDate)))
    : "";
  if (startDateInput && startDate) startDateInput.value = startDate;
  const targetName = card.querySelector("[data-program-target-id]")?.selectedOptions?.[0]?.textContent || "the selected roster";
  const program = workoutPrograms.find(row => row.id === programId);
  if (!targetId || !startDate) return showProgramsMessage("Choose a target and Week 1 start date.", true);
  if (!window.confirm(`Start ${program?.name || "this program"} for ${targetName} in the week of ${formatDisplayDate(startDate)}? First workout: ${formatDisplayDate(getProgramLaunchSchedule(workoutProgramItems.filter(item => item.program_id === programId), startDate)[0]?.assigned_date || startDate)}. This will create all calendar workouts.`)) return;

  button.disabled = true;
  button.textContent = "Starting...";
  showProgramsMessage("Creating program calendar workouts...");
  try {
    const items = [];
    for (let offset = 0; ; offset += 500) {
      const { data, error } = await db.from("workout_program_items").select("id,week_number,day_of_week")
        .eq("program_id", programId).order("id").range(offset, offset + 499);
      if (error) throw error;
      items.push(...(data || []));
      if ((data || []).length < 500) break;
    }
    const proposed = items.map(item => {
      const date = parseProgrammingDate(startDate);
      date.setDate(date.getDate() + (Number(item.week_number) - 1) * 7 + Number(item.day_of_week) - 1);
      return { assigned_date: formatProgrammingIsoDate(date), target_type: targetType,
        target_group_id: targetType === "group" ? targetId : null,
        target_member_profile_id: targetType === "member" ? targetId : null,
        target_facility_id: targetType === "facility" ? targetId : null };
    });
    if (!await confirmWorkoutAssignmentConflicts(proposed)) {
      showProgramsMessage("Program launch cancelled.");
      return;
    }
    const { error } = await db.rpc("launch_workout_program", {
      check_program_id: programId,
      check_target_type: targetType,
      check_target_id: targetId,
      check_start_date: startDate
    });
    if (error) throw error;
    await Promise.all([loadRecentWorkouts(), loadWorkoutPrograms()]);
    setProgrammingView("calendar");
    document.getElementById("programming-scope-type").value = targetType;
    renderProgrammingScopeOptions();
    document.getElementById("programming-scope-id").value = targetId;
    programmingMonth = getProgrammingMonthStart(parseProgrammingDate(startDate));
    renderProgrammingCalendar();
    showProgramsMessage("Program started and added to the calendar.");
  } catch (error) {
    if (await window.RipCityAccess.handleStaffAuthorizationError?.(error, workoutCoachAccess.membership.facility_id)) return;
    console.error(error);
    showProgramsMessage(error.message || "Could not start program.", true);
  } finally {
    button.disabled = false;
    button.textContent = "Confirm & Start Program";
  }
}

async function loadWorkoutPrograms() {
  const list = document.getElementById("workout-program-list");
  if (!list || !workoutCoachAccess) return;
  list.innerHTML = `<div class="empty-state">Loading programs...</div>`;
  const facilityId = workoutCoachAccess.membership.facility_id;
  let programsQuery = db.from("workout_programs")
    .select("id, facility_id, name, description, duration_weeks, created_by, created_at, creator:profiles!workout_programs_created_by_fkey(id, full_name, email)")
    .eq("facility_id", facilityId)
    .is("archived_at", null)
    .order("created_at", { ascending: false });
  if (!workoutCoachAccess.isAdmin) programsQuery = programsQuery.eq("created_by", workoutCoachAccess.profile.id);
  const [{ data: programs, error: programsError }, { data: items, error: itemsError }, { data: launches, error: launchesError }] = await Promise.all([
    programsQuery,
    db.from("workout_program_items").select("id, program_id, source_workout_id, week_number, day_of_week, item_order").order("week_number").order("day_of_week").order("item_order"),
    db.from("workout_program_launches").select("id, program_id, target_type, target_group_id, target_member_profile_id, start_date, assigned_by, created_at, assigner:profiles!workout_program_launches_assigned_by_fkey(id, full_name, email)").eq("facility_id", facilityId).order("created_at", { ascending: false })
  ]);
  const error = programsError || itemsError || launchesError;
  if (error) {
    console.error(error);
    workoutPrograms = [];
    workoutProgramItems = [];
    workoutProgramLaunches = [];
    list.innerHTML = `<div class="empty-state">${isMissingProgramsMigration(error) ? "Apply the workout-program migration to enable reusable programs." : "Could not load programs."}</div>`;
    return;
  }
  workoutPrograms = programs || [];
  const programIds = new Set(workoutPrograms.map(program => program.id));
  workoutProgramItems = (items || []).filter(item => programIds.has(item.program_id));
  workoutProgramLaunches = (launches || []).filter(launch => programIds.has(launch.program_id));
  renderProgramCoachFilter();
  renderWorkoutPrograms();
}

function renderProgramCoachFilter() {
  const wrapper = document.getElementById("program-admin-filter-wrap");
  const select = document.getElementById("program-coach-filter");
  if (!wrapper || !select) return;
  wrapper.classList.toggle("hidden", !workoutCoachAccess?.isAdmin);
  if (!workoutCoachAccess?.isAdmin) return;
  const previous = select.value;
  const creators = new Map();
  workoutPrograms.forEach(program => {
    creators.set(program.created_by, program.creator?.full_name || program.creator?.email || "Facility staff");
  });
  select.innerHTML = `<option value="all">All coaches</option>${[...creators.entries()]
    .sort((a, b) => a[1].localeCompare(b[1]))
    .map(([id, label]) => `<option value="${window.RipCityUI.attr(id)}">${window.RipCityUI.text(label)}</option>`)
    .join("")}`;
  select.value = creators.has(previous) ? previous : "all";
}

function initWorkoutPrograms() {
  document.getElementById("create-program-btn")?.addEventListener("click", () => openProgramBuilder());
  document.getElementById("cancel-program-btn")?.addEventListener("click", closeProgramBuilder);
  document.getElementById("add-program-workout-btn")?.addEventListener("click", () => addProgramWorkoutItem());
  document.getElementById("save-program-btn")?.addEventListener("click", saveWorkoutProgram);
  document.getElementById("program-coach-filter")?.addEventListener("change", renderWorkoutPrograms);
  document.getElementById("program-duration-weeks")?.addEventListener("change", () => {
    const durationInput = document.getElementById("program-duration-weeks");
    const duration = Math.max(1, Math.min(52, Number(durationInput.value) || 1));
    durationInput.value = String(duration);
    programBuilderItems.forEach(item => { item.week_number = Math.min(item.week_number, duration); });
    renderProgramWorkoutItems();
  });
}
