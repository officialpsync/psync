-- ==============================================================================
-- Migration: In-App Chat / Messaging (WhatsApp-style, realtime via Supabase)
-- Tables: chat_conversations, chat_messages
-- Realtime: chat_messages + chat_conversations added to supabase_realtime publication
--
-- Design:
--   * A conversation is one member <-> one gym (org). Keyed unique on (org_id, member_id).
--   * Messages belong to a conversation. sender_type distinguishes 'member' vs 'staff'.
--   * Unread counters + last message are maintained by a trigger so both clients stay
--     consistent without race-prone client-side bookkeeping.
--   * RLS is permissive for anon + service_role, matching the rest of the member-facing
--     tables (the mobile app talks to Supabase directly with the anon key).
-- ==============================================================================

-- 1. Conversations -----------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.chat_conversations (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id            UUID NOT NULL,
  member_id         UUID NOT NULL REFERENCES public.members(id) ON DELETE CASCADE,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_message      TEXT,
  last_message_at   TIMESTAMPTZ,
  last_sender_type  VARCHAR(10),
  member_unread_count INT NOT NULL DEFAULT 0,
  staff_unread_count  INT NOT NULL DEFAULT 0,
  CONSTRAINT chat_conversations_org_member_key UNIQUE (org_id, member_id)
);

CREATE INDEX IF NOT EXISTS idx_chat_conv_org ON public.chat_conversations(org_id, last_message_at DESC NULLS LAST);
CREATE INDEX IF NOT EXISTS idx_chat_conv_member ON public.chat_conversations(member_id);

-- 2. Messages ----------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.chat_messages (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id UUID NOT NULL REFERENCES public.chat_conversations(id) ON DELETE CASCADE,
  org_id          UUID NOT NULL,
  sender_type     VARCHAR(10) NOT NULL CHECK (sender_type IN ('member', 'staff')),
  sender_id       UUID NOT NULL,
  sender_name     TEXT,
  body            TEXT,
  attachment_url  TEXT,
  attachment_type VARCHAR(20),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  read_at         TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_chat_messages_conv ON public.chat_messages(conversation_id, created_at ASC);
CREATE INDEX IF NOT EXISTS idx_chat_messages_org ON public.chat_messages(org_id, created_at DESC);

-- 3. Trigger: keep conversation summary + unread counters in sync on insert ------
CREATE OR REPLACE FUNCTION public.chat_on_message_insert()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  UPDATE public.chat_conversations
  SET last_message       = COALESCE(NULLIF(NEW.body, ''), '[Attachment]'),
      last_message_at    = NEW.created_at,
      last_sender_type   = NEW.sender_type,
      updated_at         = now(),
      member_unread_count = member_unread_count + CASE WHEN NEW.sender_type = 'staff'  THEN 1 ELSE 0 END,
      staff_unread_count  = staff_unread_count  + CASE WHEN NEW.sender_type = 'member' THEN 1 ELSE 0 END
  WHERE id = NEW.conversation_id;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_chat_on_message_insert ON public.chat_messages;
CREATE TRIGGER trg_chat_on_message_insert
  AFTER INSERT ON public.chat_messages
  FOR EACH ROW EXECUTE FUNCTION public.chat_on_message_insert();

-- 4. Row Level Security --------------------------------------------------------
ALTER TABLE public.chat_conversations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.chat_messages ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'chat_conversations' AND policyname = 'staff_all_chat_conversations') THEN
    CREATE POLICY "staff_all_chat_conversations" ON public.chat_conversations
      FOR ALL TO authenticated
      USING (
        EXISTS (
          SELECT 1 FROM public.user_roles r
          WHERE r.user_id = (SELECT auth.uid()) AND r.org_id = chat_conversations.org_id
        )
      )
      WITH CHECK (
        EXISTS (
          SELECT 1 FROM public.user_roles r
          WHERE r.user_id = (SELECT auth.uid()) AND r.org_id = chat_conversations.org_id
        )
      );
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'chat_conversations' AND policyname = 'anon_all_chat_conversations') THEN
    CREATE POLICY "anon_all_chat_conversations" ON public.chat_conversations
      FOR ALL TO anon USING (true) WITH CHECK (true);
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'chat_conversations' AND policyname = 'service_role_all_chat_conversations') THEN
    CREATE POLICY "service_role_all_chat_conversations" ON public.chat_conversations
      FOR ALL TO service_role USING (true) WITH CHECK (true);
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'chat_messages' AND policyname = 'staff_all_chat_messages') THEN
    CREATE POLICY "staff_all_chat_messages" ON public.chat_messages
      FOR ALL TO authenticated
      USING (
        EXISTS (
          SELECT 1 FROM public.user_roles r
          WHERE r.user_id = (SELECT auth.uid()) AND r.org_id = chat_messages.org_id
        )
      )
      WITH CHECK (
        EXISTS (
          SELECT 1 FROM public.user_roles r
          WHERE r.user_id = (SELECT auth.uid()) AND r.org_id = chat_messages.org_id
        )
      );
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'chat_messages' AND policyname = 'anon_all_chat_messages') THEN
    CREATE POLICY "anon_all_chat_messages" ON public.chat_messages
      FOR ALL TO anon USING (true) WITH CHECK (true);
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'chat_messages' AND policyname = 'service_role_all_chat_messages') THEN
    CREATE POLICY "service_role_all_chat_messages" ON public.chat_messages
      FOR ALL TO service_role USING (true) WITH CHECK (true);
  END IF;
END $$;

-- 5. Realtime: publish both tables so clients get live INSERT/UPDATE over WS ----
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    IF NOT EXISTS (
      SELECT 1 FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'chat_messages'
    ) THEN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.chat_messages;
    END IF;

    IF NOT EXISTS (
      SELECT 1 FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'chat_conversations'
    ) THEN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.chat_conversations;
    END IF;
  END IF;
END $$;

-- Full row images on UPDATE so read_at / unread changes broadcast with context.
ALTER TABLE public.chat_messages REPLICA IDENTITY FULL;
ALTER TABLE public.chat_conversations REPLICA IDENTITY FULL;

-- 6. Grants: both clients talk to Supabase directly (dashboard = authenticated,
--    mobile member = anon). RLS above is the real gate; grants just ensure the
--    role can run the statements at all.
GRANT SELECT, INSERT, UPDATE, DELETE ON public.chat_conversations TO anon, authenticated, service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.chat_messages     TO anon, authenticated, service_role;