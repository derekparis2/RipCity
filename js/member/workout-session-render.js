// =====================================================
// WORKOUT SESSION RENDERING
// =====================================================
// Converts the loaded workout assignment into the round/superset UI.
// Save handlers are attached after each render because the DOM is rebuilt.

function updateWorkoutHeader() {
  const workout = workoutAssignment.workout;

  document.getElementById("session-workout-title").textContent = workout.title;
  document.getElementById("session-workout-description").textContent =
    workout.description || "Log your actual work for each set.";

  document.getElementById("session-focus").textContent = workout.focus || "Workout";
  document.getElementById("session-minutes").textContent = workout.estimated_minutes || "—";
  document.getElementById("session-date").textContent = formatWorkoutAssignmentDate(workoutAssignment.assigned_date);
}

function getAllExercises() {
  const workout = workoutAssignment.workout;

  return window.RipCityWorkoutData.getWorkoutExercises(workout);
}

function getTotalSetCount() {
  return window.RipCityWorkoutData.getWorkoutTotalSets(workoutAssignment.workout);
}

function getCompletedSetCount() {
  return existingSetLogs.filter(log => log.completed).length;
}

function updateSetStats() {
  const complete = getCompletedSetCount();
  const total = getTotalSetCount();
  const progressPercent = total ? Math.round((complete / total) * 100) : 0;

  document.getElementById("session-sets-complete").textContent = complete;
  document.getElementById("session-sets-total").textContent = total;

  const mobileComplete = document.getElementById("mobile-session-sets-complete");
  const mobileTotal = document.getElementById("mobile-session-sets-total");
  const progressLabel = document.getElementById("session-progress-percent");
  const progressFill = document.getElementById("session-progress-fill");

  if (mobileComplete) mobileComplete.textContent = complete;
  if (mobileTotal) mobileTotal.textContent = total;
  if (progressLabel) progressLabel.textContent = progressPercent;
  if (progressFill) progressFill.style.width = `${progressPercent}%`;
  document.querySelector(".session-progress-bar")?.setAttribute("aria-valuenow", String(progressPercent));
}

function getWorkoutProgressUnit(workout = workoutAssignment?.workout) {
  return window.RipCityWorkoutData.getWorkoutBlocks(workout).some(block => block.completion_mode === 'checklist') ? 'steps' : 'sets';
}

let lastWorkoutBlockPreviewKey = null;

function renderWorkoutSession() {
  if (workoutSessionView !== "logging") lastWorkoutBlockPreviewKey = null;
  const preview = document.getElementById('session-block-preview');
  if (preview?.open) preview.close();
  const history = document.getElementById('session-exercise-history');
  if (history?.open) history.close();
  captureCurrentWorkoutDrafts();
  const container = document.getElementById("workout-session-container");
  const workout = workoutAssignment.workout;
  const steps = getWorkoutSessionSteps(workout);
  const blocks = getWorkoutSessionBlocks(workout);

  const finishButton = document.getElementById("finish-workout-btn");
  if (finishButton) {
    finishButton.disabled = !steps.length;
    finishButton.hidden = workoutSessionView === "summary";
  }
  if (window.RipCityWorkoutData.isAssignmentExcludedForMember(workoutAssignment, workoutMemberProfile.id)) {
    if (finishButton) { finishButton.hidden = true; finishButton.disabled = true; }
    document.body.classList.remove("session-logging-mode");
    document.body.classList.add("session-overview-mode");
    container.innerHTML = renderUnassignedWorkoutHistory(workout, existingSetLogs);
    return;
  }
  if (!steps.length) {
    container.innerHTML = `<div class="empty-state"><h3>This workout isn’t ready yet.</h3><p>Your coach needs to add exercises before you can log it.</p><a class="outline-link" href="${window.RipCityUI.attr(window.RipCityAccess.getFacilityPageUrl("member-training.html"))}">Back to Training Calendar</a></div>`;
    return;
  }

  currentSessionStepIndex = Math.min(
    Math.max(currentSessionStepIndex, 0),
    steps.length - 1
  );

  document.body.classList.toggle("session-overview-mode", workoutSessionView !== "logging");
  document.body.classList.toggle("session-logging-mode", workoutSessionView === "logging");

  if (workoutSessionView === "summary") {
    const complete = steps.filter(isStepComplete).length;
    const remaining = steps.length - complete;
    const next = steps.findIndex(step => !isStepComplete(step));
    container.innerHTML = `<section class="session-finish-summary" aria-labelledby="session-finish-title">
      <p class="eyebrow">WORKOUT SUMMARY</p>
      <h2 id="session-finish-title" tabindex="-1">${remaining ? "Finished for now" : "Workout complete"}</h2>
      <p>${complete} of ${steps.length} ${getWorkoutProgressUnit()} complete.</p>
      <p>${remaining ? `${remaining} set${remaining === 1 ? " is" : "s are"} still incomplete. Your entered results are saved, and you can return to finish later.` : "All your sets are saved. Nice work."}</p>
      <div class="session-finish-actions">
        <a class="primary-link" href="${window.RipCityUI.attr(window.RipCityAccess.getFacilityPageUrl("member-training.html"))}">Back to Training Calendar</a>
        <button class="outline-btn" type="button" data-resume-finished>${remaining ? "Continue Workout" : "Review Sets"}</button>
      </div>
    </section>`;
    container.querySelector("[data-resume-finished]")?.addEventListener("click", () => goToSessionStep(next >= 0 ? next : 0));
    document.getElementById("session-finish-title")?.focus({ preventScroll: true });
    updateSetStats();
    return;
  }

  if (workoutSessionView === "overview") {
    container.innerHTML = renderWorkoutOverview(workout, blocks, steps);

    document.querySelector("[data-start-session]")?.addEventListener("click", () => {
      const draftStep = steps.findIndex(step => workoutSetDrafts.has(`${step.exercise.id}:${step.setNumber}`));
      const firstIncompleteStep = steps.findIndex(step => !isStepComplete(step));
      goToSessionStep(draftStep >= 0 ? draftStep : firstIncompleteStep >= 0 ? firstIncompleteStep : 0);
    });

    document.querySelectorAll("[data-start-block-index]").forEach(button => {
      button.addEventListener("click", () => {
        goToSessionStep(Number(button.dataset.startBlockIndex));
      });
    });

    document.querySelectorAll("[data-toggle-preview-exercises]").forEach(button => {
      button.addEventListener("click", () => {
        const card = button.closest(".session-overview-block");
        const isExpanded = card?.classList.toggle("is-preview-expanded") || false;
        button.setAttribute("aria-expanded", String(isExpanded));
        button.textContent = isExpanded ? button.dataset.hideLabel : button.dataset.showLabel;
      });
    });

    updateSetStats();
    return;
  }

  const activeStep = steps[currentSessionStepIndex];
  const activeBlockIndex = blocks.findIndex(block => block.id === activeStep.block.id);
  const activeBlock = blocks[activeBlockIndex];
  const blockSteps = steps.filter(step => step.block.id === activeBlock.id);
  const activeBlockExercises = window.RipCityWorkoutData.getBlockExercises(activeBlock);
  const activeExerciseIndex = activeBlockExercises.findIndex(exercise => exercise.id === activeStep.exercise.id);
  const activeExerciseCount = activeBlockExercises.length;

  container.innerHTML = `
    <div class="session-step-shell session-block-tone-${activeBlockIndex % 5}">
      <div class="session-step-topbar">
        <button class="session-overview-return" type="button" data-session-overview>
          <span aria-hidden="true">←</span>
          <span class="session-overview-return-desktop">Workout Overview</span>
          <span class="session-overview-return-mobile">Overview</span>
        </button>
        <div class="session-active-block-title">
          <p class="eyebrow">BLOCK ${activeBlockIndex + 1} OF ${blocks.length}</p>
          <h3>${window.RipCityUI.text(activeBlock.name)}</h3>
        </div>
        <span class="session-saved-count">${getCompletedSetCount()}/${getTotalSetCount()} complete</span>
      </div>

      <nav class="session-block-navigation" aria-label="Workout blocks">
        ${blocks.map((block, blockIndex) => {
          const firstStepIndex = getBlockStartStepIndex(block, steps);
          const progress = getBlockStepProgress(block, steps);

          return renderWorkoutBlockTab(block, blockIndex, firstStepIndex, progress, blockIndex === activeBlockIndex);
        }).join("")}
      </nav>

      <div class="session-step-list">
        ${activeStep.checklist ? renderChecklistBlock(activeBlock) : renderWorkoutStep(activeStep, currentSessionStepIndex, activeExerciseIndex, activeExerciseCount, activeBlockIndex)}
      </div>
    </div>
  `;

  document.querySelectorAll(".save-set-btn").forEach(button => {
    button.addEventListener("click", () => {
      finishWorkoutSession();
    });
  });

  document.querySelectorAll("[data-session-step-index]").forEach(button => {
    button.addEventListener("click", () => {
      goToSessionStep(Number(button.dataset.sessionStepIndex));
    });
  });

  document.querySelector("[data-session-overview]")?.addEventListener("click", goToSessionOverview);

  document.querySelectorAll(".session-previous-step-btn").forEach(button => {
    button.addEventListener("click", () => {
      goToSessionStep(Number(button.dataset.previousStepIndex));
    });
  });

  document.querySelectorAll("[data-session-skip-index]").forEach(button => {
    button.addEventListener("click", () => {
      goToSessionStep(Number(button.dataset.sessionSkipIndex));
      showWorkoutSessionToast("Skipped for now. This set is still incomplete.");
    });
  });

  document.querySelectorAll(".session-next-step-btn").forEach(button => {
    button.addEventListener("click", () => {
      saveCurrentSetAndGoToStep(Number(button.dataset.nextStepIndex));
    });
  });

  container.querySelectorAll('[data-preview-block-index]').forEach(button => {
    button.addEventListener('click', event => {
      const block = blocks[Number(event.currentTarget.dataset.previewBlockIndex)];
      if (block) openWorkoutBlockPreview(block, event.currentTarget);
    });
  });
  container.querySelectorAll('[data-exercise-history]').forEach(button => {
    button.addEventListener('click', () => {
      const exercise = getAllExercises().find(row => row.id === button.dataset.exerciseHistory);
      if (exercise) openExerciseHistory(exercise, button);
    });
  });
  container.querySelector('[data-complete-checklist]')?.addEventListener('click', completeChecklistBlock);
  const blockNav = container.querySelector(".session-block-navigation");
  const activeTab = blockNav?.querySelector(".session-block-nav.active")?.closest(".session-block-nav-item");
  if (blockNav && activeTab) {
    blockNav.scrollLeft = Math.max(0, activeTab.offsetLeft - blockNav.offsetLeft - (blockNav.clientWidth - activeTab.offsetWidth) / 2);
  }
  restoreWorkoutSetDrafts();
  updateSetStats();
  previewWorkoutBlockOnEntry(activeBlock, blockSteps);
}

function previewWorkoutBlockOnEntry(block, steps) {
  const key = `${workoutAssignment.id}:${block.id}`;
  if (key === lastWorkoutBlockPreviewKey) return;
  lastWorkoutBlockPreviewKey = key;
  // Reviewing completed work does not interrupt the member with a start prompt.
  if (steps.length && steps.every(isStepComplete)) return;
  const trigger = document.querySelector('[data-session-heading]');
  openWorkoutBlockPreview(block, trigger, { starting: true });
}

function getWorkoutSessionBlocks(workout) {
  return window.RipCityWorkoutData.getWorkoutBlocks(workout)
    .filter(block => window.RipCityWorkoutData.getBlockExercises(block).length);
}

function getBlockStepProgress(block, steps) {
  const blockSteps = steps.filter(step => step.block.id === block.id);

  return {
    total: blockSteps.length,
    complete: blockSteps.filter(isStepComplete).length,
    hasActivity: blockSteps.some(step => existingSetLogs.some(log => log.exercise_id === step.exercise.id && Number(log.set_number) === step.setNumber))
  };
}

function getBlockStartStepIndex(block, steps) {
  const draftStep = steps.findIndex(step => step.block.id === block.id && workoutSetDrafts.has(`${step.exercise.id}:${step.setNumber}`));
  if (draftStep >= 0) return draftStep;
  const firstIncompleteStepIndex = steps.findIndex(step =>
    step.block.id === block.id && !isStepComplete(step)
  );

  if (firstIncompleteStepIndex >= 0) return firstIncompleteStepIndex;
  return steps.findIndex(step => step.block.id === block.id);
}

function renderWorkoutOverview(workout, blocks, steps) {
  const complete = getCompletedSetCount();
  const total = getTotalSetCount();
  const percent = total ? Math.round((complete / total) * 100) : 0;
  const hasProgress = existingSetLogs.length > 0;
  const partialSets = existingSetLogs.filter(log => !log.completed).length;

  return `
    <section class="session-overview">
      <div class="session-overview-heading">
        <div>
          <p class="eyebrow">WORKOUT OVERVIEW</p>
          <h2>${window.RipCityUI.text(workout.title)}</h2>
          <p>${window.RipCityUI.text(workout.description, "Review the blocks, then start when you are ready.")}</p>
        </div>
        <div class="session-overview-progress">
          <strong>${percent}%</strong>
          <span>${complete} of ${total} ${getWorkoutProgressUnit(workout)} complete</span>
        </div>
      </div>

      ${complete === total && !workoutSetDrafts.size ? `<div class="session-completion-summary" role="status"><h3>All ${total} ${getWorkoutProgressUnit(workout)} complete</h3><p>Your results are saved. You can review or edit any set below.</p><a class="outline-link" href="${window.RipCityUI.attr(window.RipCityAccess.getFacilityPageUrl("member-training.html"))}">Back to Training Calendar</a></div>` : ""}
      ${partialSets ? `<p class="session-draft-notice" role="status">${partialSets} set${partialSets === 1 ? " has" : "s have"} partial results saved.</p>` : ""}
      ${workoutSetDrafts.size ? `<p class="session-draft-notice" role="status">You have unsaved edits. Open the set to save them before leaving this page.</p>` : ""}
      <div class="session-overview-meta">
        <span><small>Focus</small><strong>${window.RipCityUI.text(workout.focus, "Workout")}</strong></span>
        <span><small>Estimated</small><strong>${window.RipCityUI.text(workout.estimated_minutes ? `${workout.estimated_minutes} min` : "—")}</strong></span>
        <span><small>Assigned</small><strong>${window.RipCityUI.text(formatWorkoutAssignmentDate(workoutAssignment.assigned_date))}</strong></span>
        <span><small>Assigned By</small><strong>${window.RipCityUI.text(window.RipCityWorkoutData.getAssignmentAssignerName(workoutAssignment))}</strong></span>
      </div>

      <div class="session-overview-blocks">
        ${blocks.map((block, blockIndex) => {
          const exercises = window.RipCityWorkoutData.getBlockExercises(block);
          const firstStepIndex = getBlockStartStepIndex(block, steps);
          const progress = getBlockStepProgress(block, steps);
          const blockComplete = progress.complete === progress.total;
          const previewLimit = 3;
          const hasHiddenExercises = exercises.length > previewLimit;
          const blockAction = blockComplete
            ? "Review Block"
            : progress.hasActivity
              ? "Continue Block"
              : "Start Block";
          const showLabel = blockComplete
            ? "Show exercises"
            : `Show all ${exercises.length} exercises`;

          return `
            <article class="session-overview-block session-block-tone-${blockIndex % 5} ${blockComplete ? "is-complete" : ""} ${hasHiddenExercises ? "has-hidden-exercises" : ""}">
              <div class="session-overview-block-heading">
                <div>
                  <span>Block ${blockIndex + 1}</span>
                  <h3>${window.RipCityUI.text(block.name)}</h3>
                </div>
                <em>${progress.complete}/${progress.total} complete</em>
              </div>
              <ol class="session-overview-exercise-list">
                ${exercises.map((exercise, exerciseIndex) => `
                  <li class="${exerciseIndex >= previewLimit ? "session-overview-exercise-extra" : ""}">
                    <span>${window.RipCityUI.text(exercise.name)}</span>
                    <strong>${window.RipCityUI.text(getBlockExerciseTargetText(block, exercise))}</strong>
                  </li>
                `).join("")}
              </ol>
              ${(blockComplete || hasHiddenExercises) ? `
                <button
                  class="session-overview-exercise-toggle"
                  type="button"
                  data-toggle-preview-exercises
                  data-show-label="${window.RipCityUI.attr(showLabel)}"
                  data-hide-label="Hide exercises"
                  aria-expanded="false"
                >
                  ${window.RipCityUI.text(showLabel)}
                </button>
              ` : ""}
              <button class="outline-btn" type="button" data-start-block-index="${firstStepIndex}">
                ${blockAction}
              </button>
            </article>
          `;
        }).join("")}
      </div>

      <div class="session-overview-actions">
        <button class="primary-btn" type="button" data-start-session>
          ${workoutSetDrafts.size ? "Continue Unsaved Edits" : hasProgress && complete < total ? "Continue Workout" : complete === total ? "Review Workout" : "Start Workout"}
        </button>
      </div>
    </section>
  `;
}

function getWorkoutSessionSteps(workout) {
  const blocks = window.RipCityWorkoutData.getWorkoutBlocks(workout);
  const steps = [];

  blocks.forEach(block => {
    const exercises = window.RipCityWorkoutData.getBlockExercises(block);

    if (!exercises.length) return;
    if (block.completion_mode === 'checklist') {
      steps.push({block, exercise: {id:block.id, name:block.name, input_type:'completion'}, setNumber:1, roundNumber:1, checklist:true});
      return;
    }

    const maxSets = Math.max(
      ...exercises.map(exercise => Number(exercise.sets || 1))
    );

    for (let roundNumber = 1; roundNumber <= maxSets; roundNumber++) {
      const exercisesForRound = exercises.filter(exercise => {
        const totalSets = Number(exercise.sets || 1);
        return roundNumber <= totalSets;
      });

      exercisesForRound.forEach((exercise, exerciseIndex) => {
        steps.push({
          block,
          exercise,
          exerciseIndex,
          roundExerciseCount: exercisesForRound.length,
          roundNumber,
          setNumber: roundNumber
        });
      });
    }
  });

  return steps;
}

function isStepComplete(step) {
  return Boolean(findExistingLog(step.exercise.id, step.setNumber)?.completed);
}

function goToSessionStep(stepIndex) {
  if (workoutSessionSaving) return;
  const workout = workoutAssignment?.workout;
  if (!workout) return;

  const steps = getWorkoutSessionSteps(workout);
  const isEnteringLogging = workoutSessionView !== "logging";
  workoutSessionView = "logging";
  currentSessionStepIndex = Math.min(Math.max(stepIndex, 0), steps.length - 1);
  updateWorkoutSessionHistory(isEnteringLogging ? "push" : "replace");
  renderWorkoutSession();
  if (!document.getElementById("session-block-preview")?.open) document.querySelector("[data-session-heading]")?.focus({ preventScroll: true });
  scrollWorkoutSessionViewIntoPlace();
}

function scrollWorkoutSessionViewIntoPlace() {
  window.requestAnimationFrame(() => {
    if (workoutSessionView !== "logging") {
      window.scrollTo({ top: 0, left: 0, behavior: "auto" });
      return;
    }

    document.getElementById("workout-session-container")?.scrollIntoView({
      behavior: "auto",
      block: "start"
    });
  });
}

function goToSessionOverview() {
  if (workoutSessionSaving) return;
  captureCurrentWorkoutDrafts();
  if (window.history.state?.ripCityWorkoutSessionView === "logging") {
    window.history.back();
    return;
  }

  workoutSessionView = "overview";
  updateWorkoutSessionHistory("replace");
  renderWorkoutSession();
  scrollWorkoutSessionViewIntoPlace();
}

function renderWorkoutStep(step, index, exerciseIndex, exerciseCount, blockIndex) {
  const label = getExerciseBlockLabel(step.exerciseIndex);
  const totalExerciseSets = Number(step.exercise.sets || 1);
  const setTarget = getSetTargetValue(step.exercise, step.setNumber);
  const compactTarget = setTarget
    ? `${setTarget.value}${step.exercise.is_unilateral ? " each side" : ""}`
    : "Complete";

  return `
    <article class="session-step-card active session-block-tone-${blockIndex % 5}" data-session-step="${index}">
      <div class="session-current-context">
        <span class="round-exercise-label">${label}</span>
        <div class="session-current-summary">
          <p class="eyebrow">EXERCISE ${exerciseIndex + 1} OF ${exerciseCount} · SET ${step.setNumber} OF ${totalExerciseSets}</p>
          <h4 tabindex="-1" data-session-heading>${window.RipCityUI.text(step.exercise.name)}</h4>
          ${step.exercise.description ? `<details class="session-exercise-description"><summary><span class="session-description-copy">${window.RipCityUI.text(step.exercise.description)}</span><span class="session-description-more">More</span><span class="session-description-less">Less</span></summary></details>` : ""}
        </div>
        <div class="session-current-target">
          <span>Coach Target</span>
          <strong>${window.RipCityUI.text(compactTarget)}</strong>
        </div>
      </div>

      <div class="round-exercise-item session-current-exercise">
        ${renderExerciseSetLogger(step.exercise, step.setNumber, index, { compactSummary: true })}
      </div>
    </article>
  `;
}

function renderBlockRounds(exercises) {
  if (!exercises.length) {
    return `<div class="empty-state">No exercises in this block.</div>`;
  }

  const maxSets = Math.max(
    ...exercises.map(exercise => Number(exercise.sets || 1))
  );

  let roundHtml = "";

  for (let roundNumber = 1; roundNumber <= maxSets; roundNumber++) {
    const exercisesForRound = exercises.filter(exercise => {
      const totalSets = Number(exercise.sets || 1);
      return roundNumber <= totalSets;
    });

    roundHtml += `
      <article class="session-round-card">
        <div class="session-round-heading">
          <div>
            <p class="eyebrow">ROUND ${roundNumber}</p>
            <h4>Set ${roundNumber}</h4>
          </div>
          <span>${exercisesForRound.length} exercise${exercisesForRound.length === 1 ? "" : "s"}</span>
        </div>

        <div class="session-round-exercises">
          ${exercisesForRound.map((exercise, exerciseIndex) => {
            const label = getExerciseBlockLabel(exerciseIndex);

            return `
              <div class="round-exercise-item">
                <div class="round-exercise-label">${label}</div>
                ${renderExerciseSetLogger(exercise, roundNumber)}
              </div>
            `;
          }).join("")}
        </div>
      </article>
    `;
  }

  return roundHtml;
}

function renderExerciseSetLogger(exercise, setNumber, stepIndex = null, options = {}) {
  const compactSummary = options.compactSummary === true;
  const supportingDetails = [
    exercise.tempo ? `<span><strong>Tempo</strong>${window.RipCityUI.text(exercise.tempo)}</span>` : "",
    exercise.rest_time ? `<span><strong>Rest</strong>${window.RipCityUI.text(exercise.rest_time)}</span>` : "",
    exercise.percentage ? `<span><strong>Load</strong>${window.RipCityUI.text(exercise.percentage)}</span>` : ""
  ].filter(Boolean).join("");

  return `
    <article class="session-exercise-card ${compactSummary ? "session-exercise-card-focused" : ""}">
      ${compactSummary ? "" : `<div class="session-exercise-header">
        <div>
          <h4>${window.RipCityUI.text(exercise.name)}</h4>
          <p>${window.RipCityUI.text(exercise.description, "No description added.")}</p>
        </div>
      </div>`}

      ${compactSummary ? "" : `<div class="session-prescription">
        <div class="session-primary-target">
          <span>Coach Target</span>
          <strong>${window.RipCityUI.text(getSetTargetText(exercise, setNumber))}</strong>
        </div>

        ${supportingDetails ? `<div class="session-exercise-tags">${supportingDetails}</div>` : ""}
      </div>`}

      ${compactSummary && supportingDetails ? `<div class="session-exercise-tags session-focused-details">${supportingDetails}</div>` : ""}

      ${exercise.coach_note ? `
        <div class="session-coach-note">
          <strong>Coach Note</strong>
          <p>${window.RipCityUI.text(exercise.coach_note)}</p>
        </div>
      ` : ""}

      ${getWorkoutDemoUrl(exercise.video_url) ? `<a class="outline-link session-demo-link" href="${window.RipCityUI.attr(getWorkoutDemoUrl(exercise.video_url))}" target="_blank" rel="noopener noreferrer">Watch exercise demo ↗</a>` : ""}
      <div class="set-log-list">
        ${renderSetLogger(exercise, setNumber, stepIndex)}
      </div>
    </article>
  `;
}

function renderSetLogger(exercise, setNumber, stepIndex = null) {
  const existing = findExistingLog(exercise.id, setNumber);
  const completed = existing?.completed || false;
  const showNoteInput = exercise.input_type !== "custom";
  const showCompletedInput = !exercise.input_type || exercise.input_type === "completion";
  const hasStepperActions = Number.isInteger(stepIndex);
  const totalSteps = hasStepperActions
    ? getWorkoutSessionSteps(workoutAssignment.workout).length
    : 0;
  const isFirstStep = hasStepperActions && stepIndex === 0;
  const isLastStep = hasStepperActions && stepIndex === totalSteps - 1;
  const hasOptionalFeedback = Boolean(
    existing?.difficulty_rating || (showNoteInput && existing?.athlete_note)
  );

  return `
    <div
      class="set-log-row ${completed ? "set-complete" : ""}"
      data-exercise-id="${window.RipCityUI.attr(exercise.id)}"
      data-set-number="${window.RipCityUI.attr(setNumber)}"
      data-input-type="${window.RipCityUI.attr(exercise.input_type || "completion")}"
    >
      <div class="set-log-title">
        <div>
          <strong>Set ${setNumber} results</strong>
        </div>
        <em>${completed ? "Saved" : existing ? "Partial result saved" : "Not saved"}</em>
      </div>

      <div class="set-log-required-fields">
        ${renderInputsForExerciseType(exercise, existing, setNumber)}

        ${showCompletedInput ? `
          <label class="set-complete-check">
            <input
              type="checkbox"
              class="set-completed-input"
              ${completed ? "checked" : ""}
            />
            Completed
          </label>
        ` : ""}
      </div>

      <div class="set-log-secondary-actions">
      <button class="outline-btn small-inline-btn session-history-button" type="button" data-exercise-history="${window.RipCityUI.attr(exercise.id)}" aria-haspopup="dialog" aria-label="Previous results for ${window.RipCityUI.attr(exercise.name)}">History</button>
      <details class="set-log-optional" ${hasOptionalFeedback ? "open" : ""}>
        <summary>Add difficulty or a note <span>Optional</span></summary>
        <div class="set-log-fields">
          <label>
            Difficulty
            <select class="set-difficulty-input">
              <option value="">Not selected</option>
              ${[1,2,3,4,5,6,7,8,9,10].map(num => `
                <option value="${num}" ${Number(existing?.difficulty_rating) === num ? "selected" : ""}>
                  ${num}/10
                </option>
              `).join("")}
            </select>
          </label>

          ${showNoteInput ? `
            <label class="set-note-label">
              Note
              <input
                type="text"
                class="set-note-input"
                value="${window.RipCityUI.attr(existing?.athlete_note || "")}"
                placeholder="Optional note"
              />
            </label>
          ` : ""}
        </div>
      </details>
      </div>

      <div class="set-log-actions">
        ${hasStepperActions && !isFirstStep ? `
          <button
            class="outline-btn session-previous-step-btn"
            type="button"
            data-previous-step-index="${stepIndex - 1}"
          >
            Previous
          </button>
        ` : ""}

        ${hasStepperActions && !isLastStep ? `
          <button
            class="primary-btn session-next-step-btn"
            type="button"
            data-next-step-index="${stepIndex + 1}"
          >
            Next
          </button>
        ` : `
          <button
            class="primary-btn save-set-btn"
            type="button"
            data-exercise-id="${window.RipCityUI.attr(exercise.id)}"
            data-set-number="${window.RipCityUI.attr(setNumber)}"
          >
            ${hasStepperActions ? "Finish Workout" : "Save Set"}
          </button>
        `}
      </div>
    </div>
  `;
}

function renderInputsForExerciseType(exercise, existing, setNumber) {
  const setTarget = getSetTargetValue(exercise, setNumber)?.value || exercise.reps || "";
  const prefilled = (saved, value) => saved == null && value != null && value !== ''
    ? 'data-prefilled="true" title="Prefilled — edit this value if needed"' : '';

  if (exercise.input_type === "weight_reps") {
    const previousWeight = findPreviousWeightForExercise(exercise.id, setNumber);
    const previousReps = findPreviousRepsForExercise(exercise.id, setNumber);

    const weightValue = existing?.weight ?? (previousWeight === "" ? 0 : previousWeight);
    const repsValue = existing?.reps_completed ?? getPrescribedRepsForSet(exercise, setNumber) ?? previousReps;

    return `
      <div class="set-input-grid">
        <label>
          Weight (lb)
          <input
            type="number"
            class="set-weight-input" min="0" step="any" inputmode="decimal"
            ${prefilled(existing?.weight, weightValue)}
            value="${window.RipCityUI.attr(weightValue)}"
            placeholder="0 for bodyweight"
          />
        </label>

        <label>
          Reps${exercise.is_unilateral ? " (Each Side)" : ""}
          <input
            type="number"
            class="set-reps-input" min="0" step="1" inputmode="numeric"
            ${prefilled(existing?.reps_completed, repsValue)}
            value="${window.RipCityUI.attr(repsValue ?? "")}"
            placeholder="${window.RipCityUI.attr(setTarget || "reps")}"
          />
        </label>
      </div>
    `;
  }

  if (exercise.input_type === "band_color") {
    const previousReps = findPreviousRepsForExercise(exercise.id, setNumber);
    const repsValue = existing?.reps_completed ?? getPrescribedRepsForSet(exercise, setNumber) ?? previousReps;

    return `
      <div class="set-input-grid">
        <label>
          Band Color (Optional)
          <input
            type="text"
            class="set-band-input"
            value="${window.RipCityUI.attr(existing?.band_color || "")}"
            placeholder="Only if useful"
          />
        </label>

        <label>
          Reps${exercise.is_unilateral ? " (Each Side)" : ""}
          <input
            type="number"
            class="set-reps-input" min="0" step="1" inputmode="numeric"
            ${prefilled(existing?.reps_completed, repsValue)}
            value="${window.RipCityUI.attr(repsValue ?? "")}"
            placeholder="${window.RipCityUI.attr(setTarget || "reps")}"
          />
        </label>
      </div>
    `;
  }

  if (exercise.input_type === "time") {
    const timeValue = existing?.time_value ?? getPrescribedNumberForSet(exercise, setNumber) ?? "";
    return `
      <label>
        Actual Time
        <input
          type="text"
          class="set-time-input"
          ${prefilled(existing?.time_value, timeValue)}
          value="${window.RipCityUI.attr(timeValue)}"
          placeholder="${window.RipCityUI.attr(setTarget || "ex: 10.4 sec")}"
        />
      </label>
    `;
  }

  if (exercise.input_type === "distance") {
    const distanceValue = existing?.distance_value ?? getPrescribedNumberForSet(exercise, setNumber) ?? "";
    return `
      <label>
        Actual Distance
        <input
          type="text"
          class="set-distance-input"
          ${prefilled(existing?.distance_value, distanceValue)}
          value="${window.RipCityUI.attr(distanceValue)}"
          placeholder="${window.RipCityUI.attr(setTarget || "ex: 20 yards")}"
        />
        <small class="set-input-help">Enter 0 if you completed it but did not measure the distance.</small>
      </label>
    `;
  }

  if (exercise.input_type === "custom") {
    return `
      <label>
        Actual Result
        <input
          type="text"
          class="set-note-input"
          value="${window.RipCityUI.attr(existing?.athlete_note || "")}"
          placeholder="Enter result"
        />
      </label>
    `;
  }

  return `
    <p class="completion-only-text">
      Mark this set as completed when finished.
    </p>
  `;
}

function renderBlockExerciseList(block) {
  return `<ol class="session-checklist-exercises">${window.RipCityWorkoutData.getBlockExercises(block).map(exercise => `<li><strong>${window.RipCityUI.text(exercise.name)}</strong><span>${window.RipCityUI.text(getBlockExerciseTargetText(block, exercise))}${exercise.tempo ? ` · Tempo ${window.RipCityUI.text(exercise.tempo)}` : ''}${exercise.rest_time ? ` · Rest ${window.RipCityUI.text(exercise.rest_time)}` : ''}</span>${exercise.description ? `<p>${window.RipCityUI.text(exercise.description)}</p>` : ''}${exercise.coach_note ? `<p>${window.RipCityUI.text(exercise.coach_note)}</p>` : ''}</li>`).join('')}</ol>`;
}
function renderChecklistBlock(block) {
  const complete = Boolean(findExistingLog(block.id, 1)?.completed);
  const rounds = Number(block.checklist_rounds || 1);
  const roundLabel = `${rounds} ${rounds === 1 ? 'round' : 'rounds'}`;
  const instruction = rounds === 1 ? 'Complete the full list once.' : rounds === 2 ? 'Complete the full list twice.' : `Complete the full list ${rounds} times.`;
  return `<section class="session-checklist-block"><h3 data-session-heading tabindex="-1">${window.RipCityUI.text(block.name)}</h3><div class="session-checklist-rounds"><strong><span aria-hidden="true">↻</span> ${roundLabel}</strong><p>${instruction}</p></div>${renderBlockExerciseList(block)}<button class="primary-btn" type="button" data-complete-checklist>${complete ? '✓ Completed · Continue' : `Finish ${roundLabel}`}</button></section>`;
}

function getBlockExerciseTargetText(block, exercise) {
  return block.completion_mode === 'checklist'
    ? `${exercise.reps || 'Complete'}${exercise.is_unilateral ? ' each side' : ''}`
    : getExerciseTargetText(exercise);
}

function openWorkoutBlockPreview(block, trigger, { starting = false } = {}) {
  let dialog = document.getElementById('session-block-preview');
  if (!dialog) {
    dialog = document.createElement('dialog');
    dialog.id = 'session-block-preview';
    dialog.className = 'session-block-preview-dialog';
    dialog.setAttribute('aria-labelledby', 'session-block-preview-title');
    document.body.append(dialog);
    dialog.addEventListener('click', event => {
      if (event.target !== dialog) return;
      const bounds = dialog.getBoundingClientRect();
      if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) dialog.close();
    });
    dialog.addEventListener('close', () => {
      document.body.classList.remove('has-session-block-preview');
      if (dialog.previewTrigger?.isConnected) dialog.previewTrigger.focus({ preventScroll: true });
    });
  }
  dialog.previewTrigger = trigger;
  dialog.innerHTML = `<section class="session-block-preview-content"><div class="session-block-preview-heading"><div><p class="eyebrow">${starting ? 'UP NEXT' : 'BLOCK OVERVIEW'}</p><h3 id="session-block-preview-title">${window.RipCityUI.text(block.name)}</h3></div><button class="outline-btn" type="button" data-close-block-preview aria-label="${starting ? 'Start block' : 'Close block preview'}" autofocus>${starting ? 'Start block' : 'Close ×'}</button></div>${block.completion_mode === 'checklist' ? `<p>${Number(block.checklist_rounds || 1)} ${Number(block.checklist_rounds || 1) === 1 ? 'round' : 'rounds'} · Repeat the full list.</p>` : ''}${renderBlockExerciseList(block)}</section>`;
  dialog.querySelector('[data-close-block-preview]').addEventListener('click', () => dialog.close());
  if (!dialog.open) dialog.showModal();
  document.body.classList.add('has-session-block-preview');
}

function renderWorkoutBlockTab(block, index, firstStepIndex, progress, active) {
  const text = window.RipCityUI.text, attr = window.RipCityUI.attr;
  return `<div class="session-block-nav-item" role="group" aria-label="${attr(block.name)}">
    <button class="session-block-nav session-block-tone-${index % 5} ${active ? 'active' : ''} ${progress.complete === progress.total ? 'complete' : ''}" type="button" data-session-step-index="${firstStepIndex}" aria-label="Go to ${attr(block.name)}" ${active ? 'aria-current="step"' : ''}>
      <span>Block ${index + 1}</span><strong>${text(block.name)}</strong><small>${progress.complete}/${progress.total} complete</small>
    </button>
    <button class="session-block-tab-preview" type="button" data-preview-block-index="${index}" aria-label="Preview ${attr(block.name)}" title="Preview ${attr(block.name)}" aria-haspopup="dialog">
      <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/></svg>
    </button>
  </div>`;
}

// Removed sessions remain reviewable without editable result controls.
function renderUnassignedWorkoutHistory(workout, logs) {
  const text = window.RipCityUI.text, attr = window.RipCityUI.attr;
  const exercises = window.RipCityWorkoutData.getWorkoutExercises(workout);
  const blocks = window.RipCityWorkoutData.getWorkoutBlocks(workout);
  return `<section class="session-overview"><h2>${text(workout.title)}</h2>
    <p>This workout was unassigned. Saved results are read-only and this session no longer counts toward workout completion.</p>
    ${logs.map(log => {
      const exercise = exercises.find(item => item.id === log.exercise_id);
      const block = blocks.find(item => item.id === log.exercise_id);
      const values = [log.weight != null ? log.weight + ' lb' : '', log.reps_completed != null ? log.reps_completed + ' reps' : '', log.band_color, log.time_value, log.distance_value].filter(Boolean).join(' · ');
      return `<section><h3>${text(exercise?.name || block?.name || 'Saved result')}</h3><p>${block ? 'Checklist complete' : `Set ${Number(log.set_number)} · ${text(values || (log.completed ? 'Completed' : 'Partial'))}`}</p>${log.difficulty_rating != null ? `<p>Difficulty: ${text(log.difficulty_rating)}</p>` : ''}${log.athlete_note ? `<p>${text(log.athlete_note)}</p>` : ''}</section>`;
    }).join('') || '<p>No saved results.</p>'}
    <a class="outline-link" href="${attr(window.RipCityAccess.getFacilityPageUrl('member-training.html'))}">Back to Training Calendar</a></section>`;
}
