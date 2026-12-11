-- ==============================================================================
-- Biometric gateway integration for psync (organizations + members + attendance_logs)
--
-- Additive & idempotent:
--   * Adds members.biometric_pin (unique per org when set) for direct PIN lookup.
--   * Adds attendance_logs.source_event_id & check_out_source_event_id for idempotency.
--   * Adds gateway_devices & gateway_attendance_events staging/audit tables.
--   * Adds process_gateway_attendance() RPC for atomic check-in / check-out resolution.
-- ==============================================================================

-- 1. Member biometric PIN (distinct from member_code; unique per organization).
ALTER TABLE public.members
  ADD COLUMN IF NOT EXISTS biometric_pin TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS uq_members_org_biometric_pin
  ON public.members (org_id, biometric_pin)
  WHERE biometric_pin IS NOT NULL AND biometric_pin <> '';

-- 2. Idempotency keys on canonical attendance_logs.
ALTER TABLE public.attendance_logs
  ADD COLUMN IF NOT EXISTS source_event_id TEXT,
  ADD COLUMN IF NOT EXISTS check_out_source_event_id TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS uq_attendance_logs_source_event
  ON public.attendance_logs (source_event_id)
  WHERE source_event_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_attendance_logs_checkout_event
  ON public.attendance_logs (check_out_source_event_id)
  WHERE check_out_source_event_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_attendance_logs_open_member
  ON public.attendance_logs (org_id, member_id, check_in_at DESC)
  WHERE check_out_at IS NULL;

-- Ensure attendance_logs streams live to dashboard & activity feed.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    IF NOT EXISTS (
      SELECT 1 FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'attendance_logs'
    ) THEN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.attendance_logs;
    END IF;
  END IF;
END $$;

ALTER TABLE public.attendance_logs REPLICA IDENTITY FULL;

-- 3. Device presence & configuration mirror.
CREATE TABLE IF NOT EXISTS public.gateway_devices (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  device_id        UUID UNIQUE,
  serial_number    TEXT,
  org_id           UUID,
  branch_id        UUID,
  status           TEXT NOT NULL DEFAULT 'UNKNOWN',
  punch_mode       TEXT NOT NULL DEFAULT 'toggle'
                   CHECK (punch_mode IN ('toggle', 'in_only', 'out_only', 'device_state')),
  debounce_seconds INTEGER NOT NULL DEFAULT 120,
  timezone         TEXT NOT NULL DEFAULT 'Asia/Kolkata',
  last_seen_at     TIMESTAMPTZ,
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT gateway_devices_identity CHECK (device_id IS NOT NULL OR serial_number IS NOT NULL)
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_gateway_devices_serial
  ON public.gateway_devices (serial_number)
  WHERE serial_number IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_gateway_devices_org
  ON public.gateway_devices (org_id, status);

CREATE INDEX IF NOT EXISTS idx_gateway_devices_seen
  ON public.gateway_devices (last_seen_at DESC NULLS LAST);

CREATE OR REPLACE FUNCTION public.set_gateway_devices_updated_at()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_gateway_devices_updated ON public.gateway_devices;
CREATE TRIGGER trg_gateway_devices_updated
  BEFORE UPDATE ON public.gateway_devices
  FOR EACH ROW EXECUTE FUNCTION public.set_gateway_devices_updated_at();

-- 4. Raw biometric attendance events pushed by psync-gateway.
CREATE TABLE IF NOT EXISTS public.gateway_attendance_events (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  source_event_id   TEXT NOT NULL,
  org_id            UUID NOT NULL,
  branch_id         UUID,
  device_id         UUID,
  device_serial     TEXT,
  member_id         UUID NOT NULL,
  device_user_id    TEXT,
  punched_at        TIMESTAMPTZ NOT NULL,
  verify_method     TEXT,
  punch_state       TEXT,
  resolved_action   TEXT NOT NULL DEFAULT 'check_in'
                    CHECK (resolved_action IN ('check_in', 'check_out', 'ignored_debounce')),
  attendance_log_id UUID REFERENCES public.attendance_logs(id) ON DELETE SET NULL,
  received_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT gateway_attendance_source_uniq UNIQUE (source_event_id)
);

CREATE INDEX IF NOT EXISTS idx_gateway_att_org
  ON public.gateway_attendance_events (org_id, punched_at DESC);

CREATE INDEX IF NOT EXISTS idx_gateway_att_member
  ON public.gateway_attendance_events (member_id, punched_at DESC);

CREATE INDEX IF NOT EXISTS idx_gateway_att_device
  ON public.gateway_attendance_events (device_serial, punched_at DESC);

-- RLS: service-role only (no direct anon/authenticated browser access).
ALTER TABLE public.gateway_devices ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.gateway_attendance_events ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "service role only gateway_devices" ON public.gateway_devices;
CREATE POLICY "service role only gateway_devices"
  ON public.gateway_devices FOR ALL
  USING (false) WITH CHECK (false);

DROP POLICY IF EXISTS "service role only gateway_attendance_events" ON public.gateway_attendance_events;
CREATE POLICY "service role only gateway_attendance_events"
  ON public.gateway_attendance_events FOR ALL
  USING (false) WITH CHECK (false);

-- 5. Atomic check-in / check-out session resolver.
CREATE OR REPLACE FUNCTION public.process_gateway_attendance(
  p_source_event_id  TEXT,
  p_org_id           UUID,
  p_branch_id        UUID,
  p_device_id        UUID,
  p_device_serial    TEXT,
  p_member_id        UUID,
  p_device_user_id   TEXT,
  p_punched_at       TIMESTAMPTZ,
  p_verify_method    TEXT DEFAULT NULL,
  p_punch_state      TEXT DEFAULT NULL,
  p_punch_mode       TEXT DEFAULT 'toggle',
  p_debounce_seconds INTEGER DEFAULT 120,
  p_timezone         TEXT DEFAULT 'Asia/Kolkata'
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_existing        RECORD;
  v_member          RECORD;
  v_effective_branch UUID;
  v_recent_punch    TIMESTAMPTZ;
  v_open_log        RECORD;
  v_action          TEXT;
  v_log_id          UUID;
  v_method          TEXT;
  v_tz              TEXT := COALESCE(NULLIF(trim(p_timezone), ''), 'Asia/Kolkata');
  v_mode            TEXT := COALESCE(NULLIF(trim(p_punch_mode), ''), 'toggle');
  v_debounce        INTEGER := GREATEST(COALESCE(p_debounce_seconds, 120), 0);
BEGIN
  -- Serialize events per (org, member) so concurrent queue workers cannot race.
  PERFORM pg_advisory_xact_lock(hashtext('att:' || p_org_id::text || ':' || p_member_id::text));

  -- 1. Idempotency check.
  SELECT id, resolved_action, attendance_log_id
    INTO v_existing
    FROM public.gateway_attendance_events
   WHERE source_event_id = p_source_event_id;

  IF FOUND THEN
    RETURN jsonb_build_object(
      'ok', true,
      'duplicate', true,
      'action', v_existing.resolved_action,
      'attendance_log_id', v_existing.attendance_log_id
    );
  END IF;

  -- 2. Verify member belongs to this organization.
  SELECT id, branch_id
    INTO v_member
    FROM public.members
   WHERE id = p_member_id AND org_id = p_org_id;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'member_not_found');
  END IF;

  v_effective_branch := COALESCE(p_branch_id, v_member.branch_id);
  v_method := CASE
    WHEN p_verify_method IS NOT NULL AND p_verify_method <> '' AND p_verify_method <> 'unknown'
      THEN 'biometric_' || p_verify_method
    ELSE 'biometric'
  END;

  -- 3. Debounce accidental double-scans (e.g. two taps within 120s).
  IF v_debounce > 0 THEN
    SELECT punched_at
      INTO v_recent_punch
      FROM public.gateway_attendance_events
     WHERE org_id = p_org_id
       AND member_id = p_member_id
       AND resolved_action <> 'ignored_debounce'
       AND abs(extract(epoch FROM (p_punched_at - punched_at))) < v_debounce
     ORDER BY abs(extract(epoch FROM (p_punched_at - punched_at))) ASC
     LIMIT 1;

    IF FOUND THEN
      INSERT INTO public.gateway_attendance_events (
        source_event_id, org_id, branch_id, device_id, device_serial,
        member_id, device_user_id, punched_at, verify_method, punch_state,
        resolved_action, attendance_log_id
      ) VALUES (
        p_source_event_id, p_org_id, v_effective_branch, p_device_id, p_device_serial,
        p_member_id, p_device_user_id, p_punched_at, p_verify_method, p_punch_state,
        'ignored_debounce', NULL
      );

      RETURN jsonb_build_object(
        'ok', true,
        'duplicate', false,
        'action', 'ignored_debounce',
        'attendance_log_id', NULL
      );
    END IF;
  END IF;

  -- 4. Find any open session on the same local gym day (and <= 16 hours old).
  SELECT id, check_in_at
    INTO v_open_log
    FROM public.attendance_logs
   WHERE org_id = p_org_id
     AND member_id = p_member_id
     AND check_out_at IS NULL
     AND check_in_at < p_punched_at
     AND check_in_at >= p_punched_at - interval '16 hours'
     AND (check_in_at AT TIME ZONE v_tz)::date = (p_punched_at AT TIME ZONE v_tz)::date
   ORDER BY check_in_at DESC
   LIMIT 1;

  -- 5. Resolve check_in vs check_out.
  IF v_mode = 'in_only' THEN
    v_action := 'check_in';
  ELSIF v_mode = 'out_only' THEN
    v_action := 'check_out';
  ELSIF v_mode = 'device_state' AND p_punch_state IN ('check_in', 'break_in', 'overtime_in') THEN
    v_action := 'check_in';
  ELSIF v_mode = 'device_state' AND p_punch_state IN ('check_out', 'break_out', 'overtime_out') THEN
    v_action := 'check_out';
  ELSE
    -- Default smart toggle: open visit today -> check_out; otherwise -> check_in.
    IF v_open_log.id IS NOT NULL THEN
      v_action := 'check_out';
    ELSE
      v_action := 'check_in';
    END IF;
  END IF;

  -- 6. Apply to canonical attendance_logs.
  IF v_action = 'check_out' THEN
    IF v_open_log.id IS NULL AND v_mode IN ('out_only', 'device_state') THEN
      -- Allow closing an open session within 16h even across midnight for explicit out punches.
      SELECT id, check_in_at
        INTO v_open_log
        FROM public.attendance_logs
       WHERE org_id = p_org_id
         AND member_id = p_member_id
         AND check_out_at IS NULL
         AND check_in_at < p_punched_at
         AND check_in_at >= p_punched_at - interval '16 hours'
       ORDER BY check_in_at DESC
       LIMIT 1;
    END IF;

    IF v_open_log.id IS NOT NULL THEN
      UPDATE public.attendance_logs
         SET check_out_at = p_punched_at,
             check_out_source_event_id = p_source_event_id
       WHERE id = v_open_log.id;
      v_log_id := v_open_log.id;
    ELSE
      -- No open check-in found for an explicit check-out punch: record a closed visit
      -- so the member is not stuck shown as "In gym".
      INSERT INTO public.attendance_logs (
        org_id, branch_id, member_id, check_in_at, check_out_at, method, source_event_id, check_out_source_event_id
      ) VALUES (
        p_org_id, v_effective_branch, p_member_id, p_punched_at, p_punched_at, v_method, p_source_event_id, p_source_event_id
      )
      ON CONFLICT (source_event_id) WHERE source_event_id IS NOT NULL DO NOTHING
      RETURNING id INTO v_log_id;
    END IF;
  ELSE
    INSERT INTO public.attendance_logs (
      org_id, branch_id, member_id, check_in_at, method, source_event_id
    ) VALUES (
      p_org_id, v_effective_branch, p_member_id, p_punched_at, v_method, p_source_event_id
    )
    ON CONFLICT (source_event_id) WHERE source_event_id IS NOT NULL DO NOTHING
    RETURNING id INTO v_log_id;
  END IF;

  -- 7. Record raw staged event.
  INSERT INTO public.gateway_attendance_events (
    source_event_id, org_id, branch_id, device_id, device_serial,
    member_id, device_user_id, punched_at, verify_method, punch_state,
    resolved_action, attendance_log_id
  ) VALUES (
    p_source_event_id, p_org_id, v_effective_branch, p_device_id, p_device_serial,
    p_member_id, p_device_user_id, p_punched_at, p_verify_method, p_punch_state,
    v_action, v_log_id
  );

  RETURN jsonb_build_object(
    'ok', true,
    'duplicate', false,
    'action', v_action,
    'attendance_log_id', v_log_id
  );
END;
$$;
