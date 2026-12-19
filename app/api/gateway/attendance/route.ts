import { processStaffPunch } from "@/lib/server/staffAttendance";
import { processGatewayPunch } from "@/lib/processGatewayPunch";
// POST /api/gateway/attendance
// Receives one attendance punch from psync-gateway, resolves member by member_id
// or device PIN if needed, and atomically resolves check-in vs check-out in attendance_logs.
import { gatewayPunchParams } from "@/lib/gatewayLogic";
import {
  findMemberByPin,
  isUuid,
  normalizePin,
  requireGateway,
  unauthorizedGateway,
} from "@/lib/server/gateway";

export async function POST(req: Request) {
  const admin = requireGateway(req);
  if (!admin) return unauthorizedGateway();

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return Response.json({ error: "invalid json" }, { status: 400 });
  }

  const sourceEventId = typeof body.source_event_id === "string" ? body.source_event_id.trim() : "";
  const gymId = body.gym_id;
  const punchedAtRaw = typeof body.punched_at === "string" ? body.punched_at : "";

  if (!sourceEventId) return Response.json({ error: "missing source_event_id" }, { status: 400 });
  if (!isUuid(gymId)) return Response.json({ error: "valid gym_id required" }, { status: 400 });
  if (!punchedAtRaw || Number.isNaN(new Date(punchedAtRaw).getTime())) {
    return Response.json({ error: "valid punched_at required" }, { status: 400 });
  }

  const branchId = isUuid(body.branch_id) ? body.branch_id : null;
  const deviceUserId = normalizePin(body.device_user_id) || null;

  let memberId = isUuid(body.member_id) ? body.member_id : null;
  if (!memberId && deviceUserId) {
    const resolved = await findMemberByPin(admin, gymId, deviceUserId, branchId);
    memberId = resolved.member?.id ?? null;
  }

  if (!memberId) {
    return Response.json({ error: "member_id or resolvable device_user_id required" }, { status: 422 });
  }

  const punch = gatewayPunchParams(body, gymId, memberId, sourceEventId, punchedAtRaw);
  const { data, error } = await processGatewayPunch(admin, punch);

  // The member RPC verifies gym membership before writing anything. Only
  // explicitly linked staff IDs may take the staff path.
  if (!error && data?.error === "member_not_found") {
    try {
      const shift = await processStaffPunch(punch);
      if (shift) return Response.json({
        ok: true, received: shift.duplicate ? 0 : 1, duplicate: shift.duplicate,
        staff_id: memberId, status: shift.row.status,
      });
    } catch {
      return Response.json({ error: "Staff attendance temporarily unavailable" }, { status: 503 });
    }
  }

  if (error) {
    return Response.json({ error: error.message }, { status: 500 });
  }

  if (!data || data.ok === false) {
    const reason = data?.error || "processing_failed";
    const status = reason === "member_not_found" ? 422 : 500;
    return Response.json({ ok: false, error: reason }, { status });
  }

  return Response.json({
    ok: true,
    received: data.duplicate ? 0 : 1,
    duplicate: Boolean(data.duplicate),
    action: data.action,
    member_id: memberId,
    attendance_log_id: data.attendance_log_id ?? null,
  });
}
