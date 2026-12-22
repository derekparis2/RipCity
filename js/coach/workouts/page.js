function getSafeProgrammingReturnUrl(value, fallback = "coach-programming.html") {
  try {
    const url = new URL(value || fallback, window.location.href);
    const expected = new URL("coach-programming.html", window.location.href);
    if (url.origin !== expected.origin || url.pathname !== expected.pathname) return fallback;
    return `coach-programming.html${url.search}${url.hash}`;
  } catch {
    return fallback;
  }
}

// =====================================================
// COACH WORKOUTS PAGE CONTROLLER
// =====================================================
// Coordinates authentication, module initialization, and the complete workout
// save workflow.

// ----------------------------
// Save workout
// ----------------------------

function clearWorkoutValidationErrors() {
  document.querySelectorAll("#workout-form [aria-invalid='true']").forEach(element => {
    element.removeAttribute("aria-invalid");
  });
}

function showWorkoutValidationError(message, element) {
  showWorkoutMessage(message, true);
  element?.setAttribute("aria-invalid", "true");
  element?.focus();
}

function getWorkoutValidationError({ shouldAssign, title, minutes, targetType, groupIds, memberProfileId, assignedDate }) {
  if (!title) {
    return {
      message: "Add a workout title before saving.",
      element: document.getElementById("workout-title")
    };
  }

  if (minutes && Number(minutes) <= 0) {
    return {
      message: "Estimated minutes must be greater than zero.",
      element: document.getElementById("workout-minutes")
    };
  }

  const blockCards = Array.from(document.querySelectorAll("[data-block-card]"));
  if (!blockCards.length) {
    return {
      message: "Add at least one workout block before saving.",
      element: document.getElementById("add-block-btn")
    };
  }

  for (const blockCard of blockCards) {
    const blockName = blockCard.querySelector(".block-name");
    if (!blockName?.value.trim()) {
      return { message: "Every workout block needs a name.", element: blockName };
    }

    const exerciseCards = Array.from(blockCard.querySelectorAll("[data-exercise-card]"));
    const namedExercises = exerciseCards.filter(card => card.querySelector(".exercise-name")?.value.trim());
    if (!namedExercises.length) {
      return {
        message: `Add at least one exercise to ${blockName.value.trim()}.`,
        element: exerciseCards[0]?.querySelector(".exercise-name") || blockName
      };
    }

    const emptyExercise = exerciseCards.find(card => !card.querySelector(".exercise-name")?.value.trim());
    if (emptyExercise) {
      return {
        message: `Name or remove the empty exercise in ${blockName.value.trim()}.`,
        element: emptyExercise.querySelector(".exercise-name")
      };
    }
  }

  if (!shouldAssign) return null;

  if (!assignedDate) {
    return {
      message: "Choose an assigned date before creating the assignment.",
      element: document.getElementById("workout-date")
    };
  }

  if (targetType === "group" && !groupIds.length) {
    return {
      message: "Choose at least one group for this assignment.",
      element: document.querySelector("#workout-group input")
    };
  }

  if (targetType === "member" && !memberProfileId) {
    return {
      message: "Choose a member for this assignment.",
      element: document.getElementById("workout-member")
    };
  }

  return null;
}

async function saveWorkout(event) {
  event.preventDefault();

  if (workoutSaveInProgress) return;

  updateAssignmentControls();

  const submitButton = event.submitter;
    const occurrenceEdit = Boolean(editingProgrammingAssignmentId);
    const programItemEdit = Boolean(editingProgramItemId);
    const isolatedEdit = occurrenceEdit || programItemEdit;
    const shouldAssign = occurrenceEdit || (!programItemEdit && submitButton?.value !== "draft");
  const submitButtons = Array.from(document.querySelectorAll("#workout-form button[type='submit']"));
  const originalSubmitLabels = new Map(submitButtons.map(button => [button, button.textContent]));
  let workoutId = null;
  let createdTemplateIds = [];

  try {
    clearWorkoutValidationErrors();

    const title = getInputValue("workout-title");
    const focus = getInputValue("workout-focus");
    const description = getInputValue("workout-description");
    const minutes = getInputValue("workout-minutes");
    const targetType = getInputValue("workout-target-type") || "group";
    const groupIds = getSelectedValues("workout-group");
    const memberProfileId = getInputValue("workout-member");
    const assignedDates = getWorkoutAssignedDates();
    const assignedDate = assignedDates[0] || "";

    const validationError = getWorkoutValidationError({
      shouldAssign: shouldAssign && !occurrenceEdit,
      title,
      minutes,
      targetType,
      groupIds,
      memberProfileId,
      assignedDate
    });

    if (validationError) {
      showWorkoutValidationError(validationError.message, validationError.element);
      return;
    }

    const blocks = getBlockFormData();

    if (!blocks.length) {
      showWorkoutMessage("Add at least one block with at least one exercise.", true);
      return;
    }

    if (occurrenceEdit && !window.confirm("Save these changes to this calendar occurrence? Other dates and assignments will not change.")) {
      showWorkoutMessage("Workout changes cancelled.");
      return;
    }

    if (programItemEdit && !window.confirm("Save these changes to this program slot? The reusable workout and unrelated assignments will not change.")) {
      showWorkoutMessage("Program workout changes cancelled.");
      return;
    }

    if (!occurrenceEdit && shouldAssign && !confirmWorkoutCreate({ title, targetType, groupIds, memberProfileId, assignedDate, assignedDates })) {
      showWorkoutMessage("Workout creation cancelled.");
      return;
    }

    workoutSaveInProgress = true;
    submitButtons.forEach(button => {
      button.disabled = true;
    });

    if (submitButton) {
      submitButton.textContent = isolatedEdit ? "Saving Changes..." : shouldAssign ? "Creating & Assigning..." : "Saving Draft...";
    }

    showWorkoutMessage(programItemEdit ? "Saving changes to this program slot..." : occurrenceEdit ? "Saving changes to this occurrence..." : shouldAssign ? "Creating and assigning workout..." : "Saving workout draft...");

    if (!occurrenceEdit && shouldAssign) {
      const proposed = buildAssignmentRows({ workoutId: "pending", targetType, groupIds, memberProfileId, assignedDate, assignedDates });
      if (!await confirmWorkoutAssignmentConflicts(proposed)) {
        showWorkoutMessage("Assignment cancelled. Your workout edits are still here.");
        return;
      }
    }

    // Only sync custom exercises after any assignment confirmation so canceling
    // the workflow never writes an exercise template by itself.
    const librarySync = await ensureWorkoutExercisesAreInLibrary(blocks);
    createdTemplateIds = librarySync.createdTemplateIds;

    workoutId = createClientId();
    const searchParams = new URLSearchParams(window.location.search);
    const sourceTemplateId = searchParams.get("template");
    const sourceTemplate = recentWorkoutRows.find(row => row.id === sourceTemplateId);

    // Save order matters: workout -> blocks -> exercises -> assignment.
    // This preserves the relationships expected by member-dashboard/workout-session.
    // IDs are generated client-side so the flow does not rely on INSERT ... RETURNING,
    // which is more fragile under strict RLS policies.
    const { error: workoutError } = await db
      .from("workouts")
      .insert({
        id: workoutId,
        facility_id: workoutCoachAccess.membership.facility_id,
        title,
        focus: focus || null,
        description: description || null,
        estimated_minutes: minutes ? Number(minutes) : null,
        created_by: workoutCoachAccess.profile.id,
        workout_kind: programItemEdit ? "program_item" : occurrenceEdit ? "assignment_snapshot" : "saved",
        source_workout_id: programItemEdit || occurrenceEdit ? (sourceTemplate?.source_workout_id || sourceTemplateId) : null
      });

    if (workoutError) throw workoutError;

    const blockRows = blocks.map(block => ({
        id: createClientId(),
        workout_id: workoutId,
        name: block.name,
        completion_mode: block.completion_mode,
        checklist_rounds: block.checklist_rounds,
        block_order: block.block_order
    }));
    
    const { error: blockError } = await db
        .from("workout_blocks")
        .insert(blockRows);
    
    if (blockError) throw blockError;
    
    const exerciseRows = [];
    
    blocks.forEach(originalBlock => {
        const createdBlock = blockRows.find(
        block => block.block_order === originalBlock.block_order
        );
    
        originalBlock.exercises.forEach(exercise => {
        const exerciseRow = {
            workout_id: workoutId,
            block_id: createdBlock.id,
            name: exercise.name,
            description: exercise.description,
            sets: exercise.sets,
            reps: exercise.reps,
            tempo: exercise.tempo,
            rest_time: exercise.rest_time,
            input_type: exercise.input_type,
            is_unilateral: exercise.is_unilateral,
            video_url: exercise.video_url,
            coach_note: exercise.coach_note,
            exercise_order: exercise.exercise_order
        };

        if (exercise.exercise_template_id && exerciseLibraryAvailable) {
            exerciseRow.exercise_template_id = exercise.exercise_template_id;
        }

        exerciseRows.push(exerciseRow);
        });
    });
    
    const { error: exerciseError } = await db
        .from("workout_exercises")
        .insert(exerciseRows);
    
    if (exerciseError) throw exerciseError;

    if (occurrenceEdit) {
      const { error: replacementError } = await db.rpc("replace_workout_programming_assignment", {
        check_assignment_id: editingProgrammingAssignmentId,
        replacement_workout_id: workoutId
      });
      if (replacementError) throw replacementError;
      showWorkoutMessage(`Changes to "${title}" were saved for this occurrence only.`);
    } else if (programItemEdit) {
      const { error: replacementError } = await db.rpc("replace_workout_program_item_source", {
        check_program_item_id: editingProgramItemId,
        replacement_workout_id: workoutId
      });
      if (replacementError) throw replacementError;
      showWorkoutMessage(`Changes to "${title}" were saved for this program slot.`);
    } else if (shouldAssign) {
      const assignmentRows = buildAssignmentRows({
        workoutId,
        targetType,
        groupIds,
        memberProfileId,
        assignedDates
      });

      const { error: assignmentError } = await db
        .from("workout_assignments")
        .insert(assignmentRows);

      if (assignmentError) throw assignmentError;

      showWorkoutMessage(getAssignmentSuccessMessage({
        title,
        targetType,
        groupIds,
        memberProfileId,
        assignedDates
      }), false, { success: true });
    } else {
      showWorkoutMessage(`Workout "${title}" saved as a draft.`);
    }

    // Database writes are complete. A later UI refresh failure must not roll
    // back a workout that was successfully saved.
    workoutId = null;
    createdTemplateIds = [];
    if (isolatedEdit) {
      workoutFormDirty = false;
      const returnUrl = editingProgrammingReturnUrl || "coach-programming.html";
      window.location.href = returnUrl;
      return;
    }

    resetWorkoutForm();
    await loadRecentWorkouts();
  } catch (error) {
    console.error(error);

    const cleanupErrors = [];

    // Only clean up an unused draft. A lost assignment/replacement response
    // must never cascade-delete a workout that actually saved successfully.
    if (workoutId) {
      const { error: workoutCleanupError } = await db.rpc("delete_workout_draft", {
        p_workout_id: workoutId
      });

      if (workoutCleanupError) cleanupErrors.push(workoutCleanupError);
    }

    // If the workout could not be safely removed, its library links must stay.
    const templateCleanupError = cleanupErrors.length ? null : await removeCreatedExerciseTemplates(createdTemplateIds);
    if (templateCleanupError) cleanupErrors.push(templateCleanupError);

    if (cleanupErrors.length) {
      console.error("Workout save cleanup failed.", cleanupErrors);
      showWorkoutMessage("The workout could not be saved, and automatic cleanup was incomplete. Do not retry yet; ask an administrator to review staging.", true);
    } else {
      showWorkoutMessage(error.message || "Could not create workout.", true);
    }
  } finally {
    workoutSaveInProgress = false;
    submitButtons.forEach(button => {
      button.disabled = false;
      button.textContent = originalSubmitLabels.get(button);
    });
  }
}

function resetWorkoutForm() {
  document.getElementById("workout-form").reset();
  document.getElementById("block-list").innerHTML = "";
  clearWorkoutValidationErrors();
  setTodayAsDefaultDate();
  resetSelectedWorkoutDates();
  updateAssignmentControls();

  // Start with a common training block.
  addBlockCard();
  setWorkoutDetailsCollapsed(false);
  markWorkoutFormClean();
}

// ----------------------------
// Recent workouts
// ----------------------------

async function logoutCoachWorkouts() {
  if (workoutFormDirty && !window.confirm("Discard the unsaved workout and log out?")) {
    return;
  }

  if (!await window.AppFeedback.signOut()) return;
  workoutFormDirty = false;
  window.location.href = "login.html";
}

async function initCoachWorkoutsPage() {
  showWorkoutMessage("Checking access...");

  try {
    workoutCoachAccess = await requireCoachOrAdmin();

    if (!workoutCoachAccess) return;

    availableGroups = await loadGroups(workoutCoachAccess.membership.facility_id);
    availableMembers = await loadAssignableMembers(workoutCoachAccess.membership.facility_id);
    availableGroupMemberships = await loadAssignableGroupMemberships(
      availableMembers.map(member => member.memberProfileId)
    );
    refreshAssignmentOptions();
    await refreshExerciseLibrary();

    setTodayAsDefaultDate();
    renderSelectedWorkoutDates();
    addBlockCard();
    await loadRecentWorkouts();

    const searchParams = new URLSearchParams(window.location.search);
    const templateId = searchParams.get("template");
    const occurrenceAssignmentId = searchParams.get("editAssignment");
    const programItemId = searchParams.get("programItem");
    if (templateId) {
      const workout = recentWorkoutRows.find(row => row.id === templateId);
      if (workout && occurrenceAssignmentId) {
        const assignment = (workout.workout_assignments || []).find(row => row.id === occurrenceAssignmentId);
        if (!assignment) throw new Error("This calendar occurrence is no longer available.");
        editingProgrammingAssignmentId = occurrenceAssignmentId;
        editingProgrammingReturnUrl = getSafeProgrammingReturnUrl(searchParams.get("return"));
        loadWorkoutIntoBuilder(workout, { occurrenceEdit: true });
        configureProgrammingOccurrenceEdit(assignment);
      } else if (workout && programItemId) {
        editingProgramItemId = programItemId;
        editingProgrammingReturnUrl = getSafeProgrammingReturnUrl(searchParams.get("return"), "coach-programming.html?view=programs");
        loadWorkoutIntoBuilder(workout, { occurrenceEdit: true });
        configureProgramItemEdit();
      } else if (workout) {
        openWorkoutInBuilder(workout);
        window.history.replaceState({}, "", window.location.pathname);
      }
    }

    window.initializeAIWorkoutDraft?.();
    markWorkoutFormClean();
    showWorkoutMessage("");
  } catch (error) {
    console.error(error);
    showWorkoutMessage(error.message || "Could not load workout page.", true);
  }
}

function configureProgramItemEdit() {
  const assignmentFields = document.getElementById("workout-assignment-fields");
  const draftButton = document.getElementById("save-workout-draft-btn");
  const saveButton = document.getElementById("save-workout-assign-btn");
  const help = document.getElementById("workout-save-help");
  const heading = document.getElementById("workout-schedule-heading");
  if (assignmentFields) assignmentFields.classList.add("hidden");
  if (draftButton) draftButton.classList.add("hidden");
  if (saveButton) saveButton.textContent = "Save Program Slot Changes";
  if (heading) heading.textContent = "Review this program slot";
  if (help) help.textContent = "This creates an isolated program version. The reusable workout and unrelated assignments stay unchanged.";
}

function configureProgrammingOccurrenceEdit(assignment) {
  const assignmentFields = document.getElementById("workout-assignment-fields");
  const draftButton = document.getElementById("save-workout-draft-btn");
  const saveButton = document.getElementById("save-workout-assign-btn");
  const help = document.getElementById("workout-save-help");
  const heading = document.getElementById("workout-schedule-heading");
  if (assignmentFields) assignmentFields.classList.add("hidden");
  if (draftButton) draftButton.classList.add("hidden");
  if (saveButton) saveButton.textContent = "Save Occurrence Changes";
  if (heading) heading.textContent = "Review this occurrence";

  const target = assignment.target_type === "group"
    ? availableGroups.find(group => group.id === assignment.target_group_id)?.name || "the assigned group"
    : assignment.target_type === "member"
      ? availableMembers.find(member => member.memberProfileId === assignment.target_member_profile_id)?.name || "the assigned member"
      : "the facility";
  if (help) help.textContent = `This changes ${target} on ${formatDisplayDate(assignment.assigned_date)} only. Other dates stay unchanged.`;
}

document.addEventListener("DOMContentLoaded", () => {
  initializeWorkoutBuilderTracking();
  initCoachWorkoutsPage();

  document.getElementById("add-block-btn").addEventListener("click", addBlockCard);
  document.getElementById("add-workout-date-btn")?.addEventListener("click", addSelectedWorkoutDate);
  document.getElementById("workout-target-type").addEventListener("change", updateAssignmentControls);
  document.getElementById("workout-form").addEventListener("submit", saveWorkout);
  document.getElementById("coach-workouts-logout-btn").addEventListener("click", logoutCoachWorkouts);
});
