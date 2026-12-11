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
