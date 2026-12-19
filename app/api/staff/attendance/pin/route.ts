import type { NextRequest } from "next/server";
import { adminClient, getStaffContext } from "@/lib/server/auth";
import { sameOrigin, ok, fail, readJson } from "@/lib/server/http";
import { deviceMappings } from "@/lib/server/staffAttendance";
import { UUID_RE, callGateway, verifyDeviceOwnership } from "@/lib/server/biometricGateway";
import { staffMappingCode } from "@/lib/staffAttendance";

export async function POST(req: NextRequest) {
  if (!sameOrigin(req)) return fail(403, "Cross-origin request.");
  const auth = await getStaffContext(req.headers.get("authorization"));
  if (!auth.ok) return fail(auth.status, auth.error);
  const { orgId, role } = auth.ctx;
  if (role !== "owner" && role !== "manager") return fail(403, "Manager access required.");
  const { deviceId, staffId, pin, action } = (await readJson(req, 4096)) ?? {};
  if (typeof deviceId !== "string" || !UUID_RE.test(deviceId) || typeof staffId !== "string" ||
      !UUID_RE.test(staffId) || typeof pin !== "string" || !/^[a-zA-Z0-9_-]{1,64}$/.test(pin) ||
      (action !== "bind" && action !== "unbind")) return fail(400, "Invalid device, staff ID or PIN.");
  const own = await verifyDeviceOwnership(deviceId, orgId);
  if (!own.ok) return fail(own.status, own.error);

  const db = adminClient();
  const { data: staff, error } = await db.from("staff").select("id, name, is_active").eq("id", staffId).eq("org_id", orgId).maybeSingle();
  if (error || !staff) return fail(404, "Staff member unavailable.");
  const mappings = await deviceMappings(deviceId);
  if (!mappings) return fail(502, "Unable to verify PIN assignments.");
  const current = mappings.find(m => m.device_user_id === pin);
  const code = staffMappingCode(staffId);
  const path = `/api/v1/devices/${deviceId}/members`;
  if (action === "unbind") {
    if (!current || current.gym_id !== orgId || current.member_id !== staff.id || current.member_code !== code) return fail(409, "Staff PIN has changed.");
    const result = await callGateway(path + "/" + encodeURIComponent(pin), { method: "DELETE" });
    return result.ok ? ok({ success: true }) : fail(502, "Could not unlink PIN.");
  }
  if (!staff.is_active || current || mappings.some(m => m.member_id === staffId)) {
    return fail(409, "Check staff status and existing PIN assignments.");
  }
  const { data: members, error: memberError } = await db.from("members").select("id")
    .eq("org_id", orgId).eq("biometric_pin", pin).limit(1);
  if (memberError || members?.length) return fail(409, "PIN unavailable for staff.");
  const users = await callGateway(`/api/v1/devices/${deviceId}/users`);
  if (!users.ok || !(users.body as {users?: {device_user_id: string}[]})?.users?.some(u => u.device_user_id === pin)) {
    return fail(409, "PIN not enrolled on this device.");
  }
  // The gateway forwards an opaque UUID. The marker keeps this mapping distinct
  // from member assignments without creating a dummy gym membership.
  const result = await callGateway(path, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ device_user_id: pin, member_id: staff.id, member_code: code, full_name: staff.name }),
  });
  return result.ok ? ok({ success: true, queued: (result.body as { reconciled?: number }).reconciled ?? 0 })
    : fail(502, "Could not link PIN.");
}
