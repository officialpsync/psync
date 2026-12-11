// lib/server/gateway.ts
// Shared auth, PIN resolution, and attendance session helpers for gateway-facing routes.
import "./guard";
import type { SupabaseClient } from "@supabase/supabase-js";
import { adminClient } from "./auth";
import {
  checkGatewaySecret,
  formatLocalDate,
  isUuid,
  normalizePin,
  resolveAttendanceAction,
  type PunchMode,
  type ResolvedAction,
} from "@/lib/gatewayLogic";

export {
  checkGatewaySecret,
  formatLocalDate,
  isUuid,
  normalizePin,
  resolveAttendanceAction,
  type PunchMode,
  type ResolvedAction,
};

export function requireGateway(req: Request): SupabaseClient | null {
  if (!checkGatewaySecret(req)) return null;
  return adminClient();
}

export function unauthorizedGateway() {
  return Response.json({ error: "unauthorized" }, { status: 401 });
}

export type ResolvedPinMember = {
  id: string;
  org_id: string;
  branch_id: string | null;
  full_name: string;
  member_code: string | null;
  biometric_pin: string | null;
  status: string | null;
};

/**
 * Resolves a member inside an organization by biometric_pin first, then member_code.
 * Rejects ambiguous matches unless disambiguated by branch_id.
 */
export async function findMemberByPin(
  db: SupabaseClient,
  orgId: string,
  rawPin: string,
  branchId?: string | null
): Promise<{ member: ResolvedPinMember | null; reason?: string }> {
  const pin = normalizePin(rawPin);
  if (!pin) return { member: null, reason: "empty_pin" };

  // 1. Exact biometric_pin match
  const { data: pinMatches, error: pinErr } = await db
    .from("members")
    .select("id, org_id, branch_id, full_name, member_code, biometric_pin, status")
    .eq("org_id", orgId)
    .eq("biometric_pin", pin)
    .not("status", "in", '("archived","deleted")')
    .limit(5);

  if (!pinErr && pinMatches && pinMatches.length > 0) {
    const picked = pickBranchMatch(pinMatches as ResolvedPinMember[], branchId);
    if (picked) return { member: picked };
    return { member: null, reason: "ambiguous_pin" };
  }

  // 2. Fallback: exact case-insensitive member_code match
  const { data: codeMatches, error: codeErr } = await db
    .from("members")
    .select("id, org_id, branch_id, full_name, member_code, status")
    .eq("org_id", orgId)
    .ilike("member_code", pin)
    .not("status", "in", '("archived","deleted")')
    .limit(5);

  if (codeErr) {
    return { member: null, reason: codeErr.message };
  }
  if (!codeMatches || codeMatches.length === 0) {
    return { member: null, reason: "not_found" };
  }
  const normalized: ResolvedPinMember[] = codeMatches.map((m) => ({
    ...m,
    biometric_pin: null,
  }));
  const picked = pickBranchMatch(normalized, branchId);
  if (!picked) return { member: null, reason: "ambiguous_member_code" };
  return { member: picked };
}

function pickBranchMatch(rows: ResolvedPinMember[], branchId?: string | null): ResolvedPinMember | null {
  if (rows.length === 1) return rows[0];
  if (branchId) {
    const branchExact = rows.filter((r) => r.branch_id === branchId);
    if (branchExact.length === 1) return branchExact[0];
  }
  return null;
}
