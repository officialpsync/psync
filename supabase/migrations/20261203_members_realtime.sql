-- ==============================================================================
-- Migration: Enable Supabase Realtime on public.members so profile photo updates
-- from the mobile app sync live across the staff dashboard.
-- ==============================================================================

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    IF NOT EXISTS (
      SELECT 1 FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'members'
    ) THEN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.members;
    END IF;
  END IF;
END $$;

ALTER TABLE public.members REPLICA IDENTITY FULL;
