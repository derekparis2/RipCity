# Background AI drafts — staging rollout

Branch: `codex/ai-generation-testing`.

Background mode is opt-in. Without `AI_BACKGROUND_ENABLED=true`, the existing
foreground generation and same-tab session checkpoints remain in use.

## Setup order

1. Apply `supabase/migrations/20261207220000_ai_generation_jobs.sql` to **staging**.
2. Apply `supabase/migrations/20261207230000_ai_job_progress_totals.sql` so queued/planning notices know the selected total. Then run `sql/diagnostics/test_ai_generation_jobs.sql` in staging. It uses only
   fake test accounts/facilities and rolls back all changes. It requires the
   existing `rcadmin@example.com`, `rcathlete@example.com`, Rip City facility,
   and another active fake facility. Codex has not executed this SQL remotely.
3. On the staging Netlify project, keep all existing Gemini/Supabase/pilot
   allowlist variables and add `AI_BACKGROUND_ENABLED=true` for Functions,
   including the deploy-preview context if testing a PR preview.
4. Deploy this branch. Confirm `/.netlify/functions/ai-generation` reports
   `{"enabled":true}` and `ai-generation-background` appears as a background
   function. No service-role key, additional API key, or notification permission
   is needed. Do not enable production until staging passes.

## Coach experience

- Generate starts a private server job. Navigating to Workout Builder or another
  coach page, switching tabs, or closing the page does not run the coordinator
  in the browser anymore.
- Accepted workouts are checkpointed in Supabase. The AI Drafts notices on all
  nine coach pages poll approximately every 15 seconds while a page is open.
- Ready or failed jobs produce an in-app notice linking to the original draft,
  facility, and Programs/Workout Builder page. With the app closed, no push,
  email, or OS notification is sent; the notice is available on return.
- Open a ready draft to review every workout. Explicit Use Draft or Approve &
  Save is still required. Generation never saves library entries, workouts,
  programs, assignments, or launches. Only its private draft job is stored.
- Pause revokes the worker lease; an already-running provider request may finish
  but cannot publish its result. Resume claims the saved job and continues from
  the last accepted session. Failed jobs require an explicit Resume, including
  quota failures. Duplicate delivery cannot restart failed/paused/ready work.
- One queued/running job per coach prevents accidental parallel programs.
  Completed/failed/paused jobs remain private to their creator and require
  current facility staff access. Notifications can be dismissed.
- Requests use the initiating coach's short-lived JWT with the existing staff,
  module, facility, environment, and pilot-allowlist checks. JWTs are never
  persisted in job rows. If auth expires, sign in and resume using a fresh session.
- Unexpectedly terminated workers are surfaced as resumable failures when the
  inbox next polls after their three-minute lease expires. Dispatch failures
  keep the job ID; they never silently discard its saved progress.
- Job contents are cleared after explicit discard/use/save. Other abandoned
  jobs expire after seven days and are deleted on the owner's next inbox poll.
  Existing local-only progress remains foreground until completed or discarded;
  enabling background mode does not silently restart that work.

## Netlify execution

Netlify documents Background Functions on credit-based Free/Personal/Pro and
Enterprise plans, a 15-minute execution limit, and a 256 KB invocation payload.
The worker sends only the job UUID in that payload and loads the draft through
an authenticated RPC. It checkpoints and dispatches another invocation after
roughly ten minutes if more sessions remain. Continuations forward a transient
JWT only to the validated same-site origin; no auth token enters the database.

This consumes the existing Netlify compute allowance and Gemini quota. It does
not enable paid billing or use a paid provider fallback. Confirm the staging
project uses a supported plan and observe compute usage during the pilot.

References:
- https://docs.netlify.com/build/functions/background-functions/
- https://docs.netlify.com/build/functions/configuration/
- https://docs.netlify.com/build/functions/usage-and-billing/

## Required live staging checks

1. Start the 16-workout reliability prompt. After two workouts, navigate to
   Workout Builder, then Coach Dashboard. Progress must continue in AI Drafts.
2. Open the ready notice. Check all 16 workouts and exact weekly prescriptions
   against the prompt before approving anything.
3. Reload the page and reopen the notice; the same preview and approval identity
   must remain. No program/workout/library/assignment should exist from generation.
4. Pause a running job, navigate away, return and Resume. Previously completed
   sessions must remain; there must be no second concurrent job.
5. If Gemini fails, open the failed notice, capture its message, and Resume.
6. Switch to another account/facility; private drafts must not be exposed.
7. Approve a disposable staging program once. Verify ordinary program launch
   still requires the coach to choose recipients and a start date.
8. Review Netlify background-function logs and Gemini usage. Do not share JWTs,
   keys, or full request headers when reporting an error.

Local verification includes worker mocks for durable completion/failure/resume,
leases and duplicate delivery, Pause, ten-minute continuation, environment
isolation, notification links/acknowledgement, and UI no-auto-save behavior.
These do not execute PostgreSQL/RLS or prove Netlify background execution; the
rollback SQL and live staging checks above remain required.

For production, apply the same migration only after these checks pass, deploy,
then enable `AI_BACKGROUND_ENABLED=true` in the production site's Functions
context. Existing production Supabase values and profile allowlist stay separate.
To turn off new background jobs, disable this flag and redeploy; saved job rows
remain available for diagnosis. Pause running jobs before disabling the pilot.

## Exercise consistency and title normalization

Each accepted session records the coach-requested exercise name and canonical
source. Later session requests carry a compact list of these choices (no sets,
reps, or prior weekly dose). The endpoint revalidates every source against the
current facility library before provider use and preserves the selected source
when that same requested movement appears again. Choices are reconstructed
from checkpoints, so background continuation and manual Resume retain them.

Only narrow spelling aliases (DB/dumbbell, one-arm/single-arm) are normalized.
Different equipment, incline/flat, or other movement variants remain separate.
Explicit requested free-weight equipment is retained in coach notes when using
a generic library entry. Workout titles receive one canonical week/day prefix.
This change needs no additional migration beyond the background jobs migration.

The full 16-workout test prompt is a temporary QA artifact outside the repository.

## Deploy Preview startup correction

The worker authorizes the main site and this project's recognized preview/
immutable-deploy hostnames using runtime `URL` and `SITE_NAME`. It does not
require build-only `DEPLOY_URL`/`DEPLOY_PRIME_URL` values. Early origin, auth,
environment, and claim failures now produce a stage-only log without tokens.
After deploying this correction, open the existing failed/paused job and Resume;
there is no need to create another draft or change any credentials.

## Four-workout generation pilot

Background program jobs generate up to four complete workouts per provider
request, sequentially. A clean 16-session run uses one planning request and
four batch requests (five total), versus nine total with two-workout batches
or 17 total with individual sessions.
This is fewer generation steps, not a measured wall-clock speed guarantee.
Provider schema fallback, output generation time, overload and retries can
still add time or requests. Foreground/older jobs retain the single-session API.

Each batch carries the full prompt, exact requested week/day slots, verified
exercise choices, and slot-specific revision context. The server validates
every workout, rejects missing/duplicate/foreign sessions or exercise references,
normalizes ordering, and shares exercise choices within the batch. Only a fully
validated batch enters the completed checkpoint. Per-workout limits stay intact.

Malformed, truncated, oversized, or otherwise invalid batches automatically
switch that job to single-session generation. Existing completed sessions are
kept; neither half of an invalid batch is accepted. This fallback is checkpointed
and survives Resume or worker continuation. Quota, permissions, configuration,
refusals and provider overload do not trigger splitting; existing retry rules apply.
A provider deadline on a batch also triggers individual-session fallback.
Batches of three/four allow 16,000 output tokens; one/two allow 12,000. All
batches use a 60-second provider deadline inside
the background worker. Batches remain paced at least 15 seconds apart.

No migration or new credentials are required for batching. To opt out, set
`AI_PROGRAM_BATCH_SIZE=1` on the Netlify Functions context and redeploy. Set it
to `2` to retain the previous two-workout batches. Without either override,
background jobs use four-workout batches. Test the same 16-session
prompt in staging, record elapsed time, and compare all prescriptions before release.

## Draft quality guards

Generated descriptions that reproduce block/exercise lists are rejected for
regeneration, not silently summarized, so constraints cannot be lost. Explicit
coach-supplied descriptions remain intact. Rest fields drop repeated leading
Rest labels without changing their duration or placement.

When the prompt includes an explicit `Available equipment:` line, common
free-weight alternatives in notes are narrowed to listed equipment. A mandatory
unavailable variant is rejected instead of substituted. Without a clear
inventory, the code does not invent one; provider instructions and coach review
still apply. Isolated, AI-added rep-reserve sentences on timed exercises are
removed; mixed instructions that cannot be safely separated are regenerated.
Explicit coach instructions remain authoritative. These checks run for single
workouts, program sessions, and batches, before preview/checkpoint acceptance.

## Each-side prescriptions

Apply `supabase/migrations/20261208230000_ai_program_each_side.sql` before
testing AI program approval with the Each Side toggle. It preserves the existing
atomic save and authorization checks while storing `is_unilateral` on every
workout exercise. Legacy targets such as `8 per side` are normalized at preview
and approval. This does not modify already saved workouts or existing imports.

Apply `supabase/migrations/20261208233000_ai_program_tempo.sql` for dedicated
tempo persistence on AI program approval. Apply it after the each-side migration.
Omitted tempo remains empty; this does not backfill or alter existing workouts.

## Twelve-week AI programs

Apply `supabase/migrations/20261213220000_expand_ai_programs_to_twelve_weeks.sql`
after the existing AI migrations. Both background job creation and atomic
program approval support 1–12 weeks, up to 84 scheduled/unique workouts and
2520 exercise entries. Each workout retains its existing limits. Large plans
receive a larger planning output budget; batches, checkpoints and worker
continuations remain unchanged. Validate in staging before production.
