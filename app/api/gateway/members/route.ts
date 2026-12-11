// GET /api/gateway/members?gym_id=..&branch_id=..
// Member directory for device-user mapping and auto-matching by PIN / member_code.
import { isUuid, requireGateway, unauthorizedGateway } from "@/lib/server/gateway";

export async function GET(req: Request) {
  const admin = requireGateway(req);
  if (!admin) return unauthorizedGateway();

  const { searchParams } = new URL(req.url);
  const gymId = searchParams.get("gym_id");
  const branchId = searchParams.get("branch_id");
  if (!isUuid(gymId)) return Response.json({ members: [] });

  let query = admin
    .from("members")
    .select("id, member_code, biometric_pin, full_name, phone, branch_id, org_id, status")
    .eq("org_id", gymId)
    .not("status", "in", '("archived","deleted")')
    .order("full_name", { ascending: true })
    .limit(10000);

  if (branchId && isUuid(branchId)) {
    query = query.or(`branch_id.eq.${branchId},branch_id.is.null`);
  }

  const { data, error } = await query;
  if (error) {
    // Graceful fallback if biometric_pin migration has not been applied yet.
    if (/biometric_pin/i.test(error.message)) {
      let fallback = admin
        .from("members")
        .select("id, member_code, full_name, phone, branch_id, org_id, status")
        .eq("org_id", gymId)
        .not("status", "in", '("archived","deleted")')
        .order("full_name", { ascending: true })
        .limit(10000);
      if (branchId && isUuid(branchId)) {
        fallback = fallback.or(`branch_id.eq.${branchId},branch_id.is.null`);
      }
      const fbRes = await fallback;
      if (fbRes.error) {
        return Response.json({ error: fbRes.error.message }, { status: 500 });
      }
      return Response.json({
        members: (fbRes.data || []).map((m) => ({ ...m, biometric_pin: null })),
      });
    }
    return Response.json({ error: error.message }, { status: 500 });
  }

  return Response.json({ members: data || [] });
}
