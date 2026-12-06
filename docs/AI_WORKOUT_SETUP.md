# AI workout drafts: staging preview

Branch: `derek/AI-workout`. No database migration, new subscription, or paid AI
call is required to deploy this disabled preview. Gemini is the initial provider;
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

Open Workout Builder → Draft with AI. Select a group (or mention its exact name
in the prompt), describe the workout, and Generate Draft. Review the returned
blocks, then type another instruction and Revise Draft. “That's good” directs
the coach to the explicit Use Draft action without another AI request.

Use Draft loads a new workout into the existing builder and selects the group.
It asks before replacing unsaved builder changes. Review the dates, recipients,
and prescription, then use the existing Save Draft or Create & Assign action.
AI never creates, assigns, updates, or deletes database records. AI drafting is
not available while editing a program slot or calendar occurrence.

## Data and limits

- Staff JWT is verified by Supabase. Current facility role, active facility,
  workout switches, selected group, and exercise library are checked server-side.
- RLS-protected template reads enforce current staff/support access.
- The provider receives the request, group label, exercise names/types/equipment,
  and the prior draft. No member roster, names, emails, maxes, or histories are
  fetched or sent automatically. Coaches must not paste personal information.
- Google free-tier data may be used to improve products; the panel states this.
- Exercises must match active template IDs from this facility; descriptions,
  videos, and input types come from the trusted library, not generated URLs.
- Limits: 1,500-character instruction, 300 library exercises, 8 blocks, 30 total
  exercises, 10 sets per exercise, 6,000 output tokens, provider timeout 25 seconds.
- Netlify endpoint rate rule: 5 requests/minute/IP. This is an abuse control,
  not a durable per-user daily budget. Initial access requires a server allowlist.
- Provider quota/rate errors stop generation; there is no paid fallback/retry.
  Free allowance depends on the Google project configuration, not this code.

## Verification before release

Automated mocked-provider checks cover staff denial, facility/group isolation,
module switches, malformed/unknown exercises, quotas, revisions, and disabled
configuration. No real provider call has been run yet.

Manual staging checks still needed after configuration:
- Coach generates an upper-body workout and revises an exercise.
- All generated exercises exist in the selected facility's library.
- Use Draft selects the correct group; dates still require coach review.
- Decline replacement of a dirty builder; existing work remains.
- Generate failure preserves the previous draft and any builder edits.
- Empty library, disabled workouts, member account, and expired Admin Mode deny.
- Another facility cannot supply groups/exercises to this request.
- Check phone layout; accept only after the strength coach reviews draft quality.

Sources: https://ai.google.dev/gemini-api/docs/pricing,
https://ai.google.dev/gemini-api/docs/structured-output,
https://docs.netlify.com/build/functions/api/
