# AI workout drafts: staging preview

Branch: `derek/AI-workout`. The program-save extension requires migration
`20261206120000_save_ai_program_drafts.sql` before approving a full program.
No new subscription or paid AI call is required to deploy this disabled preview. Gemini is the initial provider;
model and free-tier availability must be confirmed in your Google AI Studio
account before enabling it. Do not enable paid billing merely to run this trial.

## Setup

1. Create a Gemini API key in Google AI Studio. Keep it out of chat, Git, and
   browser code. Choose a supported text model with a free quota in your account.
2. In the **staging Netlify site**, set these environment variables with Functions
   scope, including deploy-preview context if testing the branch preview:

   - `AI_WORKOUT_ENABLED=true`
   - `GEMINI_API_KEY` = the secret API key
   - `GEMINI_MODEL` = the exact model identifier selected in AI Studio
   - `AI_SUPABASE_URL=https://xjgmjliqqkhfnqphigbk.supabase.co`
   - `AI_SUPABASE_PUBLISHABLE_KEY` = staging's publishable key
   - `AI_WORKOUT_ALLOWED_PROFILE_IDS` = comma-separated profile UUIDs of the
     approved coach/admin testers (find these in staging `public.profiles`)

3. Redeploy. Netlify automatically discovers `netlify/functions/ai-workout.mjs`.
   The frontend calls `/.netlify/functions/ai-workout`; plain static HTTP servers
   cannot execute this endpoint. Local integration needs Netlify Dev.
4. Leave production disabled. Production would require its own explicitly
   configured production Supabase values and tester allowlist after review.

Without configuration, generation returns a clear unavailable message and the
normal manual builder remains usable. Environment mismatches fail closed.

## Coach flow

Open Workout Builder → Draft Workout with AI. For a full program, use
Workout Planner → Programs → Draft Program with AI. Select a group (or mention its exact name
in the prompt), describe the workout, and Generate Draft. Review the returned
blocks, then type another instruction and Revise Draft. “That's good” directs
the coach to the explicit Use Draft action without another AI request.

Use Draft loads a new workout into the existing builder and selects the group.
It asks before replacing unsaved builder changes. Review the dates, recipients,
and prescription, then use the existing Save Draft or Create & Assign action.
Generation and revision never write database records. Single-workout import
uses the existing builder save flow. Explicit program approval atomically saves
the new exercises, workouts, and reusable program; it never launches or assigns it. AI drafting is
not available while editing a program slot or calendar occurrence.

## Data and limits

- Staff JWT is verified by Supabase. Current facility role, active facility,
  workout switches, selected group, and exercise library are checked server-side.
- RLS-protected template reads enforce current staff/support access.
- The provider receives the request, group label, exercise names/types/equipment,
  and the prior draft. No member roster, names, emails, maxes, or histories are
  fetched or sent automatically. Coaches must not paste personal information.
- Google free-tier data may be used to improve products; the panel states this.
- Existing exercises must match active template IDs from this facility. Missing
  requested exercises can be proposed with a name, input type, description,
  equipment, and category; the preview labels them New exercise. They are added
  to the library only on explicit save, with matching names reused and no
  generated video URLs. Discarded/failed drafts do not leave new exercises.
- No short word-count/textarea limit. The endpoint bounds a request to 2,000,000
  characters and the instruction to 150,000; oversized requests are rejected
  without truncation. Provider context/free-quota limits still apply.
- Workout limits: 300 library exercises, 8 blocks, 30 exercises, 10 sets per
  exercise, 6,000 output tokens, provider timeout 25 seconds.
- Program preview limits: 1–8 weeks, 32 scheduled sessions, 32 distinct workouts,
  960 total exercises. Generation first plans the schedule, then generates each
  session separately with a 40-second provider timeout. Requests are paced at
  least 15 seconds apart for the free tier. Progress and Stop/Resume controls
  keep completed sessions in the open tab after errors; incomplete packages
  cannot be approved. Closing/reloading the tab discards unsaved progress.
- Netlify endpoint rate rule: 5 requests/minute/IP. This is an abuse control,
  not a durable per-user daily budget. Initial access requires a server allowlist.
- Provider quota/rate errors stop generation; there is no paid fallback/retry.
  Free allowance depends on the Google project configuration, not this code.

## Verification before release

Automated mocked-provider checks cover staff denial, facility/group isolation,
module switches, malformed/unknown exercises, quotas, revisions, and disabled
configuration. Derek reported successful staging testing of the single-workout feature. The
expanded program/new-exercise flow still requires fresh staging testing.

Manual staging checks still needed after configuration:
- Coach generates an upper-body workout and revises an exercise.
- All generated exercises exist in the selected facility's library.
- Use Draft selects the correct group; dates still require coach review.
- Decline replacement of a dirty builder; existing work remains.
- Generate failure preserves the previous draft and any builder edits.
- Empty library supports explicitly proposed exercises; disabled workouts, member accounts, and expired Admin Mode deny generation.
- Another facility cannot supply groups/exercises to this request.
- Check phone layout; accept only after the strength coach reviews draft quality.

Sources: https://ai.google.dev/gemini-api/docs/pricing,
https://ai.google.dev/gemini-api/docs/structured-output,
https://docs.netlify.com/build/functions/api/


## Restricted production pilot

After a real staging generation, revision, import, and manual assignment check
passes, merge through V3 to main. Keep AI disabled until the live Netlify site
has its own settings. Do not copy staging Supabase settings or test profile IDs.

Production Netlify Functions environment:

- `GEMINI_API_KEY`: preferably a separate key named OneBetter Production Workout AI
  under the same free-tier Google project; separate keys share its quota.
- `GEMINI_MODEL=gemini-3.5-flash-lite` (the model selected for the trial).
- `AI_SUPABASE_URL=https://fdzmfohcuratbuitkwoy.supabase.co`
- `AI_SUPABASE_PUBLISHABLE_KEY`: production's publishable browser key.
- `AI_WORKOUT_ALLOWED_PROFILE_IDS`: only the intended production coach/admin UUIDs.
- `AI_WORKOUT_ENABLED=true` after the other settings are saved.

Redeploy for changed function environment variables. A production coach must
still have current approved facility staff access. Owner status alone is not
a bypass; owners need the existing explicit facility Admin Mode.

Use a generic test draft, revise it, and import without assigning first. Then
let the coach review and explicitly assign an appropriate real session. If the
pilot fails, set `AI_WORKOUT_ENABLED=false` and redeploy; the manual builder
and saved workouts remain available. Apply the program-save migration to production only after its staging checks pass.


## Program approval extension

Apply `supabase/migrations/20261206120000_save_ai_program_drafts.sql` in staging,
then apply `supabase/migrations/20261206140000_expand_ai_program_capacity.sql`
before running `sql/diagnostics/test_ai_program_drafts.sql`. The latter creates only
fake fixtures and rolls them all back. It verifies staff access, isolation,
rollback, new-exercise linking, complete schedules, no auto-launch, and retries.
These SQL checks have been prepared but have not been executed by Codex.

In Workout Planner → Programs → Draft Program with AI, choose weeks and training days. The preview includes
every slot plus every workout's blocks/prescriptions. Revise before approving.
Approval saves the entire package atomically and records a private idempotency
receipt: retrying the same approval returns the same program. Open Programs to
launch through the existing recipient/start-week/conflict workflow.


## Large program generation — 2026-12-06

The pasted H2K FORCE + ELASTICITY prescription requires 16 separate sessions,
which exceeded the original 12-workout/120-exercise package limits. The new
coordinator generates a plan and one complete workout per slot, preserving the
full original prescription on each call. Set 4 weeks and Monday, Tuesday,
Thursday, Friday to match that prompt. Revisions use the original workout for
the matching slot, and still produce a full new preview before approval.

The updated rollback check includes 16 distinct workouts and 160 exercise rows,
covering both previous limits. Codex has not run this expanded SQL check or
the real provider against the H2K prompt. Local tests now cover 40 test files.

No provider quotas were increased and no paid fallback was added. If Google
returns a daily quota error, completed sessions remain in the tab; resume when
the allowance is available. A program takes multiple requests (one plan plus
one per workout), so it uses more of the free allowance than one workout.
