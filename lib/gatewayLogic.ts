// Pure gateway logic shared between server routes and unit tests.
import { timingSafeEqual } from "node:crypto";

export type PunchMode = "toggle" | "in_only" | "out_only" | "device_state";
export type ResolvedAction = "check_in" | "check_out" | "ignored_debounce";

const IN_STATES = new Set(["check_in", "break_in", "overtime_in"]);
const OUT_STATES = new Set(["check_out", "break_out", "overtime_out"]);
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(value: unknown): value is string {
  return typeof value === "string" && UUID_RE.test(value.trim());
}

export function checkGatewaySecret(req: Request, expectedSecret = process.env.GATEWAY_SHARED_SECRET): boolean {
  if (!expectedSecret) return false;
  const provided = req.headers.get("x-gateway-secret");
  if (!provided) return false;
  const a = Buffer.from(provided, "utf8");
  const b = Buffer.from(expectedSecret, "utf8");
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

export function normalizePin(pin: unknown): string {
  return String(pin ?? "").trim();
}

export function formatLocalDate(date: Date, timeZone = "Asia/Kolkata"): string {
  try {
    return new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(date);
  } catch {
    return date.toISOString().slice(0, 10);
  }
}

export function resolveAttendanceAction(opts: {
  punchMode?: string | null;
  punchState?: string | null;
  punchedAt: string | Date;
  lastPunchAt?: string | Date | null;
  debounceSeconds?: number;
  openLog?: { id: string; check_in_at: string } | null;
  timezone?: string;
}): ResolvedAction {
  const punchedMs = new Date(opts.punchedAt).getTime();
  const debounceMs = Math.max(opts.debounceSeconds ?? 120, 0) * 1000;

  if (opts.lastPunchAt && debounceMs > 0) {
    const lastMs = new Date(opts.lastPunchAt).getTime();
    if (!Number.isNaN(lastMs) && Math.abs(punchedMs - lastMs) < debounceMs) {
      return "ignored_debounce";
    }
  }

  const mode = (opts.punchMode || "toggle") as PunchMode;
  const state = opts.punchState || "";

  if (mode === "in_only") return "check_in";
  if (mode === "out_only") return "check_out";
  if (mode === "device_state") {
    if (IN_STATES.has(state)) return "check_in";
    if (OUT_STATES.has(state)) return "check_out";
  }

  if (opts.openLog) {
    const inMs = new Date(opts.openLog.check_in_at).getTime();
    const tz = opts.timezone || "Asia/Kolkata";
    const sameDay =
      formatLocalDate(new Date(inMs), tz) === formatLocalDate(new Date(punchedMs), tz);
    const within16h = punchedMs > inMs && punchedMs - inMs <= 16 * 3600 * 1000;
    if (sameDay && within16h) {
      return "check_out";
    }
  }

  return "check_in";
}

// A retry from the dashboard must use the original source ID, timestamps and
// device rules so a later delivery from the gateway remains idempotent.
export function gatewayPunchParams(
  body: Record<string, unknown>, gymId: string, memberId: string, sourceEventId: string, punchedAtRaw: string,
) {
  const branchId = isUuid(body.branch_id) ? body.branch_id : null;
  const deviceId = isUuid(body.device_id) ? body.device_id : null;
  const deviceSerial = typeof body.device_serial === "string" ? body.device_serial : null;
  const deviceUserId = normalizePin(body.device_user_id) || null;
  return {
    p_source_event_id: sourceEventId,
    p_org_id: gymId,
    p_branch_id: branchId,
    p_device_id: deviceId,
    p_device_serial: deviceSerial,
    p_member_id: memberId,
    p_device_user_id: deviceUserId,
    p_punched_at: new Date(punchedAtRaw).toISOString(),
    p_verify_method: typeof body.verify_method === "string" ? body.verify_method : null,
    p_punch_state: typeof body.punch_state === "string" ? body.punch_state : null,
    p_punch_mode: typeof body.punch_mode === "string" ? body.punch_mode : "toggle",
    p_debounce_seconds:
      typeof body.debounce_seconds === "number" && body.debounce_seconds >= 0
        ? Math.floor(body.debounce_seconds)
        : 120,
    p_timezone: typeof body.device_timezone === "string" && body.device_timezone
      ? body.device_timezone
      : "Asia/Kolkata",
  };
}

export type GatewayDevice = {
  id: string; gym_id: string; timezone: string; punch_mode: string; debounce_seconds: number;
};

export type GatewayPunch = {
  source_event_id: string; gym_id: string; device_id: string; member_id: string;
  device_user_id: string; punched_at: string; match_status: string; delivery_status: string;
  punch_state: string | null; verify_method: string | null;
};

export function matchedPunches(
  orgId: string, devices: GatewayDevice[], punches: GatewayPunch[], start: number, until: number,
) {
  const owned = new Map(devices.filter(d => d.gym_id === orgId).map(d => [d.id, d]));
  const unique = new Map<string, ReturnType<typeof gatewayPunchParams>>();
  for (const punch of punches) {
    const device = owned.get(punch.device_id);
    const time = Date.parse(punch.punched_at);
    const source = punch.source_event_id?.trim();
    if (!device || punch.gym_id !== orgId || punch.match_status !== "matched" ||
        !isUuid(punch.member_id) || !source || !normalizePin(punch.device_user_id) ||
        !(time >= start && time < until) || !["pending", "failed"].includes(punch.delivery_status)) continue;
    unique.set(source, gatewayPunchParams({
      ...punch, device_timezone: device.timezone, punch_mode: device.punch_mode,
      debounce_seconds: device.debounce_seconds,
    }, orgId, punch.member_id, source, punch.punched_at));
  }
  return [...unique.values()].sort((a, b) => a.p_punched_at.localeCompare(b.p_punched_at));
}
