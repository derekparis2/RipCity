-- Pull-Up records added weight (0 for bodyweight) and repetitions.
-- Apply the standard Pull-Up tracking correction independently in every facility.
-- Keep every exercise with existing set logs as its original historical snapshot.
begin;

update public.exercise_templates et
set input_type = 'weight_reps', updated_at = now()
where lower(regexp_replace(btrim(et.name), '[[:space:]_-]+', '', 'g')) in ('pullup', 'pullups')
  and et.input_type = 'completion';

update public.workout_exercises we
set input_type = 'weight_reps'
where we.input_type = 'completion'
  and lower(regexp_replace(btrim(we.name), '[[:space:]_-]+', '', 'g')) in ('pullup', 'pullups')
  and not exists (
    select 1 from public.exercise_set_logs logs where logs.exercise_id = we.id
  );

commit;
