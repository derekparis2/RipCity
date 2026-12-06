# Codex Handoff - Rip City App

This file is the quick-start context for future Codex sessions. Read this before changing code.

## Current Repo / Branch Setup

Project folder on Derek's Mac:

- `/Users/derekparis/RipCity-App`

Git branches:

- `main` = live production branch deployed by Netlify.
- V2 is complete and deployed.
- `v3-development` = shared integration branch for Version 3.
- Derek and Sam create focused feature branches from the latest
  `v3-development` and merge reviewed work back into it.
- Production hotfixes branch from `main` and are merged back into
  `v3-development` after release.
- Follow `CONTRIBUTING.md` for the shared branch, review, migration, and merge
  workflow.

Netlify:

- Production deploy should point at `main`.
- The separate staging site is `https://onebetterperformance-staging.netlify.app`; verify its
  current deploy-branch setting before relying on the stable integration URL.
- Pull requests may receive Netlify Deploy Previews after Netlify sees a push
  to the PR branch. Preview frontends share the fake staging database.
- Follow `docs/STAGING_RELEASE_CHECKLIST.md` for preview, migration, recovery,
  and post-deploy checks.
- `codex-ui-polish` was the old production branch name and has been retired/deleted after `main` was updated.

Before production changes:

1. Make small fixes on `main` only when they are needed for the live beta.
2. Put larger product work on `v3-development` feature branches.
3. Merge `main` into `v3-development` after hotfixes so V3 does not fall behind production.

## Files To Read First

Before making product/code changes, read:

- `docs/BUILD_PLAN.md`
- `docs/VERSION_3_PLAN.md`
- `docs/V3_BACKLOG.md`
- this file

Read `docs/VERSION_2_PLAN.md` only when checking shipped V2 decisions or
protecting existing behavior.

For database/RLS work, also inspect:

- `docs/SUPABASE_SETUP.md`
- `docs/PRODUCT_DECISIONS.md`
- `docs/PERMISSIONS_MATRIX.md`
- `supabase/migrations/`
- `sql/README.md` and `sql/diagnostics/`

For historical V2 package status, read `docs/V2_BACKLOG.md`.

## Big Product Direction

Rip City is the first beta facility, not the full product identity.

The real product should become a customizable coaching/member platform for many facilities. Facilities should eventually be able to choose modules, colors, logo, groups, member types, terminology, and setup options without custom code every time.

Core direction:

- Facility-isolated platform foundation first.
- Rip City configuration second.
- Rip City athletes and H2K members share the V2 habit module; future facilities
  decide whether to enable an equivalent module in V3.
- Facility data must stay isolated.
- Facility coaches/admins should only manage their own facility.
- Members should only see their own facility experience.
- V2 uses one active facility membership per account. Future platform and
  baseball-development work is defined in `docs/VERSION_3_PLAN.md`.

## Current Release State

See `docs/VERSION_2_PLAN.md` for detailed product requirements and
`docs/V2_BACKLOG.md` for the maintained implementation order and status. The
V2 is complete and live on `main`. All unfinished feature ideas were moved to
`docs/VERSION_3_PLAN.md`.

The current production workflow hotfix adds recoverable auth timeouts and
reference IDs, blocks member navigation to coach-only shells, supports
multi-date assignment for both new and existing workouts, filters created
workouts by assigning staff member, preserves announcement author names, and
adds scalable Testing Day group/creator filters plus guarded removal of days
without saved outcomes.

Testing Day results remain staff-entered. Members may view only their own
official outcomes and cannot submit or edit Testing Day results.

Member Training separates Schedule from Performance without adding another
bottom-navigation destination. Schedule contains the workout calendar and
upcoming Testing Days; Performance contains comparison cards and searchable
completed Testing Day history.

The coach/admin member profile now separates Overview, Goals, and Performance
without changing its URL or data access. Overview contains the compact member
summary and weekly habit/workout history, Goals contains staff goal management,
and Performance contains Testing Day comparisons and official result history.

New V3 feature branches start from current `v3-development`. The V2 production
release and its ordered production migration sequence are complete.

Current V3 work:

- Strength maxes and percentage-based workout programming remains Package 1
  and the next production release gate. Sam is implementing that package.
- Testing Comparisons and focused member/coach Performance views are complete
  on `v3-development` through PR #26 (2026-11-08). No schema migration was
  required, and a most-improved leaderboard was intentionally excluded.
- Derek is beginning the independent facility-platform track on
  `derek/facility-platform`. It starts with stored owner-only authorization for
  Derek and Sam, then facility creation/configuration, followed by a complete
  fake second-facility launch rehearsal in staging.
- The first facility-platform foundation migration
  (`20261108150000_add_platform_owner_foundation.sql`) was applied to staging on
  2026-11-08. Dedicated `rcplatform@example.com` and
  `alphaplatform@example.com` fixtures were created, and the focused platform
  authorization/isolation suite passed completely. Platform owners can list
  facilities and enter an explicitly assigned facility-admin experience, but
  cannot bypass member RLS or create facilities directly yet.
- Facility-platform work may proceed in parallel because it must avoid Sam's
  workout/max schema and builder files. Package 1 should still be released to
  `main` without waiting for the facility track.

Current signup-link decision:

- Preserve the V1 coach workflow that copies Athlete, H2K, or general signup links.
- Those member links remain reusable for group emails, and every resulting
  signup still requires approval.
- Coach onboarding is separate: a facility admin creates a seven-day,
  single-use link; claiming it creates pending coach access; and a facility
  admin must approve it. `facility_invites` powers only this secure coach flow.
- The coach-invite implementation is on `derek/facility-access`. Its migration
  was applied to staging and all 12 coach-invite/RLS checks passed on
  2026-10-16. The staging browser flow also passed that day.
- Copilot review produced a follow-up hardening migration,
  `20261016200000_harden_secure_coach_invites.sql`. It was applied to staging
  on 2026-10-16, and the expanded 14-check coach-invite suite passed. The
  updated UI uses its server-side invite RPC.
- A second Copilot hardening pass produced
  `20261016201500_lock_down_coach_invite_writes.sql`. It was applied to staging
  on 2026-10-16, and the expanded 16-check suite passed.
- The same branch adds status-specific blocked-account messaging and admin-only
  coach deactivation/reactivation. These updates reuse existing membership rows
  so account, member-profile, group, and historical relationships remain intact.
  The expanded 25-check account-lifecycle suite passed on 2026-10-23 after
  admin-only member lifecycle enforcement was applied. It proves ordinary
  coaches cannot approve or deactivate members and restores all temporarily
  changed fake-account statuses.
- `20261023120000_add_group_creator_permissions.sql` was applied to staging on
  2026-10-23. All 15 group-ownership checks passed, proving coach-owned removal,
  full facility-admin management, and cross-facility denial; fixtures were
  cleaned up.
- `20261023180000_add_workout_attribution_rpc.sql` was applied to staging on
  2026-10-23. The focused athlete-habit and attribution checks passed: Rip City
  athletes can use shared habits, authorized members receive creator/assigner
  display names, another facility is denied, and facility coaches retain shared
  workout visibility. Production received this migration during the V2 release
  on 2026-10-23.
- `20261023210000_admin_assign_signup_groups.sql` was applied to staging on
  2026-10-24. Its focused checks passed: pending athletes cannot self-assign,
  ordinary coaches cannot approve, cross-facility groups are rejected, direct
  group-less approval is blocked, and a facility admin atomically assigns the
  initial group and approves the athlete. The test restored the pending fixture
  and removed its temporary group. The migration was promoted after staging
  verification.
- `20261024120000_admin_assign_all_member_signup_groups.sql` extends that
  workflow to H2K members with matching H2K/shared-group validation. It was
  applied to staging on 2026-10-24, and all 19 expanded athlete/H2K checks
  passed with both fixtures restored and temporary groups removed. The
  migration was promoted after staging verification.

Production Supabase audit status:

- A read-only live audit was completed on 2026-08-08 and is recorded in
  `docs/SUPABASE_AUDIT_2026-08-08.md`.
- The verified initial migration recreated all 21 public tables and passed the
  full staging verification suite on 2026-08-16.
- Production has no recorded Supabase migrations and the Free plan provides no
  scheduled dashboard backups.
- Production received the reviewed V2 migration sequence after the staging
  checks, backup, and restore rehearsal passed.

## Completed V2 Cleanup Track

Derek wants a cleanup pass before the app grows too much.

Important cleanup goals:

- SQL organization completed 2026-08-16: active migrations now live under
  `supabase/migrations/`; diagnostics and clearly labeled archives live under
  `sql/`.
- Keep current guidance easy to find and move useful completed version notes
  into `docs/archive/`; delete obsolete notes that Git history already preserves.
- Add helpful comments around complicated Supabase, RLS, assignment, habit scoring, workout logging, and aggregation logic.
- Reduce repeated code where it is safe.
- Split huge JS files only when it clearly improves maintainability.
- Do not do broad formatting-only rewrites unless agreed first.
- Preserve production behavior.

## Staging Supabase Direction

Continue using the separate Supabase staging project before risky V3 schema or
product changes.

Current status:

- The staging project was created on 2026-08-16 as **Rip City Staging**.
- Staging project reference: `xjgmjliqqkhfnqphigbk`.
- Automatic RLS is enabled.
- Staging previews and local staging tests use the staging configuration in
  `js/shared/supabaseClient.js`; `main` remains connected to production.
- The repository-generated baseline was installed and fully verified on
  2026-08-16: 21 public tables, 194 columns, 55 indexes, 93 public-table RLS
  policies, 18 private helpers, required Storage setup, and all expected grants
  and Rip City starter configuration passed.
- Staging currently has nine documented fake Auth users plus fake workout and
  activity data used for V2 testing. Continue using only fake people and
  activity data.
- Staging Auth uses `https://ripcitystaging.netlify.app` as its Site URL and
  allows the stable staging domain, all Netlify Deploy Preview subdomains, and
  optional localhost port `3000`. Email signups are enabled; email confirmation
  and anonymous sign-ins are disabled.
- The staging-only two-facility seed passed on 2026-08-28. Rip City has its five
  groups and six H2K habits; Test Facility Alpha has two athlete groups and no
  H2K habits.
- The staging test-account fixture started with nine fake profiles and ten
  memberships. The obsolete Alpha membership for `rccoach@example.com` was
  removed from the maintained fixture on 2026-10-18; each of the nine V2 test
  identities now belongs to one facility.
- The optional leaderboard demo fixture is maintained at
  `supabase/seeds/staging/v2/03_leaderboard_demo_data.sql`. Its original version
  was applied on 2026-10-15. The current repeatable version gives the separate
  H2K and athlete tabs equivalent habit scores, ties, streaks, and no-score
  states while retaining workout assignments for workout-review QA. It was
  refreshed and verified on 2026-10-23 with 10 display-only members, 1,464
  fixture habit logs, 50 fixture assignments, and 38 completed assignments.
- Manual role smoke tests passed, followed by all 45 automated read-only RLS
  checks. The shared pending/inactive message is being replaced by distinct
  lifecycle states on `derek/facility-access`; facility selection is V3 scope.
- The unilateral-exercise migration was applied to staging on 2026-09-14 and
  later included in the verified V2 production release. It adds non-null
  `is_unilateral` flags to exercise templates and workout exercise snapshots.
- The approved Vertical Jump and medicine-ball catalog migration
  (`20260914220000_correct_jump_and_med_ball_exercise_defaults.sql`) was applied
  successfully to staging on 2026-09-14. Staging now has 88 Rip City starter
  exercises; the correction was later promoted in the verified V2 release.
- The follow-up approved exercise-input audit migration
  (`20260914223000_apply_approved_exercise_input_audit.sql`) was applied and
  verified successfully in staging on 2026-09-14. It does not rewrite existing
  workout snapshots and was later promoted in the verified V2 release.

Goal:

- Production Supabase remains connected to the live V1 beta.
- Staging Supabase is used for V3 schema changes, RLS testing, fake users, fake
  facilities, fake workouts, vendor-import fixtures, and destructive cleanup
  tests.

Database change flow:

1. Create migration file in repo.
2. Run it on staging.
3. Test coach, H2K member, athlete, and pending-user flows.
4. Confirm RLS still blocks unauthorized access.
5. Only then run the approved migration on production.

## Live Beta Notes

Current live beta is being used by Rip City coaches/members.

Be careful with production:

- Do not run destructive SQL against production.
- Do not change production schema without an explicit migration and checklist.
- Do not break signup, login, approval, workout builder, member dashboard, workout session, habit logging, profile, or RLS.
- Small reviewed live fixes can go through `main`; V3 features belong on
  branches from `v3-development`.

## Known Product Decisions

Goals:

- Members can create their own goals.
- Coaches can create goals for facility members.
- Members only see their own goals.
- Coaches can see member-created goals in their facility.
- Members can fully edit/delete their own goals.
- Members can only update status on coach-created goals.
- Completed goals should be collapsed so pages do not get bulky.

Leaderboards:

- Member-facing leaderboards show top 5 only.
- Members can see their own rank if not top 5.
- H2K and athlete leaderboards should be split for members.
- Coaches can see both within their facility.
- Tied scores share rank.
- Rows should show full name and profile picture.
- H2K and athlete habit streaks count consecutive days with at least 4 checked
  behaviors.
- Both programs use the same approved habit metrics while their leaderboard
  membership remains completely separate.
- Rolling 4-week habit average is important to the coach.

Workout assignments:

- Multiple active coaches/admins in the same facility may assign authorized
  workouts, including workouts created by another coach.
- Member and coach views should show the assigning coach using the existing
  `workout_assignments.assigned_by` relationship.
- Member and coach views should separately show the workout creator using
  `workouts.created_by`; members must receive only authorized display names.
- Add database-safe duplicate prevention and same-facility/cross-facility
  multi-coach staging tests before production release.

Coach onboarding:

- Derek/platform owner creates the facility and establishes its first admin.
- Facility admins create/invite or approve additional coaches for their own
  facility.
- Ordinary coaches can review pending member requests but cannot approve,
  reject, deactivate, reactivate, create, or promote facility memberships.
  Facility admins own every account-lifecycle decision in V2.
- Facility admins manage all groups. Coaches may create groups and add members,
  but can delete a group or remove existing members only from groups they
  created. Null-owned seeded/legacy groups are admin-managed.
- A shared signup link never grants an elevated role without admin approval.

Testing Days:

- `derek/testing-days` adds the separate coach/admin scheduler, ordered test
  battery, reusable definitions, deduplicated group/individual roster snapshot,
  and assigned member Training schedule.
- Coaches and admins enter one official result per participant/test pair through
  a transactional RPC and may work athlete-first or test-first. They may mark
  an athlete absent or a test Not Tested, and cannot finish the day while any
  outcome is unexplained. Members can read only their own official outcomes;
  direct writes and member entry remain denied. Multiple attempts and
  leaderboard eligibility remain pending.
- Completed days remain searchable by day, date, group, participant, or test.
  Staff can review results by athlete or ranked test and reopen result entry to
  correct the canonical result. Member Training highlights assigned Testing
  Days on the calendar and keeps a newest-first, searchable, collapsible history
  below it.
- PR #26 completed the first V3 advanced-testing package on
  `v3-development`. The shared migration-free comparison engine uses the
  earliest official result as baseline, the immediately previous official
  result as prior, and the best official result as PR while respecting
  higher/lower ranking direction. Member and coach Performance views are
  searchable, collapsed, and paginated. Completed-day staff review also shows
  change from prior, while first results show no comparison. Multiple-attempt
  rules and any testing-leaderboard expansion require a separate future
  decision.

Coach notes / announcements:

- Coach notes are private/internal.
- All facility coaches/admins can read notes.
- Coaches can only edit/delete their own notes.
- Announcements are visible to members and show who they are from.
- Announcements can target facility, group, or member.
- Members can dismiss announcements.
- Coach profiles need name/profile picture for announcements/community.

## Derek / Sam Contributor Workflow

Sam is now an active contributor. Derek and Sam are building the product
together and may both work across frontend code, migrations, RLS, and staging.
Neither contributor is limited to one technical area.

- Use a separate feature branch for each focused unit of work.
- Open a draft pull request into `v3-development` after the first commit.
- Communicate before applying staging migrations or changing shared Supabase
  behavior.
- Keep one active staging schema migration in flight at a time.
- Have the other contributor review and test before squash-merging.
- Keep `main` as production and merge approved production hotfixes back into
  `v3-development`.
- Follow `CONTRIBUTING.md` as the maintained source of truth.

## Local Dev Notes

Derek renamed the folder from `RipCity-Version1` to `RipCity-App`.

If a Codex session still has old workspace permissions, it may need approval to edit files in the new path. Starting a fresh Codex session from `/Users/derekparis/RipCity-App` should fix that.

Common local testing:

- VS Code Live Server often runs on port `5500`.
- The shared local server runs on port `3000`; stop it when not needed.
- Use `git switch v3-development` before starting V3 feature branches.

Update (2026-11-17): Workout Planner and reusable programs are merged into
`v3-development` and `main`; Derek reported successful production SQL
application and live smoke tests. Sam continues strength-max work. The active
facility-platform branch is now being integrated and reviewed for facility
editing and new-facility onboarding, followed by staging verification.

Update (2026-12-04): Derek approved AI-assisted workout drafts as the next
feature track after the current facility-platform release, followed by program
drafts once workout quality is validated with the strength coach. Reuse the
existing builders, facility exercise library, permissions, and maxes system;
require explicit coach review/save/assignment. See Packages 1C–1D in
`V3_BACKLOG.md` and “AI-Assisted Workout And Program Drafting” in
`VERSION_3_PLAN.md`. The current release is not blocked on AI implementation.


## OneBetter Branding — 2026-12-05

- `codex/onebetter-branding` branches from `v3-development` for the proposed
  OneBetter Performance identity, pending Sam’s final name review.
- Shared login, facility-code registration, facility selection, and owner
  platform pages use the OneBetter wordmark. The slogan is “Better than yesterday.”
- Facility branding, including Rip City’s current appearance, remains separate.
- Staging was renamed in Netlify and its Supabase auth URL configuration was
  updated by Derek; he reported successful staging auth/link checks.
- Production URL/environment detection and redirects are unchanged. The old
  staging hostname has no redirect project configured. Keep production hostname
  recognition and Supabase auth URL updates coordinated with any later rename.
- Legal document wording and acceptance versions are unchanged in this visual
  branding pass; review those separately before broader platform onboarding.

## AI workout draft preview — 2026-12-06

- Active feature branch: `derek/AI-workout`, from synced V3 after domain release.
- Workout Builder has an opt-in Draft with AI panel: group selection, generation,
  revision, safe text preview, explicit Use Draft, then existing save/assignment.
- `netlify/functions/ai-workout.mjs` verifies the caller via user JWT/RLS and
  current facility access; only active facility-library template IDs are accepted.
- Gemini is the trial provider; disabled by default. Staging environment variables
  and tester profile allowlist must be configured before live generation.
- Read `docs/AI_WORKOUT_SETUP.md` for configuration, limitations, and manual QA.
- 39 local test files pass, including mocked endpoint and UI-flow checks. No real
  provider request, staging deployment, or production activation has been done.
- No migrations required. Sam's maxes package remains separate; AI does not
  calculate maxes or percentage-based prescriptions. Program generation is later.


### AI scope expanded before merge — 2026-12-06

Derek requested full program drafts, proposed new library exercises, and long
instructions before merging `derek/AI-workout`. Generation/revision remain
read-only; the preview shows all weeks, workout prescriptions, and proposed
new exercises. Explicit full-program approval uses `save_ai_program_draft` to
save all new library entries/workouts/program items atomically without a launch.

- New migration: `20261206120000_save_ai_program_drafts.sql` (not applied here).
- New rollback check: `sql/diagnostics/test_ai_program_drafts.sql` (not run here).
- Effective staff access is now explicitly checked through the existing
  `get_current_facility_staff_access` RPC, so empty libraries can support new
  proposed exercises without allowing expired support sessions.
- 39 local test files pass, with expanded endpoint/UI checks for programs.
- Derek reported the original single-workout staging test passed; this expanded
  scope needs a new staging pass before production. Existing Netlify variables
  and pilot allowlist are reused. Read `AI_WORKOUT_SETUP.md` for current limits.


### AI entry points — 2026-12-06

Program generation now lives only in Workout Planner → Programs → Draft Program
with AI. Workout Builder retains Draft Workout with AI for one session. Both
pages reuse `ai-draft.js`, with fixed page-specific draft modes. Program approval
refreshes the Programs/workout library in place without using builder-only globals.
No further migration is needed for this relocation.


### AI large-program capacity — 2026-12-06

Derek's detailed 4-week/16-session H2K prescription exceeded the original
12-workout/120-exercise limits. Program drafts now use a resumable plan +
per-session coordinator, with progress, cancellation, and 15-second request
pacing. Caps: 32 distinct workouts, 32 schedule slots, 960 exercise rows, 8 weeks.
No partial package can be approved; existing drafts/builders stay unchanged.

- Apply forward migration `20261206140000_expand_ai_program_capacity.sql` after
  the already-applied program-save migration; do not rerun/edit the old one.
- Run the updated `sql/diagnostics/test_ai_program_drafts.sql` in staging: it now
  includes 16 distinct sessions and more than the old 120 exercise rows.
- 40 local test files pass. Expanded SQL/live-provider checks are still pending.


### AI post-release hotfix — 2026-12-06

`codex/ai-exercise-reference-fix` branches from latest `origin/main`; the original
AI branch has already merged. It addresses generated library reference failures
(short aliases resolve to local UUIDs; verified local templates win mixed
existing/new fields). Unknown/foreign IDs remain rejected.

Derek also requested removing group selection from both AI forms. Generation
and program approval are facility-scoped and unassigned; recipients are chosen
through existing assignment/launch actions afterward. Apply new forward migration
`20261206160000_allow_unassigned_ai_program_drafts.sql` before using the new
program approval UI. Rerun `sql/diagnostics/test_ai_program_drafts.sql`, which
now covers null-group saves and idempotent retries. SQL was not executed here.
All 40 local test files pass.


Automatic recovery was added to the same hotfix: two retries per temporary
generation failure (15s/30s), maximum six per program run. Quotas, permissions,
configuration errors, and provider refusals stay paused; Stop interrupts waits.
All 40 local test files pass, including provider error classification and retry
limits. This retry change needs no additional migration beyond the previously
listed unassigned-program migration.
