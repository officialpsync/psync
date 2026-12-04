-- ==============================================================================
-- Migration: Enable Supabase Realtime for active workout & diet plan tables
-- so coach assignments/edits sync live to the member mobile app.
-- ==============================================================================

DO $$
DECLARE
  t TEXT;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    FOREACH t IN ARRAY ARRAY[
      'member_diet_plans',
      'member_workout_programs',
      'workout_programs',
      'workout_program_days',
      'workout_program_items'
    ]
    LOOP
      IF NOT EXISTS (
        SELECT 1 FROM pg_publication_tables
        WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = t
      ) THEN
        EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', t);
      END IF;
    END LOOP;
  END IF;
END $$;

ALTER TABLE public.member_diet_plans REPLICA IDENTITY FULL;
ALTER TABLE public.member_workout_programs REPLICA IDENTITY FULL;
