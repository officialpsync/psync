import { processGatewayPunch } from "@/lib/processGatewayPunch";
import type { NextRequest } from "next/server";
import { adminClient, getStaffContext } from "@/lib/server/auth";
import { pendingPunches } from "@/lib/server/attendanceRecovery";
import { isGatewayConfigured } from "@/lib/server/biometricGateway";
import { fail, ok, sameOrigin } from "@/lib/server/http";

async function handle(req: NextRequest) {
  if (!sameOrigin(req)) return fail(403, "Cross-origin requests are forbidden.");
  const auth = await getStaffContext(req.headers.get("authorization"));
  if (!auth.ok) return fail(auth.status, auth.error);
  const { ctx } = auth;
  if (!ctx.permissions.attendance) return fail(403, "Attendance permission required.");
  const start = Date.parse(req.nextUrl.searchParams.get("start") ?? "");
  const until = Date.parse(req.nextUrl.searchParams.get("until") ?? "");
  if (!(start < until && until - start <= 25 * 3600000)) return fail(400, "Select one attendance day.");
  if (!isGatewayConfigured()) return ok({ pending: [] });

  const db = adminClient();
  try {
    // Only accept event data from our gateway, never from a browser request.
    const punches = await pendingPunches(db, ctx.orgId, start, until);
    if (req.method === "GET") {
      return ok({ pending: punches.map(p => ({
        memberId: p.p_member_id, at: p.p_punched_at, state: p.p_punch_state,
      })) });
    }
    let processed = 0;
    for (const punch of punches.slice(0, 25)) {
      const { data, error } = await processGatewayPunch(db, punch);
      if (error || !data?.ok) {
        console.error("Attendance recovery failed", error?.code ?? data?.error);
        return fail(502, "Couldn’t import all device scans. Refresh and retry.", { processed });
      }
      processed++;
    }
    return ok({ processed, remaining: punches.length - processed });
  } catch {
    return fail(502, "Couldn’t check the biometric device for missing scans.");
  }
}

export { handle as GET, handle as POST };
