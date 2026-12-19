import { deviceMappings } from "@/lib/server/staffAttendance";
// app/api/biometric/bind-pin/route.ts
// Multi-tenant endpoint to bind/unbind a gym member's biometric_pin and sync
// the mapping to the organization's assigned psync-gateway device(s).
import { type NextRequest } from "next/server";
import { adminClient, getStaffContext } from "@/lib/server/auth";
import { fail, sameOrigin } from "@/lib/server/http";
import {
  callGateway,
  isGatewayConfigured,
  listOrgDevices,
  UUID_RE,
  verifyDeviceOwnership,
} from "@/lib/server/biometricGateway";

export async function POST(req: NextRequest) {
  if (!sameOrigin(req)) return fail(403, "Cross-origin requests are forbidden.");

  const auth = await getStaffContext(req.headers.get("authorization"));
  if (!auth.ok) return fail(auth.status, auth.error);
  const { ctx } = auth;

  if (!ctx.permissions.members && !ctx.permissions.attendance && !ctx.permissions.settings) {
    return fail(403, "Permission denied.");
  }

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return fail(400, "Invalid JSON.");
  }

  const memberId = typeof body.member_id === "string" ? body.member_id.trim() : "";
  const pin = typeof body.biometric_pin === "string" ? body.biometric_pin.trim() : "";
  const deviceId = typeof body.device_id === "string" ? body.device_id.trim() : "";

  if (!UUID_RE.test(memberId)) return fail(400, "Valid member_id is required.");
  if (!pin) return fail(400, "Biometric PIN is required.");
  if (deviceId && !UUID_RE.test(deviceId)) return fail(400, "Invalid device_id.");

  const db = adminClient();

  // Verify member belongs strictly to ctx.orgId.
  const { data: member, error: memErr } = await db
    .from("members")
    .select("id, org_id, full_name, member_code, biometric_pin")
    .eq("id", memberId)
    .eq("org_id", ctx.orgId)
    .maybeSingle();

  if (memErr) return fail(500, memErr.message);
  if (!member) return fail(404, "Member not found in your organization.");

  // If device_id specified, verify device ownership before mutating anything.
  if (deviceId) {
    const own = await verifyDeviceOwnership(deviceId, ctx.orgId);
    if (!own.ok) return fail(own.status, own.error);
  }

  const oldPin = member.biometric_pin ? String(member.biometric_pin).trim() : null;

  const targetDeviceIds: string[] = [];
  if (isGatewayConfigured()) {
    if (deviceId) targetDeviceIds.push(deviceId);
    else {
      const devices = await listOrgDevices(ctx.orgId);
      if (!devices.ok) return fail(502, "Could not verify device assignments.");
      targetDeviceIds.push(...devices.devices.map(d => d.id));
    }
  }
  for (const id of targetDeviceIds) {
    const mappings = await deviceMappings(id);
    if (!mappings) return fail(502, "Could not verify device assignments.");
    if (mappings.some(m => (m.device_user_id === pin || m.device_user_id === oldPin) && m.member_id !== memberId)) {
      return fail(409, "A PIN is already linked to someone else on this device.");
    }
  }

  // Update member biometric_pin (unique per org via uq_members_org_biometric_pin).
  if (oldPin !== pin) {
    const { error: updErr } = await db
      .from("members")
      .update({ biometric_pin: pin })
      .eq("id", memberId)
      .eq("org_id", ctx.orgId);

    if (updErr) {
      if (updErr.code === "23505") {
        return fail(409, `Biometric PIN "${pin}" is already assigned to another member in your gym.`);
      }
      return fail(500, updErr.message);
    }
  }

  // Sync mapping to target device or all devices belonging to ctx.orgId.
  let syncedDevices = 0;
  let reconciled = 0;
  const warnings: string[] = [];

  if (isGatewayConfigured()) {
    for (const devId of targetDeviceIds) {
      if (oldPin && oldPin !== pin) {
        await callGateway(`/api/v1/devices/${devId}/members/${encodeURIComponent(oldPin)}`, {
          method: "DELETE",
        });
      }
      const linkRes = await callGateway(`/api/v1/devices/${devId}/members`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          device_user_id: pin,
          member_id: member.id,
          member_code: member.member_code || undefined,
          full_name: member.full_name || undefined,
        }),
      });
      if (linkRes.ok) {
        syncedDevices++;
        const rec = Number((linkRes.body as { reconciled?: number })?.reconciled || 0);
        reconciled += rec;
      } else {
        warnings.push(`Gateway sync failed for device ${devId.slice(0, 8)}…`);
      }
    }
  }

  return Response.json({
    ok: true,
    member: { ...member, biometric_pin: pin },
    synced_devices: syncedDevices,
    reconciled,
    warnings,
  });
}

export async function DELETE(req: NextRequest) {
  if (!sameOrigin(req)) return fail(403, "Cross-origin requests are forbidden.");

  const auth = await getStaffContext(req.headers.get("authorization"));
  if (!auth.ok) return fail(auth.status, auth.error);
  const { ctx } = auth;

  if (!ctx.permissions.members && !ctx.permissions.attendance && !ctx.permissions.settings) {
    return fail(403, "Permission denied.");
  }

  const url = new URL(req.url);
  const deviceId = url.searchParams.get("device_id") || "";
  const pin = (url.searchParams.get("pin") || "").trim();
  const memberId = (url.searchParams.get("member_id") || "").trim();

  if (!UUID_RE.test(deviceId) || !pin) {
    return fail(400, "Valid device_id and pin are required.");
  }

  const own = await verifyDeviceOwnership(deviceId, ctx.orgId);
  if (!own.ok) return fail(own.status, own.error);

  const mappings = await deviceMappings(deviceId);
  if (!mappings) return fail(502, "Could not verify device assignments.");
  const mapping = mappings.find(m => m.device_user_id === pin);
  if (mapping && (mapping.member_id !== memberId || mapping.member_code?.startsWith("psync-staff:"))) {
    return fail(409, "PIN belongs to another account. Check its assignment.");
  }
  const delRes = await callGateway(`/api/v1/devices/${deviceId}/members/${encodeURIComponent(pin)}`, {
    method: "DELETE",
  });
  if (!delRes.ok) {
    return Response.json(delRes.body, { status: delRes.status });
  }

  if (memberId && UUID_RE.test(memberId)) {
    const db = adminClient();
    await db
      .from("members")
      .update({ biometric_pin: null })
      .eq("id", memberId)
      .eq("org_id", ctx.orgId)
      .eq("biometric_pin", pin);
  }

  return Response.json({ ok: true });
}
