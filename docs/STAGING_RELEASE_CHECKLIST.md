## Database protection fixes — December 21, 2026 (local only)

Branch: `codex/database-workout-protections`, from `v3-development` at `edda71e`.
Nothing is committed, pushed, deployed, or applied to a remote database yet.

New migration: `supabase/migrations/20261221120000_enforce_workout_history_and_habit_scores.sql`.
Deploy the matching frontend with this migration: old clients' direct assignment
removal/workout deletion will be refused after the migration. Plan a coordinated
release when production deployments resume; test against fake-data staging first.

Changes:

- Direct assignment update/delete and workout/prescription deletion are revoked.
  Existing guarded calendar/program RPCs remain available. Single and bulk
  removal lock assignments before checking activity, preventing a logging race.
- Library deletion and failed-save cleanup use a guarded unused-draft RPC.
  Assigned/program workouts cannot be deleted there, even by admins. Use the
  calendar to remove safe unstarted occurrences; saved results remain protected.
- Direct draft prescription/metadata writes require owner/admin authorization
  and an unused draft. A zero-row metadata update displays an error instead of
  falsely reporting success. Ambiguous save cleanup preserves assigned workouts
  and their newly created library links.
- Both old and new result identities are checked on update. Calendar-removed
  and member-excluded history rejects insert/update/delete while remaining
  readable. Active assignments retain ordinary logging/editing behavior.
- Habit points are derived from completion and the facility habit catalog.
  Existing inconsistent totals are repaired; logs are not deleted. Review any
  deliberate historical point adjustments before applying the backfill.

Staging checks before a later release:

1. Create/save an unused draft, edit its details, then delete it.
2. Create/assign a tracked workout; save a member set. Confirm creator/admin
   cannot delete its assignment, workout, block, or exercise through direct API
   requests. Confirm guarded calendar removal also refuses started work.
3. Remove an unstarted assignment normally; repeat with bulk selection and
   calendar Delete. Mix a started workout into a bulk removal and verify none
   are removed. Confirm creator/admin versus other-coach permissions.
4. Edit an unstarted program occurrence, save its reusable program, and confirm
   the occurrence override survives. Confirm started/checklist work stays protected.
5. Force-unassign a started member occurrence; verify history remains visible
   and cannot be edited, moved, or deleted through a stale page/direct API.
   Repeat with a removed program launch. Another group member must stay unaffected.
6. Submit forged positive/negative habit points; confirm catalog-derived totals,
   zero when unchecked, and cross-facility denial. Verify dashboard/leaderboards.
7. Simulate a lost assignment response: cleanup must refuse deleting the assigned
   workout and its library entries. Full atomic manual saving remains a separate
   reliability fix; an interrupted tab can still leave an unused partial draft.

Remaining review work is intentionally separate: metrics pagination, atomic
manual saves, AI worker token expiry, offline logout, hidden-field validation,
mobile menu scrolling/contrast, stable AI notice focus, and CI automation.

## Group occurrence edits and broad copying — December 19, 2026

- New migration: `supabase/migrations/20261219210000_calendar_occurrence_overrides.sql`. Keep separate from migrations already applied. It depends on the earlier checklist/member-unassignment schema.
- The calendar pencil supports unstarted program sessions as well as ordinary assignments, for the workout creator or a facility admin. Editing a group occurrence replaces that group's prescription on that date, preserves its assignment ID/member exclusions and program link, and marks the snapshot as a calendar override. Reusable templates and other groups' snapshots remain unchanged.
- Program updates must not overwrite a customized calendar snapshot. Admin editing preserves the original program snapshot owner so its coach can still manage the program afterward. Group edits remain blocked if ANY member has saved set/checklist activity; no history is rewritten.
- Copy now accepts any visible same-facility workout: direct, inherited, program-linked, started/completed or another coach's. Copies are independent prescriptions with no member results or exclusions. Same-facility destination validation and the existing occupied-date rejection remain. Copy permission does not grant edit/delete/unassign permission.
- Return to step 10: edit an unstarted program workout for a group, compare both members, original template and another group, then update the reusable program and ensure the customized occurrence survives. Confirm a group session with one member's activity has no pencil and saving an old editor is rejected.
- Copy an inherited/other-coach started program workout to an empty test date. Confirm full prescriptions/checklist rounds/tempo/Each Side survive, with no copied results. Repeat as a normal coach; cross-facility sources/targets must fail.
- Validation: 72 Node test files pass. Local PostgreSQL fixture executes the migration and checks override persistence through program saves, other-group/template isolation, admin ownership, started/checklist protections and same-facility copying without results. Deployed testing pending.

## Calendar card controls and short unassign dialog — December 19, 2026

- Current design supersedes the earlier More-menu toolbar: eye preview and permitted pencil edit are on each workout card; bulk Copy, Create Program, Unassign, eligible Delete and Clear are directly visible. Copy Month remains beside the month. The toolbar shows the selection count once.
- Member and group cards share an independent checkbox column, two-line display title and card controls below. Inherited cards show From [group/facility] rather than a dashed border. Repeated week/day prefixes are stripped only from calendar display titles; saved titles stay unchanged.
- Started-member unassignment now uses a compact Cancel/Unassign dialog. Saved-history/completion implications are stated once; affected names/dates are inside View affected workouts. Cancel/Escape/outside tap must leave all assignments intact. Explicit Unassign alone sends the force request; permissions remain enforced.
- Recheck step 10 card eye/pencil/selection on computer and phone, then steps 12–14 unassignment. Automated tests: 72 files pass; real preview review remains pending. No migration.

## Compact selection toolbar and AI block formats — December 19, 2026

- The month heading retains Copy Month. Checkbox selection opens one contextual toolbar: one workout title (or N workouts selected), eye preview, pencil edit, Copy, More and Clear. Multiple selection hides eye/edit; edit/delete still require server permission. More contains Create Program, Unassign and eligible single-workout Delete. Inherited member selections can unassign but cannot copy/create a program. Clicking a workout title opens its popup directly without changing selections.
- Verify zero/one/multiple selections on phone and computer; deselect back to one and zero, try protected program workouts, member-inherited sessions, copy/create program and unassignment from More. Check menu dismiss via outside click/Escape and icon labels/tooltips.
- AI checklist bug: generator schema now requires completion_mode/checklist_rounds; instructions map current UI labels and keep supported block settings out of notes. Server applies explicit structured Block format/Format and Rounds requests for the matching week/day before validating exercises. No inference from a name like Warmup. Copied prompt format now has separate Block format, Rounds and Arrangement fields.
- Retest step 11 with a fresh one-week/two-day draft after deployment: explicitly requested Preparation lists must be Complete as a list, 2 rounds, while Strength stays Log each set. Verify preview, edits, approval and launch; existing drafts can be changed manually without regenerating.
- No new migration. Automated tests cover wrong model modes, week/day isolation, round normalization, tracked-set preservation, generated schemas, session/batch endpoints and toolbar permission/scope behavior.

# Current Full PR Test Order — December 19, 2026

This is the current manual checklist for `derek/remaining-fixes`, audited against
all 14 feature commits through `ac41fba` and the diff from the main merge base, plus the working-tree selection-toolbar/AI-format fixes.
It supersedes the older dated lists below. Those entries are historical notes,
not additional release requirements. Derek is currently on step 11 (AI program).
Earlier steps are not marked passed without an explicit result; several UI
changes were added during this test run and need a return visit.

Computer: coach/admin. Phone: test member. Use the same latest PR deploy preview
and facility, with a test group containing two members. Owner and second-facility
checks come last. Keep test data separate from real members' workout history.

## 1. Preview and database readiness

- Confirm both devices show the latest commit and the correct test facility.
- Confirm the preview database has the checklist, owner-habit and member-unassignment migrations: `20261214120000_checklist_workout_blocks.sql`, `20261214130000_platform_habit_controls.sql`, and `20261218120000_member_workout_exclusions.sql`. Derek reported running the combined member-unassignment migration; the application state of the first two is not independently confirmed here. Run only missing migrations.

## 2. Workout builder on computer and phone

- Create `PR Test — Checklist + Strength`: Preparation, Complete as a list, 2 rounds; March 20 sec, A-Skip 20 yards, Arm Circles 10 each direction. Strength, Log each set; Squat 3×5 and Push-Up 2×6, both Weight + Reps.
- Verify Block format has the new labels. Checklist hides Sets/Input; tracked mode restores them. Change modes and confirm rounds/sets/Each Side/targets stay sensible.
- Search/select library exercises, add/remove/reorder an exercise and a block; edit details. Save/reopen and verify all prescriptions and modes persist.
- Repeat essential edits on phone: fields, dropdowns and controls fit without horizontal overflow.

## 3. Create and assign

- Assign the test workout to the two-member group for today. Confirm the green confirmation appears after success; no green success on validation/error.
- Verify calendar beside recipients on computer and stacked on phone. Save a separate draft without assigning and confirm it stays unassigned.

## 4. Member checklist block

- Open the workout on phone: full prep list, prominent ↻ 2 ROUNDS, instruction to repeat the whole list twice, Finish 2 rounds.
- Finish it once; refresh/reopen. Completion persists without individual warmup set entry; Completed · Continue advances without duplicating completion.
- Verify a 1-round block says Finish 1 round; a 3-round block has the right instruction. Returning to a completed prep block shows its completed state.

## 5. Automatic and manual member block previews — revisit after latest changes

- Start/continue the workout: the unfinished block preview automatically appears. Press Start block; complete prep and confirm Strength opens its own preview.
- Changing/saving sets within Strength must not reopen the popup. Reviewing a completed block must not force a start prompt.
- Type an unsaved weight; use another block's eye button. Confirm the correct block/prescriptions/rounds, and that closing preserves current exercise, set and typed weight. Main block card still navigates.
- Try Close, Escape on computer, outside tap, a single-block workout and browser Back/Forward. No old standalone View block row or No individual results required line.

## 6. Member logging and compact layout — revisit after latest changes

- Verify compact header/cards, Set N results, Weight (lb), Reps, and highlighted prefilled values. Inputs remain large and Previous/Next reachable above phone navigation/keyboard.
- Log squat 225, press Next: prescribed reps count as a valid completed set and weight carries forward. Edit defaults and confirm highlighting clears. Log bodyweight 0.
- Verify History is beside Add difficulty or a note. Opening History must not toggle optional feedback. Open optional fields, add difficulty/note and save; verify persistence.
- Tap description More/Less: full text is readable and toggling does not clear results. Test long exercise/block names.
- Finish only part of the workout, leave and reopen: partial results stay and the workout remains in progress.

## 7. Coach dashboard and phone header — revisit logout fix

- Workout Completion starts collapsed; open it. Filter by date/group/search and check load-more/expand/close behavior.
- Review the member: actual weight, reps, 0 bodyweight, difficulty/note and partial/complete states match the phone. Check result cards and date filters on phone and computer.
- Phone coach header: Menu and Log Out align, Log Out stays on one line; open/close Menu and check navigation. Use a spare coach session to confirm logout still works, then log back in.

## 8. Finish and compare completion

- Finish all remaining member steps. Calendar gets the checkmark; partially done days get the progress marker.
- Refresh both devices: member calendar, workout overview and coach completion totals agree, including checklist completion. Reopen completed results.

## 9. Resize regression

- Open a member workout on computer, enter a value, resize fullscreen to narrow/shorter. No stuck/clipped screen or zoom workaround; scroll reaches logging controls.
- Verify keyboard-visible phone inputs and Previous/Next, with optional notes expanded too.

## 10. Calendars, availability and COACH WORKOUT PREVIEW — expanded coverage

- Builder, Assign Again and program launch: select/deselect two groups; stable colored dots match the legend and occupied-date workout labels. Try overlapping groups, a direct member assignment and a facility-wide assignment. Switch to individual recipient.
- Open Workout Calendar on phone: compact month fits without horizontal scrolling. Tap occupied/empty dates; full titles/actions appear below. Test month arrows, Today, adjacent-month dates, changing group/member and preserving selections across dates.
- Click a calendar workout title or its eye icon (the permitted pencil is also on that card): compact popup opens (not a full inline workout). Verify title/date, notes disclosure, correct sets/reps, Each Side, tempo, rest and checklist rounds. First block opens; others expand on tap.
- Close popup with Close, Escape or outside tap; calendar position/date and bulk selections stay intact. Repeat preview on computer. Edit/unassign/delete permissions remain correct.
- Copy an ordinary directly assigned week or selected workouts to a new test date. Copied prescriptions and checklist mode/rounds persist; existing started/program-linked group protections remain. Member-inherited selections must not be copied accidentally.

## 11. AI program — Derek's current step

- Copy Prompt Format in both program/workout creators; paste it elsewhere and confirm the format includes checklist instructions. Program-level format has no session-duration field; durations belong to individual workouts.
- Use the supplied one-week Monday/Thursday program prompt with checklist prep and tracked strength, Each Side and tempo.
- In preview: bench 8→10 reps, Monday prep 2→3 rounds, add Band Pull-Apart 2×12, add Thursday Finish block as a 1-round list with March 30 sec. Verify controls/summaries update and checklist Sets/Input stay hidden.
- Test library suggestions in AI editing, then a clearly unique test exercise: it stays a proposed draft exercise until approval; approval creates it in the current facility. Use a duplicate test draft if discarding to verify a discarded proposal creates nothing.
- Approve/save, launch to test group, reopen saved program, and compare both member workouts with every edit. Checklist mode/rounds, Each Side and tempo must survive cloning/launch.
- As a small regression check, leave the page during generation and return; saved/background progress should remain. Provider overload is separate from prescription correctness.

## 12. Member-only unassignment

- From member calendar, remove one unstarted inherited program workout, then several selected unstarted workouts. Refresh/reopen: absent from that member's Today/calendar/availability/completion totals.
- Group calendar, second member, reusable program and launch remain unchanged. Another member's activity must not block removal for the unstarted selected member.

## 13. Blocker details and force-unassign

- Start two sessions as the member. Select them with an unstarted session; attempt bulk removal. The compact confirmation offers View affected workouts for blocked names/dates; before confirmation nothing has been removed.
- Cancel force: no selected session disappears. Retry/confirm force: selected sessions leave this member's schedule, and saved results remain read-only in Saved Program History under Training Calendar.
- Missing/unavailable or unauthorized selections must block the whole request; force cannot override permissions. Ordinary coach can copy another coach's workout but cannot edit/unassign it; facility admin can manage it.

## 14. Stale open session

- Leave a member exercise open, unassign it from computer, then try saving on phone: reject and request schedule refresh. Repeat with checklist Complete block.
- After reload, removed started sessions remain reviewable without editable inputs; previous saved results remain.

## 15. Exercise-history popup — replaces the removed tab

- During a tracked exercise, press History beside optional feedback. Verify the last 5 sessions' dates, sets, actual weights/reps including 0; no older-results button. Use an exercise with more than 5 previous sessions to check the cap.
- Copied program workouts match the same library exercise. Different exercise IDs/variants/Each Side or input types must not combine. Check an exercise with no results.
- Close, Escape or outside tap: current set, weight/reps and optional drafts stay intact. Try after a refresh and on computer too.
- Training Calendar has no separate Workout History tab. Past calendar dates and Saved Program History remain accessible. Loading/error/retry handling is also covered by automated tests.

## 16. Copy Testing Day

- Open an old/completed Testing Day → Copy to Builder; cancel once and verify current builder draft stays intact.
- Confirm copy: fresh identity/date, no old roster or results; test order/names/descriptions/units/input types/ranking settings copy. Choose fresh date/roster and save/schedule.
- Reopen original: all original results/participants remain unchanged.

## 17. Platform owner habits

- As owner, Configure → Habits: expand, add/edit/deactivate a test habit, refresh member and verify changes. Save habits independently from facility configuration.
- Old habit logs remain; active count affects score totals, while the existing four-per-day streak rule remains. Ordinary staff cannot use owner controls; facility B's habits are unaffected.

## 18. Exercise library, large catalog and facility isolation

- In facility A add/search/edit a test exercise from the library/builder. Confirm selected name, ID and details persist in a saved workout.
- Search an exercise beyond the first 200 entries in a large facility catalog. Generate a small AI workout with more than 300 active library exercises: no old 300-exercise-cap rejection.
- Switch to facility B: separate catalog and member results; no stale A suggestions. Switch back to A and verify its records remain.
- Cross-facility/unauthorized requests and failed paginated reads are additionally covered by automated tests.

## 19. Website description

- Verify new OneBetter description/Open Graph metadata in index/login source; login/root navigation still works. Legal pages only received shared layout/cache updates, so spot-check they load.
- Google's actual displayed snippet may update later or choose other wording; it is not an immediate PR pass/fail check.

## Completion record

Record passes/failures by step/subcheck, with device/account role and exact error.
Automated baseline: 71 test files pass after the selection-toolbar and AI-format fixes;
local SQL fixture previously passed migration, role/facility, completion and
unassignment safety checks. These do not replace signed-in deployed tests.

---

## Coach calendar workout preview popup — December 19, 2026

- Replaced the full inline workout prescription with a small Preview button in calendar workout actions.
- Preview opens a compact, scrollable dialog with title/date, notes disclosure, first block expanded and remaining blocks collapsed. Reps, sets, Each Side, tempo, rest and checklist rounds remain visible.
- Check phone/desktop: open Preview after selecting a workout, expand blocks, close via button/Escape/outside tap, and confirm calendar position/bulk selections persist. Edit/unassign/delete permissions remain unchanged.
- Automated popup tests cover content, singular rounds, close/backdrop, focus restoration and unchanged selection. No migration.

## Phone workout planner — December 19, 2026

- Phone month grid fits the screen instead of keeping the 980px desktop width. Dates show workout counts; tap a date for full workout titles and selection/action controls below.
- Selected-day actions retain preview, bulk selection/unassignment and Copy week. Desktop keeps its full month layout.
- Verify on phone: month arrows, adjacent-month dates, occupied/empty dates, changing group/member, selecting workouts across dates, copy/unassign and opening workout prescriptions. No horizontal scrolling should be required for the month grid.
- 69 automated test files pass; real phone preview review remains pending. No migration.

## Compact member logging — December 19, 2026

- History now sits beside Add difficulty or a note as a separate button (opening history must not toggle the optional fields).
- Result heading is Set N results; labels are Weight (lb) and Reps. Each Side, saved/partial status and highlighted defaults remain.
- Smaller branding/header/block cards bring the exercise and inputs higher on phone; large inputs and fixed Previous/Next remain.
- Tap the exercise description's More/Less disclosure to expand/collapse it without changing entered results.
- Manual checks: phone 320–430px and desktop, long block/exercise names, optional fields closed/open, History popup, description disclosure and Next with keyboard visible.

## Automatic block previews — December 19, 2026

- Entering an unfinished block opens its prescription popup automatically with a Start block button. Same-block set changes/saves do not reopen it; transitioning to another unfinished block does. Completed-block review does not show a start prompt.
- Test Start/Continue Workout, checklist-to-strength transitions, block-card navigation and browser Back/Forward. Confirm Close/Escape/outside tap leaves the current set and drafts untouched; eye buttons still work for manual preview.
- Checklist preview includes the whole-list round count. No new migration.

## Exercise-history popup — December 19, 2026

- Implemented the agreed member exercise-history popup; removed the redundant Workout History tab from Training Calendar. Existing calendar past dates and Saved Program History remain available.
- In a tracked exercise, press History: verify the five most recent sessions show the actual weights/reps (including bodyweight 0 and partial sets). Copied program workouts match by library exercise ID; older unlinked records use exact normalized names. Different IDs, input types and Each Side variants stay separate.
- Close with Close, Escape or an outside tap; the current set and unsaved values must stay intact. Check phone/desktop scrolling, focus return, loading, no-results and retry states.
- This is a read-only frontend change; no additional migration is needed.
- Restored the already-released main-branch AI large-library fix into this feature branch, including its >1,200-exercise regression test. No new AI limit change or migration.
- Validation: 68 automated test files pass, including history matching/isolation, latest-five display, zero values, pagination, retry/cancel handling and preserved current set/drafts.
- Audit: no other implementation was marked paused in this package after this popup; the live checks below remain pending until reported as passed.

## Member-specific workout unassignment — December 18, 2026

- New combined migration: `supabase/migrations/20261218120000_member_workout_exclusions.sql` (after the existing checklist migrations). Apply on staging before deploying the updated reads; production has not been changed by Codex.
- Workout Calendar → Member: select one or more workouts, including group/program sessions, then Unassign Selected; the individual action says “Unassign from this member.” Confirm names/dates before removing.
- Verify the selected member no longer sees those sessions in Today, their calendar, availability hints or coach completion totals; refresh/reopen to confirm persistence.
- Verify another member still sees and can complete the same group session; the program template, launch and group calendar stay intact.
- Try unassigning a session with this member’s saved set/checklist activity: the first request must list the title/date/reason; cancelling the force confirmation must preserve the schedule. Confirming force must remove the session for that member only, preserve saved history as read-only, and exclude it from completion totals. Activity by another member must not prevent an unstarted member from being excused.
- Leave a member session open before unassigning it; submitting a set or completing its checklist afterward must fail with the refresh-schedule message.
- Check mixed selections: if any selected session is started or unavailable, the entire request fails without partially removing other sessions. The error lists every blocked workout with title, date and reason, says nothing was removed, and asks the coach to deselect those sessions. Only saved-activity blockers offer an explicit force confirmation; permissions, missing assignments and recipient errors cannot be overridden.
- Existing direct group-copy and group-unassign protections remain. Member-inherited selections are for removal; copying still requires direct assignments.
- Validation: all 66 Node test files pass; local PostgreSQL fixture executes the migration and checks permission/facility boundaries, private exception reads, group/program preservation, idempotency, batch rollback and stale set/checklist writes. Deployed UI testing remains pending.

# Staging Preview And Release Checklist

Use this runbook for every V2 pull request and staging deployment. It keeps
feature review, database changes, and the eventual production release separate.

## Testing Checkpoint — December 14, 2026

Current package: `derek/remaining-fixes`. Recorded against commit `7380306`
plus the uncommitted block-card preview changes and this checkpoint. Derek
handles commits, migrations, PRs, and merging. The older V2 environment/runbook
sections below are historical; use the current feature PR's Netlify preview
and staging Supabase project `xjgmjliqqkhfnqphigbk` for this package.

### Verified: automated and local database checks

- **65 automated test files passed** after moving block previews into the cards.
- Checklist vs. tracked flow, whole-list rounds, one entry per checklist exercise,
  actual completion math, retry behavior, and preserved tracked set order.
- AI checklist validation, direct editing, and draft restoration; hidden Sets/Input
  controls and preservation of normal tracked controls.
- Availability includes group, member, facility-wide, and shared-member overlap;
  removed assignments are excluded. Group colors remain stable when the selection
  order changes, shared assignments retain both groups, and legends/date labels
  identify groups without relying only on color.
- Member history search/pagination, bodyweight `0`, partial results, and retained
  results from removed program workouts.
- Library pagination beyond 200 rows, two-facility isolation, and clearing stale
  suggestions when another facility's load fails.
- Testing Day copy preserves test order/settings while clearing old identities,
  date, roster, and results; cancel leaves the existing builder intact.
- Success feedback is green only for explicit success and clears for errors or
  progress messages. Workout-review filters and pagination still pass.
- Local PostgreSQL runtime executed both new migrations. Checked idempotent
  checklist completion, no fabricated individual set logs, denied cross-facility
  completion/read/write attempts, owner-only habit access, and checklist settings
  surviving program clone/refresh. Checklist-only activity also prevents replacing
  an already-started assignment.
- `git diff --check` passed. No production data was used for these checks.

### Verified: local browser fixtures

These used the actual renderers/styles with fake data, not a live signed-in
staging or production workflow.

- Builder: library suggestions/selecting an exercise, checklist rounds/target
  controls, phone-sized layout, and selecting an occupied availability date.
- Member checklist: full list visible; Complete block advances to strength and
  updates progress.
- Desktop resizing: large to smaller/shorter window, no horizontal overflow,
  document scrolling reaches Complete block and Next without changing zoom.
- Popup: full prescription displayed; Close and Escape restore the trigger;
  typed weight `225` and the current set remain intact. Outside-click closure
  is covered by the automated popup test.
- **Latest block-card change:** separate eye/preview button on each card opens
  that specific block, including a different block from the current one. It does
  not navigate or clear entries. Main card still navigates. Removed the separate
  View block row. Phone layout for these latest eye buttons still needs review.

### Observed from Derek's screenshots

The checklist builder, member warmup list, tracked exercise screen, availability
calendar/group selection, and block navigation are rendering in the preview.
These screenshots alone do not confirm a complete save/assign/logging round trip.

### Exercise-history clarification — completed December 19

The originally requested exercise history is now a compact popup inside the member
workout, showing the last five sessions for the current exercise. The separate
Workout History tab added to Training Calendar has been removed. Existing calendar
history and removed-program saved results are retained. See the current popup
checks at the top of this document; signed-in live testing is still required.

### Resume Tomorrow: live preview checklist

Confirm the deployed preview includes the latest commit. Check migration history;
apply these **only if not already applied**, in this order, on staging first:

1. `20261214120000_checklist_workout_blocks.sql`
2. `20261214130000_platform_habit_controls.sql`

The staging/production application state of these two migrations was not
confirmed in this chat. Do not rerun older migrations blindly.

- [ ] **Start here: member block cards and popup.** Preview another block with its
  eye button, close it, and confirm the current exercise/set and typed weight stay
  unchanged. Main card should still jump to that block. Check single-block workouts
  too. Repeat on a real phone, including Close/Escape where applicable and tapping
  outside. Confirm the old View block row and "No individual results required"
  line are gone.
- [ ] **Member full workout.** Complete checklist, refresh/reopen, finish normal
  tracked sets, then finish the workout. Verify calendar checkmark/progress and
  coach review agree. Exercise standard Next/defaults and partial finish behavior.
  Resize the real desktop browser after entering results.
- [ ] **Exercise History popup.** During a member workout, press History beside
  the exercise. Verify the last five sessions, real weights/reps including 0,
  matching across copied programs, empty/error/retry states and current-set/draft
  preservation after Close/Escape/outside tap. Confirm Training Calendar has no
  separate Workout History tab; past dates and Saved Program History still work.
- [ ] **Builder create/assign.** Checklist plus tracked blocks; verify save/reopen
  retains mode and rounds. Assign to several groups and check the green success
  confirmation appears only after successful creation/assignment. Check desktop
  calendar/recipient columns and phone stacking.
- [ ] **Colored availability.** Select/deselect multiple groups; match legend colors
  to occupied dates. Try a shared workout and a member in overlapping groups.
  Verify dot colors/selected-day assignment labels for builder, Assign Again, and
  program launch; switch to an individual recipient too.
- [ ] **Coach dashboard/planner.** Workout Completion starts closed. Open it, use
  date/group/search filters, inspect actual member results, and try expand/collapse
  and Close on phone and desktop. Inspect calendar workout prescriptions.
- [ ] **AI full save/launch.** Use a small one-week program with checklist prep and
  tracked strength. Edit targets/rounds, save, launch to a fake group/member, and
  verify the member receives the exact previewed program. Check Each Side, tempo,
  and new-exercise approval. Long-program/provider reliability remains a separate
  live stress check; unit tests do not prove Gemini availability.
- [ ] **Testing Day reuse.** Review an old/completed Testing Day → Copy to Builder.
  Choose a fresh date/roster and save/schedule. Confirm original results are intact.
- [ ] **Owner Configure → Habits.** Open the collapsible section; add/edit/deactivate
  a habit and refresh a member page. Check historical completion logs are retained
  and ordinary staff cannot use owner-only controls. Active habit count affects
  score totals; the existing four-habits-per-day streak rule remains.
- [ ] **Two-facility live library check.** Add/search/edit an exercise in facility A;
  confirm facility B has a separate catalog. Recheck after switching facilities.
- [ ] **Search description.** Source copy is reviewed: "OneBetter Performance helps
  coaches create training programs and helps members track workouts, build habits,
  and see their progress." It is in index/login metadata; Google's displayed
  snippet/index update has not been verified and may use different wording.

Do not treat these remaining live checks as passed until Derek or the coach
reports the result. Record any failure's page, account role, device/window size,
action, and exact message.

## Environment Map

| Environment | Git branch | Web URL | Supabase | Data |
| --- | --- | --- | --- | --- |
| Production | `main` | Existing Rip City beta | RipCity Project (`fdzmfohcuratbuitkwoy`) | Live data |
| Staging | `v2-development` | `https://ripcitystaging.netlify.app` | Rip City Staging (`xjgmjliqqkhfnqphigbk`) | Fake data only |
| Pull-request preview | Feature branch PR into `v2-development` | `https://deploy-preview-<PR>--ripcitystaging.netlify.app` | Rip City Staging | Fake data only |

The staging Netlify project's "production" branch is `v2-development`. That
word refers only to Netlify's primary branch for this separate staging site; it
does not make the site or database the real Rip City production environment.

## Current Netlify Configuration

- Netlify project URL: `https://ripcitystaging.netlify.app`.
- Production branch: `v2-development`.
- Branch deploys: deploy only the production branch.
- Deploy Previews: any pull request against the production branch or an enabled
  branch-deploy branch.
- Production and Deploy Preview visibility: public. App access is still
  protected by Supabase authentication and all data must remain fake.
- No build command; publish the repository root (`.`) as the static site.

Netlify creates a new preview for a pull request after the PR is opened and a
commit is pushed. Existing PRs that predate the Netlify project may need another
push before their first preview appears. Find the preview link in the GitHub PR
checks or Netlify deploy list.

## Current Staging Auth URLs

In **Rip City Staging** only, Supabase Authentication URL Configuration uses:

- Site URL: `https://ripcitystaging.netlify.app`
- Redirect URLs:
  - `https://ripcitystaging.netlify.app/**`
  - `https://**--ripcitystaging.netlify.app/**`
  - `http://localhost:3000/**`

The wildcard Netlify URL permits authentication redirects from pull-request
previews. Localhost remains an optional fallback. Do not copy these values into
the production Supabase project.

## Pull-Request Preview Flow

1. Create the feature branch from the latest `v2-development`.
2. Open a draft PR with base `v2-development` after the first commit.
3. Wait for the Netlify Deploy Preview check to pass.
4. Open the preview URL and confirm it shows the expected branch changes.
5. Use only the fake accounts in `docs/STAGING_TEST_ACCOUNTS.md`.
6. Test the affected coach and member workflows on phone and desktop sizes.
7. Test both Rip City and Test Facility Alpha whenever facility data is read or
   written.
8. Record the tested accounts, devices, migration names, and results in the PR.
9. Resolve review feedback and repeat the affected checks after each fix.
10. Squash-merge only after the other contributor approves the PR.

All previews share the same staging Supabase project. A preview isolates the
frontend code, not database state. Derek and Sam must communicate before either
person applies a migration, and only one schema-changing package may be active
at a time.

## Database-Change Checklist

Before applying SQL:

- Confirm the dashboard project reference is `xjgmjliqqkhfnqphigbk`.
- Confirm the change is a new timestamped file in `supabase/migrations/`.
- Read the migration line by line and identify destructive or data-rewriting
  statements.
- State expected existing-row behavior and rollback/recovery steps in the PR.
- Tell the other contributor that staging schema behavior is changing.

After applying SQL:

- Record the exact migration filename and application date in the PR.
- Run the migration's verification query or test script.
- Test allowed create/read/update/delete behavior for affected roles.
- Test denied cross-facility and wrong-user behavior directly.
- Confirm pending and inactive accounts still cannot access protected data.
- Re-run the baseline/read checks when shared helpers, grants, or RLS policies
  changed.

Never edit the verified initial baseline to represent a later change, and never
run the initial baseline against production.

## Staging Post-Deploy Smoke Test

After a PR merge deploys to the stable staging URL:

- Open the stable URL in a signed-out/private browser and confirm the login page
  loads without a Netlify access screen.
- Log in and log out with an approved fake account.
- Confirm a pending and an inactive fake account remain blocked.
- Confirm pending, rejected, inactive, and unconnected accounts show the correct
  status-specific explanation rather than a generic approval message.
- As a facility admin, deactivate a fake coach and confirm coaching access is
  blocked; reactivate that coach and confirm the same account regains access.
- Confirm an ordinary coach cannot see or use the coach-access controls.
- Confirm Rip City and Test Facility Alpha users cannot see each other's member
  data.
- Test the feature's primary successful workflow and saved state after refresh.
- Test its loading, empty, validation, permission-denied, and error states when
  relevant.
- Check the changed UI at phone and desktop sizes, including keyboard focus,
  labels, touch targets, contrast, and non-color status indicators.
- Check the browser console for new errors.
- Confirm the production beta URL and production Supabase were not changed.

## Recovery And Rollback

### Staging structure recovery

Staging contains fake data and may be rebuilt if necessary:

1. Create a new empty Supabase project with automatic RLS enabled.
2. Follow `docs/STAGING_DATABASE_SETUP.md` to apply the verified baseline.
3. Apply every later migration from `supabase/migrations/` in timestamp order.
4. Run the baseline and feature verification checks.
5. Apply the staging-only seeds in documented order.
6. Recreate the fake Auth identities manually, then connect their profile and
   membership fixture.
7. Recreate Auth URL settings and any required Storage objects/settings not
   represented by SQL.
8. Update only the staging frontend configuration and retest all roles.

### Failed staging migration

- Stop after the first error; save the complete error and do not improvise
  one-time repair SQL.
- If the transaction rolled back, correct the migration in the feature branch
  and rerun it after review.
- If committed data or schema changes remain, write and review an explicit
  forward-fix or rollback migration. Do not edit history after other work
  depends on it.
- Rebuild staging from source when that is safer than repairing fake data.

### Production recovery prerequisite

The production Supabase Free plan does not provide a downloadable scheduled
backup. Before any V2 production migration:

1. Stop schema changes and record the production project reference and migration
   starting point.
2. Create manual logical exports of roles, schema, and data using the current
   official Supabase CLI backup procedure. Store them privately outside this
   repository.
3. Inventory Auth identities and Storage buckets/objects separately. A normal
   database dump or database backup is not by itself a backup of uploaded file
   contents or every project-level setting.
4. Record Auth settings, redirect URLs, secrets/configuration names, and Storage
   bucket configuration without recording secret values in Git.
5. Restore the export into a separate test project and verify important row
   counts and application access before calling the backup usable.
6. Prepare a reviewed forward-fix/rollback for each production migration and
   identify whether it is safe to reverse after new live writes occur.

Never replace production with the staging database, never run staging seeds in
production, and never overwrite live Rip City rows during a V2 release.

## Production Release Gate

Merging `v2-development` into `main` is not the complete V2 release process.
Follow `V2_PRODUCTION_RELEASE.md` from the release-hardening branch. The shared
frontend configuration selects production only for the exact live hostname;
localhost, staging, and deploy previews fail safely to staging. Both
contributors must verify:

- A tested production backup and recovery procedure exists.
- The production schema is audited against the ordered V2 migrations.
- Only the approved upgrade migrations will be applied; the baseline and fake
  seeds are excluded.
- Production data-preservation behavior is documented for every migration.
- The full regression checklist in `docs/VERSION_2_PLAN.md` passes on staging.
- A post-release production smoke test and rollback decision owner are named.

If any gate is missing, keep V2 on staging.

## Facility-Platform Final Review — 2026-12-05

Merge the facility-platform PR into `v3-development`, verify the combined diff
(including any maxes changes), apply only migrations missing from production,
and then merge the verified integration branch into `main`. Do not replay a
migration merely because an older GitHub conversation is still open. Local
Git history is not proof of what was applied manually in SQL Editor.

The final review fixes require no additional migration:

- Facility selection skips a denied (`42501`) membership and continues to other
  facilities. Unexpected/network failures still surface as errors.
- Testing Day groups and members use configured `program_key` labels, including
  Recovery and other custom programs, with legacy member-type fallbacks.
- Finish failures share the success-feedback key so successful retries clear
  the persistent error; legacy action-key notices are also dismissed on retry.
- `tests/facility-review-regressions.test.mjs` exercises these cases.

Earlier Copilot comments are covered by the final implementation:

| Review comment | Final evidence |
| --- | --- |
| Support access needs audited expiry/revocation | `20261128120000_harden_facility_access_and_support_expiry.sql` enforces a one-hour support deadline/current owner status, with explicit audited entry/exit and membership restoration. `20261130120000_expose_current_support_access_status.sql` supports expiry feedback. |
| Legacy direct membership insertion bypasses signup | `20261117120000_harden_facility_onboarding.sql` drops the legacy self-insert policy. |
| Auth test expects an old signup cache token | `tests/auth-reliability.test.mjs` expects `facility-admin-invites-1`, matching `signup.html`. |
| Newly created facilities lack habit definitions | `20261117120000_harden_facility_onboarding.sql` seeds shared definitions through a module trigger and repairs active empty catalogs. |
| Authenticated role cannot execute platform-owner helper | The onboarding hardening migration grants `authenticated` EXECUTE on the boolean helper. |
| Member workout date initializes before facility context | `initMemberPage` resets selected dates/month after approved access/configuration loads. |
| Archived facility creates a pending/dashboard loop | `setupPendingPage` checks facility/program availability before redirecting an approved membership. |
| Workouts and Testing Days need independent gates | `member-training.html` gates each section and Performance control; `applyFacilityFeatureVisibility` applies their individual module requirements. |

Production migration checklist for the facility track (timestamp order):

1. `20261108150000_add_platform_owner_foundation.sql`
2. `20261108160000_add_facility_configuration.sql`
3. `20261108170000_add_facility_aware_signup.sql`
4. `20261108180000_add_platform_facility_provisioning.sql`
5. `20261108190000_add_platform_admin_invites.sql`
6. `20261117120000_harden_facility_onboarding.sql`
7. `20261117133000_require_active_facility_for_staff_invites.sql`
8. `20261117200000_add_facility_themes_and_program_features.sql`
9. `20261118120000_add_flexible_facility_programs_and_registration.sql`
10. `20261121190000_add_facility_style_customization.sql`
11. `20261128120000_harden_facility_access_and_support_expiry.sql`
12. `20261130120000_expose_current_support_access_status.sql`
13. `20261204120000_edit_program_launch_schedules.sql`

This is a checklist, not a command to run all thirteen. Confirm existing
production application records and skip already-applied files. It assumes the
previously released workout-program migrations through `20261116120000` are
present, as reported in the release conversation. Any separately merged maxes
migrations must be included according to their dependencies; they are not
covered by this facility-only list.

Derek reported the staging schedule-edit rollback check passed on 2026-12-04.
The production application state has not been independently checked here.
After deployment, check facility selection, custom-program Testing Day labels,
a Finish error followed by a successful retry, login, schedule edits, and
member workout/goal logging. Keep name/domain changes separate from this release.
