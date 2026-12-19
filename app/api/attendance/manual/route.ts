import type { NextRequest } from "next/server";
import { adminClient, getStaffContext } from "@/lib/server/auth";
import { fail, ok, readJson, sameOrigin } from "@/lib/server/http";
import { isUuid } from "@/lib/gatewayLogic";
import { missingCheckIn, visitConflict } from "@/lib/attendance";

function instant(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const ms = Date.parse(value);
  return Number.isFinite(ms) && ms <= Date.now() && new Date(ms).toISOString() === value;
}

export async function POST(req: NextRequest) {
  if (!sameOrigin(req)) return fail(403, "Cross-origin request.");
  const auth = await getStaffContext(req.headers.get("authorization"));
  if (!auth.ok) return fail(auth.status, auth.error);
  const { orgId, permissions } = auth.ctx;
  if (!permissions.attendance) return fail(403, "Attendance access required.");
  const { memberId, action, visitId, at, checkOut, timeZone } = await readJson(req, 4096) ?? {};
  if (!isUuid(memberId) || (action !== "in" && action !== "out") ||
      (visitId !== undefined && !isUuid(visitId)) || (action === "out" && !visitId) ||
      !instant(at) || typeof timeZone !== "string" ||
      (checkOut !== undefined && (visitId || !instant(checkOut) || checkOut <= at))) {
    return fail(400, "Check the date and times. Attendance cannot be in the future.");
  }
  let calendar: Intl.DateTimeFormat;
  try {
    calendar = new Intl.DateTimeFormat("en-CA", { timeZone });
  } catch { return fail(400, "Invalid time zone."); }
  const day = calendar.format(Date.parse(at));
  if (checkOut && calendar.format(Date.parse(checkOut)) !== day) return fail(400, "Choose times on the same day.");

  const db = adminClient();
  const conflict = () => fail(409, "Attendance changed or overlaps another visit. Review the log and retry.");
  try {
    const member = await db.from("members").select("id, branch_id").eq("org_id", orgId).eq("id", memberId).maybeSingle();
    if (member.error) throw member.error;
    if (!member.data) return fail(404, "Member unavailable.");

    // Include both sides of local midnight, even on daylight saving transitions.
    const windowMs = 26 * 3600000;
    const { data, error } = await db.from("attendance_logs").select("id, member_id, check_in_at, check_out_at, method")
      .eq("org_id", orgId).eq("member_id", memberId)
      .gte("check_in_at", new Date(Date.parse(at) - windowMs).toISOString())
      .lte("check_in_at", new Date(Date.parse(at) + windowMs).toISOString());
    if (error) throw error;
    const rows = data.filter(row => calendar.format(Date.parse(row.check_in_at)) === day);
    if (visitId) {
      const row = rows.find(r => r.id === visitId);
      if (!row) return conflict();
      const out = action === "out";
      if (out ? row.check_out_at || Date.parse(at) < Date.parse(row.check_in_at)
        : !missingCheckIn(row) || Date.parse(at) >= Date.parse(row.check_in_at)) return conflict();
      const start = Date.parse(out ? row.check_in_at : at);
      const end = Date.parse(out ? at : row.check_out_at);
      if (visitConflict(rows, start, end, visitId)) return conflict();
      const update = db.from("attendance_logs").update(out ? { check_out_at: at } : { check_in_at: at })
        .eq("org_id", orgId).eq("member_id", memberId).eq("id", visitId).eq("check_in_at", row.check_in_at);
      const saved = await (out ? update.is("check_out_at", null) : update.eq("check_out_at", row.check_out_at))
        .select("id").maybeSingle();
      if (saved.error) throw saved.error;
      return saved.data ? ok(saved.data) : conflict();
    }

    if (visitConflict(rows, Date.parse(at), checkOut ? Date.parse(checkOut) : Infinity)) return conflict();
    const visit = { org_id: orgId, member_id: memberId, method: "manual", check_in_at: at,
      check_out_at: checkOut ?? null, branch_id: member.data.branch_id };
    let saved = await db.from("attendance_logs").insert(visit);
    if (!visit.branch_id && saved.error?.code === "23502" && saved.error.message.includes("branch_id")) {
      const branches = await db.from("branches").select("id").eq("org_id", orgId).limit(2);
      if (branches.error) throw branches.error;
      if (branches.data.length !== 1) return fail(409, "Assign this member a branch before checking in.");
      saved = await db.from("attendance_logs").insert({ ...visit, branch_id: branches.data[0].id });
    }
    if (saved.error?.code === "23505") return conflict();
    if (saved.error) throw saved.error;
    return ok({ saved: true });
  } catch {
    return fail(503, "Couldn’t save attendance. Please retry.");
  }
}
