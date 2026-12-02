// lib/server/onboarding.ts
// Guarantees a member_onboarding_forms row exists for a member so that
// app-originated drafts/submissions are never lost when the trainer has not
// pre-created a form from the dashboard.

import type { SupabaseClient } from "@supabase/supabase-js";

type EnsureOnboardingFormParams = {
  db: SupabaseClient;
  memberId: string;
  orgId: string;
  formId?: string | null;
  createdBy?: string | null;
};

/**
 * Ensures a member_onboarding_forms row exists and returns its id.
 * - If `formId` is provided and exists, returns it unchanged.
 * - Otherwise returns the member's most recent form, or inserts a new one.
 * Returns null only if the insert fails (e.g. table not provisioned yet).
 */
export async function ensureOnboardingForm({
  db,
  memberId,
  orgId,
  formId,
  createdBy,
}: EnsureOnboardingFormParams): Promise<string | null> {
  if (formId) {
    const { data } = await db
      .from("member_onboarding_forms")
      .select("id")
      .eq("id", formId)
      .maybeSingle();
    if (data?.id) return data.id;
  }

  const { data: existing } = await db
    .from("member_onboarding_forms")
    .select("id")
    .eq("member_id", memberId)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (existing?.id) return existing.id;

  const { data: inserted } = await db
    .from("member_onboarding_forms")
    .insert({
      org_id: orgId,
      member_id: memberId,
      created_by: createdBy || null,
      version: "1.0",
      status: "sent",
    })
    .select("id")
    .single();

  return inserted?.id || null;
}