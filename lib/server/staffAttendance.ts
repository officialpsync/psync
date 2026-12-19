import "./guard";
import { createHash } from "node:crypto";
import { redis } from "./rateLimit";
import { emptyShift, manualTimes, withPendingExit, scanAction, scanShift, staffMappingCode, type Shift, type StaffScan } from "@/lib/staffAttendance";
import { formatLocalDate, type gatewayPunchParams } from "@/lib/gatewayLogic";
import { adminClient } from "./auth";
import { callGateway, UUID_RE } from "./biometricGateway";

type Entry = { row: Shift; base: Shift; scans: StaffScan[]; processed: string[] };
type Punch = ReturnType<typeof gatewayPunchParams>;
const keys = (org: string) => [`staff-attendance:{${org}}:rows`, `staff-attendance:{${org}}:dates`];

// Durable, non-expiring rows. A version check prevents a stale browser or a
// concurrent gateway delivery from overwriting another staff action.
const save = `
local old = redis.call('HGET', KEYS[1], ARGV[1])
local version = old and cjson.decode(old).row.version or 0
if version ~= tonumber(ARGV[2]) then return 0 end
redis.call('HSET', KEYS[1], ARGV[1], ARGV[3])
redis.call('ZADD', KEYS[2], ARGV[4], ARGV[1])
return 1`;

export async function shifts(org: string, start: number, end: number) {
  if (!redis) throw new Error("Staff store unavailable");
  const [rows, dates] = keys(org);
  const ids = await redis.zrange<string[]>(dates, start, end, { byScore: true });
  const results: Shift[] = [];
  for (let i = 0; i < ids.length; i += 100) {
    const values = await redis.hmget<Record<string, Entry>>(rows, ...ids.slice(i, i + 100));
    for (const entry of Object.values(values ?? {})) {
      if (entry) results.push(withPendingExit(entry.row, entry.scans ?? []));
    }
  }
  return results;
}

export async function saveShift(org: string, staffId: string, date: string,
  change: { scan: StaffScan } | { action: string; time: unknown; version: number; clockOut?: unknown }) {
  if (!redis) throw new Error("Staff store unavailable");
  const field = date + ":" + staffId;
  const [rows] = keys(org);
  for (let i = 0; i < 5; i++) {
    const current = await redis.hget<Entry>(rows, field);
    const row = current?.row ?? emptyShift(staffId, date);
    const processed = current?.processed ?? [];
    let next: Entry;
    if ("scan" in change) {
      if (processed.includes(change.scan.id)) return { row, duplicate: true };
      const scans = [...(current?.scans ?? []), change.scan];
      const base = current?.base ?? row;
      const updated = scanShift(base, scans);
      next = { row: { ...updated, version: row.version + 1 }, base, scans, processed: [...processed, change.scan.id] };
    } else {
      if (change.version !== row.version) return null;
      const updated = manualTimes(withPendingExit(row, current?.scans ?? []), change.action, change.time, change.clockOut);
      if (!updated) return null;
      next = { row: updated, base: updated, scans: [], processed };
    }
    const written = await redis.eval(save, keys(org), [field, row.version, JSON.stringify(next), Date.parse(date)]);
    if (written === 1) return { row: next.row, duplicate: false };
  }
  throw new Error("Concurrent staff updates");
}

export type DeviceMapping = { gym_id: string; device_user_id: string; member_id: string; member_code: string | null };
export async function deviceMappings(deviceId: string) {
  const res = await callGateway(`/api/v1/devices/${deviceId}/members`);
  const mappings = (res.body as { mappings?: DeviceMapping[] })?.mappings;
  return res.ok && Array.isArray(mappings) ? mappings : null;
}

export async function processStaffPunch(p: Punch) {
  if (!p.p_device_id || !p.p_device_user_id || !UUID_RE.test(p.p_member_id)) return null;
  const { data: staff, error } = await adminClient().from("staff").select("id")
    .eq("org_id", p.p_org_id).eq("id", p.p_member_id).eq("is_active", true).maybeSingle();
  if (error) throw error;
  if (!staff) return null;
  const mappings = await deviceMappings(p.p_device_id);
  if (!mappings) throw new Error("Device unavailable");
  if (!mappings.some(m => m.gym_id === p.p_org_id && m.member_id === staff.id && m.member_code === staffMappingCode(staff.id) &&
      m.device_user_id === p.p_device_user_id)) return null;

  const instant = new Date(p.p_punched_at);
  const day = formatLocalDate(instant, p.p_timezone);
  const time = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: p.p_timezone }).format(instant);
  return saveShift(p.p_org_id, staff.id, day, { scan: {
    id: createHash("sha256").update(p.p_source_event_id).digest("hex"),
    at: instant.getTime(), time, action: scanAction(p.p_punch_mode, p.p_punch_state), debounce: p.p_debounce_seconds,
  } });
}
