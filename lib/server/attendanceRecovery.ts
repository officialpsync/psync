import "./guard";
import type { SupabaseClient } from "@supabase/supabase-js";
import { matchedPunches, type GatewayDevice, type GatewayPunch } from "@/lib/gatewayLogic";
import { callGateway } from "./biometricGateway";

export async function pendingPunches(db: SupabaseClient, orgId: string, start: number, until: number) {
  const gym = encodeURIComponent(orgId);
  const deviceList = await callGateway(`/api/v1/devices?gym_id=${gym}&limit=500`);
  if (!deviceList.ok) throw new Error("Device lookup failed");
  const devices = (deviceList.body as { devices: GatewayDevice[] }).devices;
  if (!devices.length) return [];

  const punches: GatewayPunch[] = [];
  // The gateway returns newest first. Stop as soon as the selected day is complete.
  for (let offset = 0; ; offset += 500) {
    const result = await callGateway(`/api/v1/attendance?gym_id=${gym}&limit=500&offset=${offset}`);
    if (!result.ok) throw new Error("Device attendance unavailable");
    const batch = (result.body as { attendance: GatewayPunch[] }).attendance;
    punches.push(...batch.filter(row => Date.parse(row.punched_at) >= start && Date.parse(row.punched_at) < until));
    if (batch.length < 500 || Date.parse(batch[batch.length - 1].punched_at) < start) break;
    if (offset >= 4500) throw new Error("Device history exceeds the recovery window");
  }

  const candidates = matchedPunches(orgId, devices, punches, start, until);
  if (!candidates.length) return [];

  // Skip punches already accepted, including ignored double scans. Gateway
  // delivery flags may lag or remain failed even after a successful recovery.
  const seen = new Set<string>();
  const bound = new Map<string, string>();
  const ids = [...new Set(candidates.map(p => p.p_member_id))];
  for (let i = 0; i < ids.length; i += 100) {
    const { data, error } = await db.from("members").select("id, biometric_pin")
      .eq("org_id", orgId).in("id", ids.slice(i, i + 100));
    if (error) throw error;
    for (const row of data) if (row.biometric_pin) bound.set(row.id, row.biometric_pin);
  }
  for (let i = 0; i < candidates.length; i += 30) {
    const { data, error } = await db.from("gateway_attendance_events").select("source_event_id")
      .eq("org_id", orgId).in("source_event_id", candidates.slice(i, i + 30).map(p => p.p_source_event_id));
    if (error) throw error;
    for (const row of data) seen.add(row.source_event_id);
  }
  return candidates.filter(p => bound.get(p.p_member_id) === p.p_device_user_id && !seen.has(p.p_source_event_id));
}
