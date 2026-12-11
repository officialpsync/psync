// GET /api/gateway/members/resolve?gym_id=..&pin=..&branch_id=..
// Resolves a single member by biometric device PIN (biometric_pin, then member_code).
import { findMemberByPin, isUuid, normalizePin, requireGateway, unauthorizedGateway } from "@/lib/server/gateway";

export async function GET(req: Request) {
  const admin = requireGateway(req);
  if (!admin) return unauthorizedGateway();

  const { searchParams } = new URL(req.url);
  const gymId = searchParams.get("gym_id");
  const branchId = searchParams.get("branch_id");
  const pin = normalizePin(searchParams.get("pin"));

  if (!isUuid(gymId) || !pin) {
    return Response.json({ ok: false, error: "valid gym_id and pin required" }, { status: 400 });
  }

  const { member, reason } = await findMemberByPin(
    admin,
    gymId,
    pin,
    branchId && isUuid(branchId) ? branchId : null
  );

  if (!member) {
    return Response.json({ ok: false, reason: reason || "not_found" });
  }

  return Response.json({ ok: true, member });
}
