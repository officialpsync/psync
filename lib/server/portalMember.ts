// lib/server/portalMember.ts
// Resolves a member record for portal/mobile API endpoints by UUID, member_code,
// UUID prefix, phone number, or email using the server-side admin client.

import type { SupabaseClient } from "@supabase/supabase-js";

export type PortalMemberRecord = Record<string, unknown> & {
  id: string;
  org_id: string;
  full_name?: string | null;
  member_code?: string | null;
  phone?: string | null;
  branches?: { name?: string | null; address?: string | null; phone?: string | null } | Array<{ name?: string | null; address?: string | null; phone?: string | null }> | null;
};

export async function resolvePortalMember(
  db: SupabaseClient,
  { memberId, phone }: { memberId?: string | null; phone?: string | null }
): Promise<PortalMemberRecord | null> {
  let member: PortalMemberRecord | null = null;

  if (memberId) {
    const cleanId = memberId.trim();
    const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(cleanId);

    if (isUuid) {
      const { data } = await db
        .from("members")
        .select("*, branches(name, address, phone)")
        .eq("id", cleanId)
        .maybeSingle();
      member = data;
    }

    // If not UUID or not found, try matching by member_code (case-insensitive)
    if (!member) {
      const { data } = await db
        .from("members")
        .select("*, branches(name, address, phone)")
        .ilike("member_code", cleanId)
        .limit(1)
        .maybeSingle();
      member = data;
    }

    // If not found and input is 6+ characters (UUID prefix or code)
    if (!member && cleanId.length >= 6) {
      const { data: allMembers } = await db
        .from("members")
        .select("*, branches(name, address, phone)")
        .limit(500);
      const match = ((allMembers || []) as PortalMemberRecord[]).find(
        (m) =>
          m.id.toLowerCase().startsWith(cleanId.toLowerCase()) ||
          (m.member_code && m.member_code.toLowerCase() === cleanId.toLowerCase())
      );
      if (match) member = match;
    }

    // Fallback: check if memberId is a phone number or email
    if (!member) {
      const cleanDigits = cleanId.replace(/\D/g, "");
      if (cleanDigits.length >= 10) {
        const c10 = cleanDigits.slice(-10);
        const { data } = await db
          .from("members")
          .select("*, branches(name, address, phone)")
          .or(`phone.eq.${c10},phone.eq.+91${c10},phone.ilike.%${c10}%`)
          .limit(1)
          .maybeSingle();
        member = data;
      } else if (cleanId.includes("@")) {
        const { data } = await db
          .from("members")
          .select("*, branches(name, address, phone)")
          .ilike("email", cleanId)
          .limit(1)
          .maybeSingle();
        member = data;
      }
    }
  } else if (phone) {
    const cleanPhone = phone.replace(/\D/g, "").slice(-10);
    if (cleanPhone) {
      const { data } = await db
        .from("members")
        .select("*, branches(name, address, phone)")
        .or(`phone.eq.${cleanPhone},phone.eq.+91${cleanPhone},phone.ilike.%${cleanPhone}%`)
        .limit(1)
        .maybeSingle();
      member = data;
    }
  }

  return member;
}
