// GET /api/gateway/gyms?gym_id=..&branch_id=..
// Confirms an organization (and optionally a branch) exists and is claimable.
import { isUuid, requireGateway, unauthorizedGateway } from "@/lib/server/gateway";

export async function GET(req: Request) {
  const admin = requireGateway(req);
  if (!admin) return unauthorizedGateway();

  const { searchParams } = new URL(req.url);
  const gymId = searchParams.get("gym_id");
  const branchId = searchParams.get("branch_id");
  if (!isUuid(gymId)) {
    return Response.json({ ok: false, error: "valid gym_id required" }, { status: 400 });
  }
  if (branchId && !isUuid(branchId)) {
    return Response.json({ ok: false, error: "invalid branch_id" }, { status: 400 });
  }

  const { data: org, error } = await admin
    .from("organizations")
    .select("id, name")
    .eq("id", gymId)
    .maybeSingle();

  if (error) {
    return Response.json({ ok: false, error: error.message }, { status: 500 });
  }
  if (!org) {
    return Response.json({ ok: false });
  }

  const { data: branches, error: brErr } = await admin
    .from("branches")
    .select("id, name, org_id")
    .eq("org_id", gymId);

  if (brErr) {
    return Response.json({ ok: false, error: brErr.message }, { status: 500 });
  }

  let branch = null;
  if (branchId) {
    branch = (branches || []).find((b) => b.id === branchId) || null;
    if (!branch) {
      return Response.json({ ok: false });
    }
  }

  return Response.json({
    ok: true,
    gym: { id: org.id, name: org.name, branches: branches || [] },
    branch,
  });
}
