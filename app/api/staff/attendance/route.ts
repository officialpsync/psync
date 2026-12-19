import type { NextRequest } from "next/server";
import { adminClient, getStaffContext } from "@/lib/server/auth";
import { sameOrigin, ok, fail, readJson } from "@/lib/server/http";
import { saveShift, shifts } from "@/lib/server/staffAttendance";
import { UUID_RE } from "@/lib/server/biometricGateway";
import { validCustom } from "@/lib/reportDateRange";
import { shiftTime } from "@/lib/staffAttendance";

async function handle(req: NextRequest) {
  if (!sameOrigin(req)) return fail(403, "Cross-origin request.");
  const auth = await getStaffContext(req.headers.get("authorization"));
  if (!auth.ok) return fail(auth.status, auth.error);
  const { orgId, role } = auth.ctx;
  if (role !== "owner" && role !== "manager") return fail(403, "Manager access required.");
  try {
    if (req.method === "GET") {
      const start = req.nextUrl.searchParams.get("start");
      const end = req.nextUrl.searchParams.get("end");
      if ((start !== null || end !== null) && !validCustom(start, end)) return fail(400, "Invalid dates.");
      return ok({ shifts: await shifts(orgId, start ? Date.parse(start) : 0, end ? Date.parse(end) : 8640000000000000) });
    }
    const body = await readJson(req, 4096);
    const { staffId, date, action, time, version, clockOut, timeZone = "Asia/Kolkata" } = body ?? {};
    if (typeof staffId !== "string" || !UUID_RE.test(staffId) || typeof date !== "string" ||
        !validCustom(date, date) || typeof timeZone !== "string" ||
        typeof version !== "number" || typeof action !== "string" || !["in", "out", "absent"].includes(action) ||
        (clockOut != null && action !== "in")) return fail(400, "Invalid shift.");
    let now: string;
    try {
      now = new Intl.DateTimeFormat("sv-SE", {
        timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
      }).format(new Date());
    } catch { return fail(400, "Invalid time zone."); }
    const times = action === "absent" ? [] : clockOut == null ? [time] : [time, clockOut];
    if (date > now.slice(0, 10) || times.some(t => !shiftTime(t) || date + " " + shiftTime(t) > now)) {
      return fail(400, "Enter valid shift times up to now.");
    }
    const { data, error } = await adminClient().from("staff").select("id, is_active")
      .eq("org_id", orgId).eq("id", staffId).maybeSingle();
    if (error) throw error;
    if (!data || (!data.is_active && action === "in")) return fail(403, "Staff member unavailable.");
    const saved = await saveShift(orgId, staffId, date, { action, time, version, clockOut });
    if (!saved) return fail(409, "Shift changed or time invalid. Review the times and retry.");
    return ok(saved);
  } catch {
    return fail(503, "Staff attendance unavailable. Please retry.");
  }
}

export { handle as GET, handle as POST };
