// =====================================================
// COACH PROGRAMMING CALENDAR
// =====================================================
// Presents normal workout assignments in one month view. Individual schedules
// combine direct, group, and facility assignments; only direct assignments are
// selectable for copying so inherited work is never duplicated accidentally.

let programmingMonth = getProgrammingMonthStart(new Date());
let programmingSelectedDate = "";
let selectedProgrammingAssignmentIds = new Set();
let programmingCopySourceStart = null;
let programmingCopyDestinations = [];
let activeProgrammingWorkoutRow = null;
let programmingActionStates = new Map();
let programmingActionStateKey = "";
let programmingActionStateRequest = 0;
const PROGRAMMING_PREFERENCES_KEY = "ripcity-programming-preferences-v1";

function getProgrammingPreferences() {
  try {
    return JSON.parse(window.localStorage.getItem(PROGRAMMING_PREFERENCES_KEY) || "{}") || {};
  } catch {
    return {};
  }
}

function saveProgrammingPreferences() {
  const activeView = document.querySelector("[data-programming-view].is-active")?.dataset.programmingView || "calendar";
  const preferences = {
    view: activeView,
    scopeType: document.getElementById("programming-scope-type")?.value || "group",
    scopeId: document.getElementById("programming-scope-id")?.value || "",
    month: `${programmingMonth.getFullYear()}-${String(programmingMonth.getMonth() + 1).padStart(2, "0")}`
  };
  try {
    window.localStorage.setItem(PROGRAMMING_PREFERENCES_KEY, JSON.stringify(preferences));
  } catch {
    // The calendar still works when browser storage is unavailable.
  }
}

function restoreProgrammingMonth(monthValue) {
  if (!/^\d{4}-\d{2}$/.test(String(monthValue || ""))) return;
  const [year, month] = monthValue.split("-").map(Number);
  if (month < 1 || month > 12) return;
  programmingMonth = new Date(year, month - 1, 1, 12, 0, 0);
}

function parseProgrammingDate(dateValue) {
  const [year, month, day] = String(dateValue || "").split("-").map(Number);
  return new Date(year, (month || 1) - 1, day || 1, 12, 0, 0);
}

function formatProgrammingIsoDate(date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function getProgrammingWeekStart(date) {
  const result = new Date(date);
  result.setHours(12, 0, 0, 0);
  const day = result.getDay();
  result.setDate(result.getDate() - (day === 0 ? 6 : day - 1));
  return result;
}

function getProgrammingMonthStart(date) {
  return new Date(date.getFullYear(), date.getMonth(), 1, 12, 0, 0);
}

function addProgrammingDays(date, days) {
  const result = new Date(date);
  result.setDate(result.getDate() + days);
  return result;
}

function addProgrammingMonths(date, months) {
  return new Date(date.getFullYear(), date.getMonth() + months, 1, 12, 0, 0);
}

function getProgrammingMonthDates() {
  const firstGridDate = getProgrammingWeekStart(programmingMonth);
  return Array.from({ length: 42 }, (_, index) => addProgrammingDays(firstGridDate, index));
}

function setProgrammingView(viewName, { updateUrl = true } = {}) {
  const supportedViews = new Set(["calendar", "library", "programs"]);
  const nextView = supportedViews.has(viewName) ? viewName : "calendar";
  document.querySelectorAll("[data-programming-view]").forEach(button => {
    const isActive = button.dataset.programmingView === nextView;
    button.classList.toggle("is-active", isActive);
    button.setAttribute("aria-selected", String(isActive));
  });
  document.querySelectorAll("[data-programming-panel]").forEach(panel => {
    panel.classList.toggle("hidden", panel.dataset.programmingPanel !== nextView);
  });

  if (updateUrl) {
    const url = new URL(window.location.href);
    url.searchParams.set("view", nextView);
    window.history.replaceState({}, "", url);
  }
}

function renderProgrammingScopeOptions(preferredValue = "") {
  const type = document.getElementById("programming-scope-type")?.value || "group";
  const select = document.getElementById("programming-scope-id");
  const label = document.getElementById("programming-scope-label");
  if (!select || !label) return;

  const previousValue = preferredValue || select.value;
  label.textContent = type === "group" ? "Group" : "Member";
  const options = type === "group"
    ? availableGroups.map(group => ({ id: group.id, label: group.name }))
    : availableMembers.map(member => ({
        id: member.memberProfileId,
        label: `${member.name} · ${getMemberGroupNames(member.memberProfileId).join(", ") || "No group"}`
      }));

  select.innerHTML = options.length
    ? options.map(option => `<option value="${window.RipCityUI.attr(option.id)}">${window.RipCityUI.text(option.label)}</option>`).join("")
    : `<option value="">No ${type === "group" ? "groups" : "members"} available</option>`;
  select.value = options.some(option => option.id === previousValue) ? previousValue : options[0]?.id || "";
  clearProgrammingSelection();
}

function getProgrammingMemberGroupIds(memberProfileId) {
  return new Set(
    availableGroupMemberships
      .filter(row => row.member_profile_id === memberProfileId)
      .map(row => row.group_id)
  );
}

function getProgrammingAssignments() {
  const type = document.getElementById("programming-scope-type")?.value || "group";
  const scopeId = document.getElementById("programming-scope-id")?.value || "";
  if (!scopeId) return [];

  const memberGroupIds = type === "member" ? getProgrammingMemberGroupIds(scopeId) : new Set();
  const rows = [];

  recentWorkoutRows.forEach(workout => {
    (workout.workout_assignments || []).forEach(assignment => {
      if (assignment.calendar_removed_at) return;
      if (type === "member" && window.RipCityWorkoutData.isAssignmentExcludedForMember(assignment, scopeId)) return;
      let sourceLabel = "";
      let isDirect = false;
      if (assignment.target_type === "facility") {
        sourceLabel = "Facility-wide";
      } else if (type === "group" && assignment.target_type === "group" && assignment.target_group_id === scopeId) {
        sourceLabel = availableGroups.find(group => group.id === scopeId)?.name || "Group";
        isDirect = true;
      } else if (type === "member" && assignment.target_type === "member" && assignment.target_member_profile_id === scopeId) {
        sourceLabel = "Direct assignment";
        isDirect = true;
      } else if (type === "member" && assignment.target_type === "group" && memberGroupIds.has(assignment.target_group_id)) {
        sourceLabel = availableGroups.find(group => group.id === assignment.target_group_id)?.name || "Group assignment";
      } else {
        return;
      }

      rows.push({ workout, assignment, sourceLabel, isDirect, relatedAssignmentIds: [assignment.id] });
    });
  });

  const uniqueRows = new Map();
  rows.forEach(row => {
    const key = `${row.workout.id}:${row.assignment.assigned_date}`;
    const existing = uniqueRows.get(key);
    if (!existing) uniqueRows.set(key, row);
    else {
      const preferred = !existing.isDirect && row.isDirect ? row : existing;
      preferred.relatedAssignmentIds = [...new Set([...existing.relatedAssignmentIds, ...row.relatedAssignmentIds])];
      uniqueRows.set(key, preferred);
    }
  });
  return [...uniqueRows.values()];
}

function getVisibleMonthAssignments(assignments = getProgrammingAssignments()) {
  return assignments.filter(row => {
    const date = parseProgrammingDate(row.assignment.assigned_date);
    return date.getFullYear() === programmingMonth.getFullYear() && date.getMonth() === programmingMonth.getMonth();
  });
}

function canManageProgrammingWorkout(row) {
  if (!row?.workout) return false;
  return Boolean(
    workoutCoachAccess?.isAdmin
    || row.workout.created_by === workoutCoachAccess?.profile?.id
  );
}

function getCopyableAssignments(assignments = getProgrammingAssignments()) {
  return assignments.filter(row => row.isDirect && canManageProgrammingWorkout(row));
}

function isProgrammingMemberScope() {
  return document.getElementById("programming-scope-type")?.value === "member";
}

function getSelectableProgrammingAssignments(assignments = getProgrammingAssignments()) {
  return isProgrammingMemberScope()
    ? assignments.filter(canManageProgrammingWorkout)
    : getCopyableAssignments(assignments);
}

function confirmStartedWorkoutUnassignment(error) {
  if (document.getElementById('confirm-started-unassignment')) return Promise.resolve(false);
  const text = window.RipCityUI.text;
  const trigger = document.activeElement;
  const affected = String(error.message || '').split(/\r?\n/).filter(line => line.trim() && !/^Could not unassign|^Deselect the blocked workouts/i.test(line)).map(line => calendarWorkoutTitle(line).replace(/: this member has saved activity; started workouts are protected\.?$/i, ' · Started'));
  const dialog = document.createElement('dialog');
  dialog.id = 'confirm-started-unassignment';
  dialog.className = 'calendar-workout-preview-dialog calendar-unassign-dialog';
  dialog.setAttribute('aria-labelledby', 'confirm-unassign-title');
  dialog.setAttribute('aria-describedby', 'confirm-unassign-copy');
  dialog.innerHTML = `<h3 id="confirm-unassign-title">Unassign started workout${affected.length === 1 ? '' : 's'}?</h3><p id="confirm-unassign-copy">Saved results stay in history. Removed workouts won’t count toward completion. Other members aren’t affected.</p><details><summary>View affected workouts${affected.length ? ` (${affected.length})` : ''}</summary><ul>${affected.map(line => `<li>${text(line)}</li>`).join('')}</ul></details><div class="calendar-unassign-buttons"><button class="outline-btn" type="button" data-cancel-unassign autofocus>Cancel</button><button class="outline-btn danger-outline-btn" type="button" data-confirm-unassign>Unassign</button></div>`;
  document.body.append(dialog);
  document.body.classList.add('has-calendar-unassign-confirmation');
  return new Promise(resolve => {
    let confirmed = false;
    dialog.addEventListener('close', () => {
      dialog.remove();
      document.body.classList.remove('has-calendar-unassign-confirmation');
      if (trigger?.isConnected) trigger.focus({ preventScroll: true });
      resolve(confirmed);
    }, { once: true });
    dialog.querySelector('[data-cancel-unassign]').addEventListener('click', () => dialog.close());
    dialog.querySelector('[data-confirm-unassign]').addEventListener('click', () => { confirmed = true; dialog.close(); });
    dialog.addEventListener('click', event => {
      if (event.target !== dialog) return;
      const bounds = dialog.getBoundingClientRect();
      if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) dialog.close();
    });
    dialog.showModal();
  });
}

async function unassignProgrammingMemberRows(rows) {
  const memberId = document.getElementById("programming-scope-id")?.value;
  if (!memberId || !rows.length) return;
  if (!window.confirm(`Unassign ${rows.length} workout${rows.length === 1 ? "" : "s"} from this member only? Other members and the program stay unchanged.`)) return;
  const args = {
    p_member_id: memberId,
    p_assignment_ids: [...new Set(rows.flatMap(row => row.relatedAssignmentIds || [row.assignment.id]))],
    p_force_started: false
  };
  let { error } = await db.rpc("unassign_member_workout_occurrences", args);
  if (error?.hint === "force_unassign_started") {
    if (!await confirmStartedWorkoutUnassignment(error)) return;
    ({ error } = await db.rpc("unassign_member_workout_occurrences", { ...args, p_force_started: true }));
  }
  if (error) throw error;
  selectedProgrammingAssignmentIds.clear();
  closeProgrammingWorkoutActions();
  programmingActionStateKey = "";
  await loadRecentWorkouts();
  renderProgrammingCalendar();
  showWorkoutMessage("Workouts unassigned from this member’s calendar. The group schedule is unchanged.");
}

function updateProgrammingSelectionActions() {
  const selectedRows = getSelectableProgrammingAssignments().filter(row => selectedProgrammingAssignmentIds.has(row.assignment.id));
  const selectedCount = selectedRows.length;
  const copySelected = document.getElementById("copy-programming-selected");
  const clear = document.getElementById("clear-programming-selection");
  const createProgram = document.getElementById("create-program-from-selection");
  const unassignSelected = document.getElementById("unassign-programming-selected");
  const panel = document.getElementById("programming-workout-actions");
  const copyableCount = getCopyableAssignments(selectedRows).length;
  const canCopyAll = selectedCount > 0 && copyableCount === selectedCount;
  if (copySelected) {
    copySelected.disabled = !canCopyAll;
    copySelected.textContent = "Copy";
    copySelected.title = canCopyAll ? 'Copy selected workouts' : 'Only directly assigned workouts can be copied';
  }
  if (clear) clear.disabled = selectedCount === 0;
  if (createProgram) {
    createProgram.textContent = "Create Program";
    createProgram.disabled = !canCopyAll;
    createProgram.title = canCopyAll ? 'Create a program from selected workouts' : 'Only directly assigned workouts can create a program';
  }
  if (unassignSelected) {
    unassignSelected.classList.toggle("hidden", selectedCount <= 1);
    unassignSelected.disabled = selectedCount === 0;
    unassignSelected.textContent = "Unassign";
  }
  if (!panel) return;
  if (!selectedCount) {
    panel.classList.add('hidden');
    activeProgrammingWorkoutRow = null;
    return;
  }
  if (selectedCount === 1) {
    activeProgrammingWorkoutRow = selectedRows[0];
    openProgrammingWorkoutActions();
  } else {
    activeProgrammingWorkoutRow = null;
    document.getElementById('programming-workout-actions-title').textContent = `${selectedCount} workouts selected`;
    document.getElementById('programming-workout-actions-description').textContent = '';
    document.getElementById('programming-workout-actions-reason').textContent = canCopyAll ? '' : 'Inherited sessions can be unassigned for this member; copying requires direct assignments.';
    ['unassign-programming-workout','delete-programming-workout'].forEach(id => document.getElementById(id)?.classList.add('hidden'));
    panel.classList.remove('hidden');
  }
}


async function refreshProgrammingActionStates(assignments) {
  const assignmentIds = [...new Set(assignments.map(row => row.assignment.id).filter(Boolean))].sort();
  const nextKey = `${document.getElementById("programming-scope-type")?.value}:${document.getElementById("programming-scope-id")?.value}:${assignmentIds.join(",")}`;
  if (nextKey === programmingActionStateKey) return;
  programmingActionStateKey = nextKey;
  const request = ++programmingActionStateRequest;
  programmingActionStates = new Map();
  if (!assignmentIds.length) return;

  try {
    const { data, error } = await db.rpc("get_workout_programming_action_states", {
      check_assignment_ids: assignmentIds
    });
    if (request !== programmingActionStateRequest) return;
    if (error) throw error;
    window.AppFeedback?.dismiss("calendar-action-check");
    programmingActionStates = new Map((data || []).map(row => [row.assignment_id, row]));
    renderProgrammingCalendar();
  } catch (error) {
    if (request !== programmingActionStateRequest) return;
    console.error(error);
    programmingActionStateKey = "";
    window.AppFeedback?.error("Could not check calendar editing permissions. Reload the calendar to try again.", { key: "calendar-action-check" });
  }
}

function calendarWorkoutTitle(title) {
  const original = String(title || 'Untitled workout');
  const prefix = /^week\s+\d+\s*:?\s*(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b\s*[—–:,\-]\s*/i;
  let display = original;
  while (prefix.test(display)) display = display.replace(prefix, '').trim();
  return display || original;
}

function renderProgrammingCalendarWorkouts(rows) {
  const text = window.RipCityUI.text, attr = window.RipCityUI.attr;
  const eye = '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/></svg>';
  const pencil = '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="m15 5 4 4M4 20l4-1L20 7a2.8 2.8 0 0 0-4-4L4 15l-1 6Z"/></svg>';
  return rows.map(row => {
    const canManage = canManageProgrammingWorkout(row);
    const canSelect = (row.isDirect || isProgrammingMemberScope()) && canManage;
    const canEdit = canManage && Boolean(programmingActionStates.get(row.assignment.id)?.can_edit);
    const ownershipClass = !row.isDirect ? 'is-inherited' : canManage ? 'is-direct' : 'is-read-only';
    const title = calendarWorkoutTitle(row.workout.title);
    return `<article class="programming-calendar-workout ${ownershipClass} ${selectedProgrammingAssignmentIds.has(row.assignment.id) ? 'is-selected' : ''}">
      <div class="programming-card-heading ${canSelect ? 'has-selection' : ''}">
        ${canSelect ? `<label class="programming-calendar-select" title="Select workout"><input type="checkbox" data-calendar-assignment="${attr(row.assignment.id)}" aria-label="Select ${attr(row.workout.title)}" ${selectedProgrammingAssignmentIds.has(row.assignment.id) ? 'checked' : ''}/></label>` : ''}
        <button class="programming-card-title" type="button" data-calendar-workout="${attr(row.workout.id)}" data-calendar-workout-assignment="${attr(row.assignment.id)}" title="${attr(row.workout.title)}"><strong>${text(title)}</strong></button>
      </div>
      ${!row.isDirect ? `<small class="programming-card-source">From ${text(row.sourceLabel)}</small>` : ''}
      <div class="programming-card-tools">
        <button class="programming-calendar-card-icon" type="button" data-calendar-workout="${attr(row.workout.id)}" data-calendar-workout-assignment="${attr(row.assignment.id)}" aria-haspopup="dialog" aria-label="Preview ${attr(title)}" title="Preview workout">${eye}</button>
        ${canEdit ? `<button class="programming-calendar-card-icon" type="button" data-calendar-edit="${attr(row.assignment.id)}" aria-label="Edit ${attr(title)}" title="${row.isDirect ? 'Edit workout' : 'Edit shared group occurrence'}">${pencil}</button>` : ''}
      </div>
    </article>`;
  }).join('');
}

function editCalendarWorkout(row) {
  if (!row || !canManageProgrammingWorkout(row) || !programmingActionStates.get(row.assignment.id)?.can_edit) return;
  const params = new URLSearchParams({ template: row.workout.id, editAssignment: row.assignment.id, return: 'coach-programming.html?view=calendar' });
  window.location.href = `coach-workouts.html?${params.toString()}`;
}

function chooseProgrammingCalendarDate(dates, currentDate, today) {
  const monthPrefix = formatProgrammingIsoDate(programmingMonth).slice(0, 7);
  if (currentDate.startsWith(monthPrefix) && dates.some(date => formatProgrammingIsoDate(date) === currentDate)) return currentDate;
  return dates.some(date => formatProgrammingIsoDate(date) === today && today.startsWith(monthPrefix))
    ? today : monthPrefix + '-01';
}

function renderProgrammingCalendar() {
  const grid = document.getElementById("programming-calendar-grid");
  const monthLabel = document.getElementById("programming-month-label");
  const description = document.getElementById("programming-calendar-description");
  const copyMonth = document.getElementById("copy-programming-month");
  if (!grid || !monthLabel || !description || !copyMonth) return;

  const type = document.getElementById("programming-scope-type")?.value || "group";
  const scopeSelect = document.getElementById("programming-scope-id");
  const scopeId = scopeSelect?.value || "";
  const scopeName = scopeSelect?.selectedOptions?.[0]?.textContent || "";
  monthLabel.textContent = programmingMonth.toLocaleDateString(undefined, { month: "long", year: "numeric" });

  if (!scopeId) {
    description.textContent = `Choose a ${type} to view its schedule.`;
    copyMonth.disabled = true;
    grid.innerHTML = `<div class="empty-state">No schedule is available yet.</div>`;
    const agenda = document.getElementById("programming-mobile-day");
    if (agenda) agenda.innerHTML = "";
    updateProgrammingSelectionActions();
    return;
  }

  const assignments = getProgrammingAssignments();
  void refreshProgrammingActionStates(assignments);
  const visibleAssignments = getVisibleMonthAssignments(assignments);
  const copyableMonthAssignments = getCopyableAssignments(visibleAssignments);
  const validAssignmentIds = new Set(getSelectableProgrammingAssignments(assignments).map(row => row.assignment.id));
  selectedProgrammingAssignmentIds = new Set([...selectedProgrammingAssignmentIds].filter(id => validAssignmentIds.has(id)));
  description.textContent = `${scopeName} · ${visibleAssignments.length} workout${visibleAssignments.length === 1 ? "" : "s"} this month`;
  copyMonth.disabled = copyableMonthAssignments.length === 0;

  const dates = getProgrammingMonthDates();
  programmingSelectedDate = chooseProgrammingCalendarDate(dates, programmingSelectedDate, formatProgrammingIsoDate(new Date()));
  grid.innerHTML = dates.map((date, index) => {
    const dateKey = formatProgrammingIsoDate(date);
    const dayAssignments = assignments.filter(row => row.assignment.assigned_date === dateKey);
    const isToday = dateKey === formatProgrammingIsoDate(new Date());
    const isOutsideMonth = date.getMonth() !== programmingMonth.getMonth();
    const weekEnd = addProgrammingDays(date, 6);
    const weekCopyable = index % 7 === 0
      ? getCopyableAssignments(assignments).filter(row => row.assignment.assigned_date >= dateKey && row.assignment.assigned_date <= formatProgrammingIsoDate(weekEnd))
      : [];
    return `
      <article class="programming-calendar-day ${isToday ? "is-today" : ""} ${isOutsideMonth ? "is-outside-month" : ""}">
        <header>
          <button class="programming-mobile-date" type="button" data-programming-date="${dateKey}" aria-pressed="${dateKey === programmingSelectedDate}" aria-label="${window.RipCityUI.attr(`${formatDisplayDate(dateKey)}: ${dayAssignments.length} workout${dayAssignments.length === 1 ? '' : 's'}`)}"><span>${date.getDate()}</span>${dayAssignments.length ? `<small>${dayAssignments.length}</small>` : ''}</button>
          <strong>${date.getDate()}</strong>
          ${index % 7 === 0 && weekCopyable.length ? `<button type="button" data-copy-calendar-week="${dateKey}" title="Copy this week">Copy week</button>` : ""}
        </header>
        <div class="programming-calendar-day-workouts">
          ${dayAssignments.length ? renderProgrammingCalendarWorkouts(dayAssignments) : `<span class="programming-calendar-empty-day">No workout</span>`}
        </div>
      </article>
    `;
  }).join("");

  const agenda = document.getElementById("programming-mobile-day");
  if (agenda) {
    const selectedRows = assignments.filter(row => row.assignment.assigned_date === programmingSelectedDate);
    const weekStart = getProgrammingWeekStart(parseProgrammingDate(programmingSelectedDate));
    const weekKey = formatProgrammingIsoDate(weekStart);
    const weekEnd = formatProgrammingIsoDate(addProgrammingDays(weekStart, 6));
    const canCopyWeek = getCopyableAssignments(assignments).some(row => row.assignment.assigned_date >= weekKey && row.assignment.assigned_date <= weekEnd);
    agenda.innerHTML = `<header><h4>${window.RipCityUI.text(formatDisplayDate(programmingSelectedDate))}</h4>${canCopyWeek ? `<button class="outline-btn small-inline-btn" type="button" data-copy-calendar-week="${weekKey}">Copy week</button>` : ''}</header><div class="programming-mobile-workouts">${selectedRows.length ? renderProgrammingCalendarWorkouts(selectedRows) : '<p>No workouts on this date.</p>'}</div>`;
  }
  grid.querySelectorAll('[data-programming-date]').forEach(button => {
    button.addEventListener('click', () => {
      programmingSelectedDate = button.dataset.programmingDate;
      if (!programmingSelectedDate.startsWith(formatProgrammingIsoDate(programmingMonth).slice(0, 7))) programmingMonth = getProgrammingMonthStart(parseProgrammingDate(programmingSelectedDate));
      renderProgrammingCalendar();
      document.querySelector(`[data-programming-date="${programmingSelectedDate}"]`)?.focus({ preventScroll: true });
    });
  });
  const calendarRoots = [grid, agenda].filter(Boolean);
  calendarRoots.flatMap(root => [...root.querySelectorAll("[data-calendar-workout]")]).forEach(button => {
    button.addEventListener("click", () => {
      const row = getProgrammingAssignments().find(row => row.assignment.id === button.dataset.calendarWorkoutAssignment);
      openCalendarWorkoutPreview(row, button);
    });
  });
  calendarRoots.flatMap(root => [...root.querySelectorAll('[data-calendar-edit]')]).forEach(button => {
    button.addEventListener('click', () => editCalendarWorkout(getProgrammingAssignments().find(row => row.assignment.id === button.dataset.calendarEdit)));
  });
  calendarRoots.flatMap(root => [...root.querySelectorAll("[data-calendar-assignment]")]).forEach(input => {
    input.addEventListener("change", () => {
      if (input.checked) selectedProgrammingAssignmentIds.add(input.dataset.calendarAssignment);
      else selectedProgrammingAssignmentIds.delete(input.dataset.calendarAssignment);
      calendarRoots.forEach(root => root.querySelectorAll('[data-calendar-assignment]').forEach(other => {
        if (other.dataset.calendarAssignment !== input.dataset.calendarAssignment) return;
        other.checked = input.checked;
        other.closest('.programming-calendar-workout')?.classList.toggle('is-selected', input.checked);
      }));
      updateProgrammingSelectionActions();
    });
  });
  calendarRoots.flatMap(root => [...root.querySelectorAll("[data-copy-calendar-week]")]).forEach(button => {
    button.addEventListener("click", () => prepareProgrammingWeekCopy(button.dataset.copyCalendarWeek));
  });
  updateProgrammingSelectionActions();
}

function selectProgrammingAssignments(rows) {
  selectedProgrammingAssignmentIds = new Set(getCopyableAssignments(rows).map(row => row.assignment.id));
  renderProgrammingCalendar();
}

function clearProgrammingSelection() {
  selectedProgrammingAssignmentIds.clear();
  closeProgrammingCopy();
  closeProgrammingWorkoutActions();
  renderProgrammingCalendar();
}

function prepareProgrammingWeekCopy(sourceWeekValue) {
  const sourceWeek = parseProgrammingDate(sourceWeekValue);
  const endValue = formatProgrammingIsoDate(addProgrammingDays(sourceWeek, 6));
  const rows = getCopyableAssignments().filter(row => row.assignment.assigned_date >= sourceWeekValue && row.assignment.assigned_date <= endValue);
  if (!rows.length) return showWorkoutMessage("No directly assigned workouts were found in that week.", true);
  selectProgrammingAssignments(rows);
  openProgrammingCopy(sourceWeek, addProgrammingDays(sourceWeek, 7), "week");
}

function prepareProgrammingMonthCopy() {
  const rows = getCopyableAssignments(getVisibleMonthAssignments());
  if (!rows.length) return showWorkoutMessage("No directly assigned workouts were found in this month.", true);
  selectProgrammingAssignments(rows);
  openProgrammingCopy(programmingMonth, addProgrammingMonths(programmingMonth, 1), "month");
}

function prepareSelectedProgrammingCopy() {
  const rows = getCopyableAssignments().filter(row => selectedProgrammingAssignmentIds.has(row.assignment.id));
  if (!rows.length) return showWorkoutMessage("Select one or more directly assigned workouts first.", true);
  const earliest = rows.reduce((minimum, row) => row.assignment.assigned_date < minimum ? row.assignment.assigned_date : minimum, rows[0].assignment.assigned_date);
  const source = parseProgrammingDate(earliest);
  openProgrammingCopy(source, addProgrammingDays(source, 7), "selection");
}

function openProgrammingCopy(sourceStart, suggestedDestination, mode) {
  const form = document.getElementById("programming-copy-form");
  const help = document.getElementById("programming-copy-help");
  if (!form || !help) return;
  programmingCopySourceStart = sourceStart;
  programmingCopyDestinations = [{
    key: `destination-${Date.now()}`,
    target_type: document.getElementById("programming-scope-type")?.value || "group",
    target_id: document.getElementById("programming-scope-id")?.value || "",
    destination_start: formatProgrammingIsoDate(suggestedDestination)
  }];
  help.textContent = `${selectedProgrammingAssignmentIds.size} workout${selectedProgrammingAssignmentIds.size === 1 ? "" : "s"} selected from this ${mode}. Add any groups, members, weeks, or months that should receive independent copies.`;
  renderProgrammingCopyDestinations();
  form.classList.remove("hidden");
  form.scrollIntoView({ behavior: "smooth", block: "nearest" });
}

function closeProgrammingCopy() {
  programmingCopySourceStart = null;
  programmingCopyDestinations = [];
  document.getElementById("programming-copy-form")?.classList.add("hidden");
}

function getProgrammingDestinationOptions(type, selectedId = "") {
  const options = type === "group"
    ? availableGroups.map(group => ({ id: group.id, label: group.name }))
    : availableMembers.map(member => ({ id: member.memberProfileId, label: `${member.name} · ${getMemberGroupNames(member.memberProfileId).join(", ") || "No group"}` }));
  return options.map(option => `<option value="${window.RipCityUI.attr(option.id)}" ${option.id === selectedId ? "selected" : ""}>${window.RipCityUI.text(option.label)}</option>`).join("");
}

function addProgrammingDestination() {
  const last = programmingCopyDestinations.at(-1);
  const nextDate = last?.destination_start ? formatProgrammingIsoDate(addProgrammingMonths(parseProgrammingDate(last.destination_start), 1)) : formatProgrammingIsoDate(programmingMonth);
  programmingCopyDestinations.push({
    key: `destination-${Date.now()}-${Math.random().toString(16).slice(2)}`,
    target_type: last?.target_type || "group",
    target_id: last?.target_id || availableGroups[0]?.id || "",
    destination_start: nextDate
  });
  renderProgrammingCopyDestinations();
}

function getSelectedProgrammingRows() {
  return getCopyableAssignments().filter(row => selectedProgrammingAssignmentIds.has(row.assignment.id));
}

function getProgrammingCopyPreview() {
  const selectedRows = getSelectedProgrammingRows();
  const existingRows = recentWorkoutRows.flatMap(workout => (workout.workout_assignments || []).filter(assignment => !assignment.calendar_removed_at).map(assignment => ({ workout, assignment })));
  const plannedKeys = new Map();
  const rows = programmingCopyDestinations.flatMap(destination => selectedRows.map(row => {
    const dayOffset = Math.round((parseProgrammingDate(row.assignment.assigned_date) - programmingCopySourceStart) / 86400000);
    const assignedDate = formatProgrammingIsoDate(addProgrammingDays(parseProgrammingDate(destination.destination_start), dayOffset));
    const target = destination.target_type === "group"
      ? availableGroups.find(group => group.id === destination.target_id)?.name
      : availableMembers.find(member => member.memberProfileId === destination.target_id)?.name;
    const existingConflict = existingRows.some(existing => existing.assignment.assigned_date === assignedDate
      && existing.assignment.target_type === destination.target_type
      && (destination.target_type === "group"
        ? existing.assignment.target_group_id === destination.target_id
        : existing.assignment.target_member_profile_id === destination.target_id));
    const plannedKey = `${destination.target_type}:${destination.target_id}:${assignedDate}`;
    plannedKeys.set(plannedKey, (plannedKeys.get(plannedKey) || 0) + 1);
    return { destination, workout: row.workout, assignedDate, target: target || "Choose a roster", existingConflict, plannedKey };
  }));
  return rows.map(row => ({
    ...row,
    duplicateConflict: (plannedKeys.get(row.plannedKey) || 0) > 1,
    conflict: row.existingConflict || (plannedKeys.get(row.plannedKey) || 0) > 1
  }));
}

function renderProgrammingCopyDestinations() {
  const list = document.getElementById("programming-copy-destinations");
  const preview = document.getElementById("programming-copy-preview");
  const confirm = document.getElementById("confirm-copy-programming");
  if (!list || !preview || !confirm) return;
  list.innerHTML = programmingCopyDestinations.map((destination, index) => `
    <article class="programming-copy-destination" data-copy-destination="${window.RipCityUI.attr(destination.key)}">
      <strong>Destination ${index + 1}</strong>
      <label>Roster Type<select data-copy-destination-field="target_type"><option value="group" ${destination.target_type === "group" ? "selected" : ""}>Group</option><option value="member" ${destination.target_type === "member" ? "selected" : ""}>Individual member</option></select></label>
      <label>Roster<select data-copy-destination-field="target_id">${getProgrammingDestinationOptions(destination.target_type, destination.target_id)}</select></label>
      <label>Paste Starting<input type="date" data-copy-destination-field="destination_start" value="${window.RipCityUI.attr(destination.destination_start)}" /></label>
      <button class="outline-btn small-inline-btn danger-outline-btn" type="button" data-remove-copy-destination ${programmingCopyDestinations.length === 1 ? "disabled" : ""}>Remove</button>
    </article>
  `).join("");
  list.querySelectorAll("[data-copy-destination]").forEach(row => {
    const destination = programmingCopyDestinations.find(item => item.key === row.dataset.copyDestination);
    row.querySelectorAll("[data-copy-destination-field]").forEach(field => field.addEventListener("change", () => {
      destination[field.dataset.copyDestinationField] = field.value;
      if (field.dataset.copyDestinationField === "target_type") {
        destination.target_id = field.value === "group" ? availableGroups[0]?.id || "" : availableMembers[0]?.memberProfileId || "";
      }
      renderProgrammingCopyDestinations();
    }));
    row.querySelector("[data-remove-copy-destination]")?.addEventListener("click", () => {
      programmingCopyDestinations = programmingCopyDestinations.filter(item => item.key !== destination.key);
      renderProgrammingCopyDestinations();
    });
  });
  const rows = getProgrammingCopyPreview();
  const conflicts = rows.filter(row => row.conflict).length;
  preview.innerHTML = `
    <div class="programming-copy-preview-summary"><strong>${rows.length} workout assignment${rows.length === 1 ? "" : "s"} will be created</strong><span class="${conflicts ? "has-conflict" : ""}">${conflicts ? `${conflicts} conflict${conflicts === 1 ? "" : "s"} must be resolved` : "No schedule conflicts"}</span></div>
    <div class="programming-copy-preview-list">${rows.map(row => `<span class="${row.conflict ? "has-conflict" : ""}"><strong>${window.RipCityUI.text(row.workout.title)}</strong> → ${window.RipCityUI.text(row.target)} · ${window.RipCityUI.text(formatDisplayDate(row.assignedDate))}${row.existingConflict ? " · already has a workout" : row.duplicateConflict ? " · duplicated in this copy plan" : ""}</span>`).join("")}</div>`;
  confirm.disabled = !rows.length || conflicts > 0 || programmingCopyDestinations.some(destination => !destination.target_id || !destination.destination_start);
}

async function copyProgrammingAssignments() {
  if (!selectedProgrammingAssignmentIds.size || !programmingCopySourceStart || !programmingCopyDestinations.length) {
    return showWorkoutMessage("Choose workouts and at least one destination.", true);
  }

  const sourceValue = formatProgrammingIsoDate(programmingCopySourceStart);
  const previewRows = getProgrammingCopyPreview();
  if (previewRows.some(row => row.conflict)) return showWorkoutMessage("Resolve the destination conflicts before copying.", true);
  if (!window.confirm(`Create ${previewRows.length} independent workout assignment${previewRows.length === 1 ? "" : "s"} across ${programmingCopyDestinations.length} destination${programmingCopyDestinations.length === 1 ? "" : "s"}?`)) return;

  const button = document.getElementById("confirm-copy-programming");
  button.disabled = true;
  button.textContent = "Copying...";
  try {
    const firstDestinationStart = programmingCopyDestinations[0]?.destination_start || sourceValue;
    const { data, error } = await db.rpc("copy_workout_programming_assignments", {
      check_assignment_ids: getCopyableAssignments().filter(row => selectedProgrammingAssignmentIds.has(row.assignment.id)).map(row => row.assignment.id),
      check_source_start: sourceValue,
      check_destinations: programmingCopyDestinations.map(({ target_type, target_id, destination_start }) => ({ target_type, target_id, destination_start }))
    });
    if (error) throw error;
    closeProgrammingCopy();
    selectedProgrammingAssignmentIds.clear();
    await loadRecentWorkouts();
    programmingMonth = getProgrammingMonthStart(parseProgrammingDate(firstDestinationStart));
    renderProgrammingCalendar();
    const copiedCount = Number(data?.copied_count || 0);
    showWorkoutMessage(`${copiedCount} workout assignment${copiedCount === 1 ? "" : "s"} copied to the schedule.`);
  } catch (error) {
    console.error(error);
    showWorkoutMessage(error.message || "Could not copy the selected programming.", true);
  } finally {
    button.disabled = false;
    button.textContent = "Confirm Copy";
  }
}

function createProgramFromProgrammingSelection() {
  const rows = getSelectedProgrammingRows().sort((a, b) => a.assignment.assigned_date.localeCompare(b.assignment.assigned_date));
  if (!rows.length) return showWorkoutMessage("Select one or more directly assigned workouts first.", true);
  const sourceStart = getProgrammingWeekStart(parseProgrammingDate(rows[0].assignment.assigned_date));
  const lastDate = parseProgrammingDate(rows.at(-1).assignment.assigned_date);
  const durationWeeks = Math.round((getProgrammingWeekStart(lastDate) - sourceStart) / (7 * 86400000)) + 1;
  const scopeName = document.getElementById("programming-scope-id")?.selectedOptions?.[0]?.textContent?.split(" · ")[0] || "New";
  const items = rows.map((row, index) => {
    const date = parseProgrammingDate(row.assignment.assigned_date);
    return {
      source_workout_id: row.workout.id,
      week_number: Math.round((getProgrammingWeekStart(date) - sourceStart) / (7 * 86400000)) + 1,
      day_of_week: date.getDay() === 0 ? 7 : date.getDay(),
      item_order: index
    };
  });
  setProgrammingView("programs");
  openProgramBuilder(null, { name: `${scopeName} Program`, durationWeeks, items });
}

function openProgrammingWorkoutActions() {
  const panel = document.getElementById("programming-workout-actions");
  const description = document.getElementById("programming-workout-actions-description");
  const reason = document.getElementById("programming-workout-actions-reason");
  const unassignButton = document.getElementById("unassign-programming-workout");
  const deleteButton = document.getElementById("delete-programming-workout");
  if (!panel || !description || !reason || !unassignButton || !deleteButton || !activeProgrammingWorkoutRow) return;

  const row = activeProgrammingWorkoutRow;
  const state = programmingActionStates.get(row.assignment.id);
  document.getElementById('programming-workout-actions-title').textContent = '1 workout selected';
  description.textContent = '';

  const canManage = canManageProgrammingWorkout(row);
  const canUnassign = canManage && (isProgrammingMemberScope() || (Boolean(state?.can_unassign) && row.isDirect));
  const canDelete = canManage && Boolean(state?.can_delete_workout) && row.isDirect;
  unassignButton.classList.toggle("hidden", !canUnassign);
  unassignButton.textContent = "Unassign";
  unassignButton.title = isProgrammingMemberScope() ? "Unassign from this member only" : "Unassign this occurrence";
  deleteButton.classList.toggle("hidden", !canDelete);

  if (!canManage) {
    reason.textContent = "Read-only. Only its creator or a facility admin can manage it.";
  } else if (isProgrammingMemberScope()) {
    reason.textContent = row.isDirect ? "" : "Group or facility session: unassign for this member only. Copying requires direct assignments.";
  } else if (state?.is_program_linked) {
    reason.textContent = "Part of a program. Manage shared sessions in Programs.";
  } else if (!row.isDirect) {
    reason.textContent = `This workout is inherited from ${row.sourceLabel}. Editing it changes that group occurrence; switch to the group calendar to unassign it.`;
  } else if (state?.is_started) {
    reason.textContent = "Started workout: editing and group removal are protected.";
  } else if (!canDelete) {
    reason.textContent = "";
  } else {
    reason.textContent = "";
  }
  panel.classList.remove("hidden");
}

function closeProgrammingWorkoutActions() {
  const preview = document.getElementById('calendar-workout-preview');
  if (preview?.open) preview.close();
  activeProgrammingWorkoutRow = null;
  document.getElementById("programming-workout-actions")?.classList.add("hidden");
}

async function removeProgrammingWorkout(deleteWorkout) {
  if (!deleteWorkout && isProgrammingMemberScope() && activeProgrammingWorkoutRow && canManageProgrammingWorkout(activeProgrammingWorkoutRow)) {
    try { await unassignProgrammingMemberRows([activeProgrammingWorkoutRow]); }
    catch (error) { showWorkoutMessage(error.message || "Could not unassign this member’s workout.", true); }
    return;
  }
  if (!activeProgrammingWorkoutRow?.isDirect) return;
  const state = programmingActionStates.get(activeProgrammingWorkoutRow.assignment.id);
  if (deleteWorkout && !state?.can_delete_workout) {
    return showWorkoutMessage("This workout is still used elsewhere and cannot be deleted.", true);
  }
  if (!deleteWorkout && !state?.can_unassign) {
    return showWorkoutMessage("This occurrence is protected and cannot be unassigned here.", true);
  }
  const verb = deleteWorkout ? "delete this workout and its assignment" : "unassign this workout";
  if (!window.confirm(`Are you sure you want to ${verb}? Started workouts and linked program workouts are protected.`)) return;
  try {
    const { error } = await db.rpc("remove_workout_programming_assignment", {
      check_assignment_id: activeProgrammingWorkoutRow.assignment.id,
      check_delete_workout: deleteWorkout
    });
    if (error) throw error;
    closeProgrammingWorkoutActions();
    programmingActionStateKey = "";
    await loadRecentWorkouts();
    renderProgrammingCalendar();
    showWorkoutMessage(deleteWorkout ? "Workout deleted from the calendar." : "Workout unassigned from the calendar.");
  } catch (error) {
    console.error(error);
    showWorkoutMessage(error.message || "Could not change this calendar workout.", true);
  }
}

async function unassignSelectedProgrammingWorkouts() {
  const selectedRows = getSelectableProgrammingAssignments().filter(row => selectedProgrammingAssignmentIds.has(row.assignment.id));
  if (!selectedRows.length) return showWorkoutMessage("Select one or more directly assigned workouts first.", true);

  if (isProgrammingMemberScope()) {
    const button = document.getElementById("unassign-programming-selected");
    button.disabled = true;
    try { await unassignProgrammingMemberRows(selectedRows); }
    catch (error) { showWorkoutMessage(error.message || "Could not unassign the selected member workouts.", true); }
    finally { button.disabled = false; }
    return;
  }
  const removableRows = selectedRows.filter(row => programmingActionStates.get(row.assignment.id)?.can_unassign);
  const blockedCount = selectedRows.length - removableRows.length;
  if (blockedCount) {
    return showWorkoutMessage(`${blockedCount} selected workout${blockedCount === 1 ? " is" : "s are"} protected because a member started it or it belongs to a program.`, true);
  }
  if (!window.confirm(`Unassign ${removableRows.length} selected workout${removableRows.length === 1 ? "" : "s"}? The workout templates will remain available.`)) return;

  const button = document.getElementById("unassign-programming-selected");
  button.disabled = true;
  button.textContent = "Unassigning...";
  try {
    const { data, error } = await db.rpc("remove_workout_programming_assignments", {
      check_assignment_ids: removableRows.map(row => row.assignment.id)
    });
    if (error) throw error;
    selectedProgrammingAssignmentIds.clear();
    programmingActionStateKey = "";
    await loadRecentWorkouts();
    renderProgrammingCalendar();
    const removedCount = Number(data?.removed_count || removableRows.length);
    showWorkoutMessage(`${removedCount} workout assignment${removedCount === 1 ? "" : "s"} removed from the calendar.`);
  } catch (error) {
    console.error(error);
    showWorkoutMessage(error.message || "Could not unassign the selected workouts.", true);
  } finally {
    updateProgrammingSelectionActions();
  }
}

function moveProgrammingMonth(offset) {
  programmingMonth = addProgrammingMonths(programmingMonth, offset);
  saveProgrammingPreferences();
  selectedProgrammingAssignmentIds.clear();
  closeProgrammingCopy();
  renderProgrammingCalendar();
}

function initProgrammingCalendar() {
  const preferences = getProgrammingPreferences();
  restoreProgrammingMonth(preferences.month);
  document.querySelectorAll("[data-programming-view]").forEach(button => {
    button.addEventListener("click", () => {
      setProgrammingView(button.dataset.programmingView);
      saveProgrammingPreferences();
    });
  });
  setProgrammingView(new URLSearchParams(window.location.search).get("view") || preferences.view || "calendar", {
    updateUrl: false
  });
  const scopeType = document.getElementById("programming-scope-type");
  if (scopeType && ["group", "member"].includes(preferences.scopeType)) scopeType.value = preferences.scopeType;
  scopeType?.addEventListener("change", () => {
    renderProgrammingScopeOptions();
    saveProgrammingPreferences();
  });
  document.getElementById("programming-scope-id")?.addEventListener("change", () => {
    saveProgrammingPreferences();
    clearProgrammingSelection();
  });
  document.getElementById("programming-previous-month")?.addEventListener("click", () => moveProgrammingMonth(-1));
  document.getElementById("programming-next-month")?.addEventListener("click", () => moveProgrammingMonth(1));
  document.getElementById("programming-current-month")?.addEventListener("click", () => {
    programmingMonth = getProgrammingMonthStart(new Date());
    saveProgrammingPreferences();
    selectedProgrammingAssignmentIds.clear();
    closeProgrammingCopy();
    renderProgrammingCalendar();
  });
  document.getElementById("copy-programming-month")?.addEventListener("click", prepareProgrammingMonthCopy);
  document.getElementById("copy-programming-selected")?.addEventListener("click", prepareSelectedProgrammingCopy);
  document.getElementById("unassign-programming-selected")?.addEventListener("click", unassignSelectedProgrammingWorkouts);
  document.getElementById("create-program-from-selection")?.addEventListener("click", createProgramFromProgrammingSelection);
  document.getElementById("clear-programming-selection")?.addEventListener("click", clearProgrammingSelection);
  document.getElementById("cancel-copy-programming")?.addEventListener("click", closeProgrammingCopy);
  document.getElementById("add-programming-destination")?.addEventListener("click", addProgrammingDestination);
  document.getElementById("confirm-copy-programming")?.addEventListener("click", copyProgrammingAssignments);
  document.getElementById("unassign-programming-workout")?.addEventListener("click", () => removeProgrammingWorkout(false));
  document.getElementById("delete-programming-workout")?.addEventListener("click", () => removeProgrammingWorkout(true));
}

function renderCalendarWorkoutPrescription(workout) {
  const text = window.RipCityUI.text;
  const blocks = [...(workout.workout_blocks || [])].sort((a,b) => a.block_order - b.block_order);
  return `<div class="calendar-workout-prescription">${workout.description ? `<details class="calendar-preview-notes"><summary>Workout notes</summary><p>${text(workout.description)}</p></details>` : ''}${blocks.map((block,index) => {
    const exercises = [...(block.workout_exercises || [])].sort((a,b) => a.exercise_order - b.exercise_order);
    const rounds = Number(block.checklist_rounds || 1);
    return `<details ${index === 0 ? 'open' : ''}><summary>${text(block.name)}<small>${block.completion_mode === 'checklist' ? `Checklist · ${rounds} ${rounds === 1 ? 'round' : 'rounds'} · ` : ''}${exercises.length} exercise${exercises.length === 1 ? '' : 's'}</small></summary><ul>${exercises.map(exercise => `<li><strong>${text(exercise.name)}</strong><span>${block.completion_mode === 'checklist' ? '' : `${Number(exercise.sets || 1)} × `}${text(exercise.reps || 'Complete')}${exercise.is_unilateral ? ' each side' : ''}${exercise.tempo ? ` · Tempo ${text(exercise.tempo)}` : ''}${exercise.rest_time ? ` · Rest ${text(exercise.rest_time)}` : ''}</span>${exercise.coach_note ? `<p>${text(exercise.coach_note)}</p>` : ''}</li>`).join('') || '<li>No exercises.</li>'}</ul></details>`;
  }).join('') || '<p>No blocks in this workout yet.</p>'}</div>`;
}

function openCalendarWorkoutPreview(row, trigger) {
  if (!row?.workout) return;
  let dialog = document.getElementById('calendar-workout-preview');
  if (!dialog) {
    dialog = document.createElement('dialog');
    dialog.id = 'calendar-workout-preview';
    dialog.className = 'calendar-workout-preview-dialog';
    dialog.setAttribute('aria-labelledby', 'calendar-workout-preview-title');
    document.body.append(dialog);
    dialog.addEventListener('click', event => {
      if (event.target !== dialog) return;
      const bounds = dialog.getBoundingClientRect();
      if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) dialog.close();
    });
    dialog.addEventListener('close', () => {
      document.body.classList.remove('has-calendar-workout-preview');
      if (dialog.previewTrigger?.isConnected) dialog.previewTrigger.focus({ preventScroll: true });
    });
  }
  dialog.previewTrigger = trigger;
  const text = window.RipCityUI.text;
  dialog.innerHTML = `<div class="calendar-preview-heading"><div><p class="eyebrow">WORKOUT PREVIEW</p><h3 id="calendar-workout-preview-title">${text(row.workout.title)}</h3><p>${text(formatDisplayDate(row.assignment.assigned_date))}${row.workout.estimated_minutes ? ` · ${text(row.workout.estimated_minutes)} min` : ''}</p></div><button class="outline-btn" type="button" data-close-calendar-preview aria-label="Close workout preview" autofocus>Close ×</button></div>${renderCalendarWorkoutPrescription(row.workout)}`;
  dialog.querySelector('[data-close-calendar-preview]').addEventListener('click', () => dialog.close());
  if (!dialog.open) dialog.showModal();
  document.body.classList.add('has-calendar-workout-preview');
}
