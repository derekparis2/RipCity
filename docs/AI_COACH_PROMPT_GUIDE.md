# OneBetter program prompt format

```text
Create a training program from the prescription below. Preserve the specified
exercises, order, doses, progression, and time caps. Do not add extra work.

PROGRAM
Name: [program name]
Goal: [primary training goal]
Training experience: [beginner / intermediate / advanced]
Weeks: [number]
Training days: [Monday, Tuesday, Thursday, Friday]
Total workouts: [weeks × training days per week]
Available equipment: [list]

RULES FOR EVERY WORKOUT
- [Required movements or preparation.]
- [Excluded exercises or movement patterns.]
- [Effort targets and technique requirements.]
- [Instructions that must remain unchanged across all weeks.]
- Use the same exercise entry for the same movement throughout.
- Only suggest equipment in the available-equipment list.
- Keep rep-reserve instructions on the relevant repetition-based working sets;
  preserve duration targets for timed exercises.
- Use consistent exercise names. Reuse matching library exercises; propose
  missing exercises as new library entries.
- Write a short workout description summarizing its focus and specified effort.
  Keep the detailed exercise prescription in the blocks, not the description.
- Set each block’s member flow explicitly: Track exercises for individual results,
  or Checklist to show the full list and complete it together without set logging.
- For Checklist blocks, specify rounds for the whole list and prescribe each exercise
  per round (usually one set). Do not multiply both exercise sets and rounds.
- Put prescribed tempo in the Tempo field and per-side targets in Each Side.
- Keep tempo explanations, substitutions, and tracking details in concise coach notes.

WEEK 1 — MONDAY
Workout name: [short descriptive name]
Focus: [strength / power / conditioning / other]
Duration: [minutes, including warm-up]

Block A — Warm-up
Format: [straight sets / circuit]
Time cap: [minutes, or none]
1. [Exercise name]
   Sets: [number]
   Target: [reps, seconds, or distance; include units and per-side details]
   Tempo: [exact notation, or unspecified]
   Rest: [duration and whether between sets, exercises, or rounds]
   Load/effort: [coach-supplied load, RPE, or bodyweight]
   Notes: [tempo, technique, or other essential instruction]

Block B — [Strength / Power / Conditioning / other]
Format: [straight sets / superset / circuit]
Time cap: [minutes, or none]
1. [Exercise name]
   Sets: [number]
   Target: [reps, seconds, or distance]
   Tempo: [exact notation, or unspecified]
   Rest: [duration and when it applies]
   Load/effort: [instruction]
   Notes: [instruction]
2. [Exercise name]
   Sets: [number]
   Target: [reps, seconds, or distance]
   Tempo: [exact notation, or unspecified]
   Rest: [duration and when it applies]
   Load/effort: [instruction]
   Notes: [instruction]

[Repeat the workout structure for EVERY week and training day, including
warm-up and all blocks. Write the exact dose for that session rather than
“progress appropriately” or “same as last week.” For supersets/circuits,
specify rounds, exercise order, and rest after each round in the block format.]

SUBSTITUTIONS
- [Requested exercise] → [replacement] only when [specific condition].
- Keep alternatives in coach notes; do not add them as extra mandatory work.

FINAL REQUIREMENTS
- Programs support up to 12 weeks and 84 scheduled workouts.
- Include every specified week/day exactly once as a separate workout.
- Preserve the exact prescription for each week, including preparation.
- Do not change units, time caps, exercise order, or per-side doses.
- Keep each workout within 8 blocks, 30 exercise entries, and 10 sets per entry.
- Keep exercise notes short; record tracking instructions as notes rather than
  inventing new app features.
- If instructions conflict or a required prescription is missing, explain what
  needs clarification instead of silently changing the program.
```
