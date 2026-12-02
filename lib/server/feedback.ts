// lib/server/feedback.ts
// Shared server-side feedback helpers using adminClient so member submissions
// (mobile app + portal token links) and dashboard staff actions stay synced on a
// canonical org-level record.

import type { SupabaseClient } from "@supabase/supabase-js";
import {
  FEEDBACK_CATEGORIES,
  isFeedbackCategory,
  type FeedbackCategory,
  type FeedbackEntry,
  type FeedbackRequest,
} from "@/lib/feedback";

type PrefRow = {
  id?: string;
  org_id: string;
  user_id: string;
  value: unknown;
  updated_at?: string;
};

export type PendingMemberFeedbackRequest = {
  requestId: string;
  token: string;
  title: string;
  message: string;
  category: FeedbackCategory;
  created_at: string;
  sent_at: string;
};

async function resolveCanonicalOwnerUserId(
  db: SupabaseClient,
  orgId: string,
  preferredUserId?: string | null,
  scopes: string[] = ["member_feedback", "feedback_requests"]
): Promise<string | null> {
  const { data: existingPref } = await db
    .from("ps_layout_prefs")
    .select("user_id")
    .eq("org_id", orgId)
    .in("scope", scopes)
    .order("updated_at", { ascending: true })
    .limit(1)
    .maybeSingle();

  if (existingPref?.user_id) return existingPref.user_id;

  const { data: roleRows } = await db
    .from("user_roles")
    .select("user_id, staff_role, role")
    .eq("org_id", orgId)
    .limit(20);

  const candidates: string[] = [];
  if (Array.isArray(roleRows) && roleRows.length > 0) {
    const owner = roleRows.find((r) => r.staff_role === "owner" || r.role === "owner");
    if (owner?.user_id) candidates.push(owner.user_id);
    for (const r of roleRows) {
      if (r?.user_id && !candidates.includes(r.user_id)) candidates.push(r.user_id);
    }
  }
  if (preferredUserId && !candidates.includes(preferredUserId)) {
    candidates.push(preferredUserId);
  }

  // Prefer a user_id that does not already hold this scope in a different org
  const primaryScope = scopes[0];
  if (primaryScope && candidates.length > 1) {
    const { data: conflicting } = await db
      .from("ps_layout_prefs")
      .select("user_id, org_id")
      .eq("scope", primaryScope)
      .in("user_id", candidates);

    const takenElsewhere = new Set(
      (conflicting || [])
        .filter((row) => row.org_id !== orgId)
        .map((row) => row.user_id)
    );
    const cleanCandidate = candidates.find((uid) => !takenElsewhere.has(uid));
    if (cleanCandidate) return cleanCandidate;
  }

  return candidates[0] || null;
}

function mergeById<T extends { id?: string }>(rows: PrefRow[], sortKey: "created_at"): T[] {
  const map = new Map<string, T>();
  for (const row of rows) {
    if (!Array.isArray(row.value)) continue;
    for (const item of row.value as T[]) {
      if (item && typeof item === "object" && item.id && !map.has(item.id)) {
        map.set(item.id, item);
      }
    }
  }
  return Array.from(map.values()).sort((a, b) => {
    const ta = new Date(String((a as Record<string, unknown>)[sortKey] || 0)).getTime();
    const tb = new Date(String((b as Record<string, unknown>)[sortKey] || 0)).getTime();
    return (Number.isNaN(tb) ? 0 : tb) - (Number.isNaN(ta) ? 0 : ta);
  });
}

async function saveCanonicalOrgScope<T>(
  db: SupabaseClient,
  orgId: string,
  scope: "member_feedback" | "feedback_requests",
  value: T[],
  preferredUserId?: string | null
) {
  const now = new Date().toISOString();
  const { data: existingRows, error: selErr } = await db
    .from("ps_layout_prefs")
    .select("id, user_id, updated_at")
    .eq("org_id", orgId)
    .eq("scope", scope)
    .order("updated_at", { ascending: true });

  if (selErr) throw selErr;

  const canonicalRow = existingRows?.[0];
  if (canonicalRow?.id) {
    const { error: updateErr } = await db
      .from("ps_layout_prefs")
      .update({
        value,
        updated_at: now,
      })
      .eq("id", canonicalRow.id);
    if (updateErr) throw updateErr;
  } else {
    const canonicalUserId =
      (await resolveCanonicalOwnerUserId(db, orgId, preferredUserId, [scope])) ||
      preferredUserId;

    if (!canonicalUserId) {
      throw new Error("No staff user found for organization to store feedback.");
    }

    const { error: upsertErr } = await db.from("ps_layout_prefs").upsert(
      {
        org_id: orgId,
        user_id: canonicalUserId,
        scope,
        value,
        updated_at: now,
      },
      { onConflict: "user_id,scope" }
    );
    if (upsertErr) throw upsertErr;
  }

  // Keep any legacy per-staff duplicate rows aligned to avoid stale reads
  const keepUserId = canonicalRow?.user_id;
  const extraIds = (existingRows || [])
    .slice(1)
    .map((r) => r.id)
    .filter((id): id is string => Boolean(id));

  if (extraIds.length > 0 && keepUserId) {
    await db
      .from("ps_layout_prefs")
      .delete()
      .eq("org_id", orgId)
      .eq("scope", scope)
      .in("id", extraIds);
  }
}

export async function loadOrgFeedback(db: SupabaseClient, orgId: string): Promise<FeedbackEntry[]> {
  const { data, error } = await db
    .from("ps_layout_prefs")
    .select("org_id, user_id, value, updated_at")
    .eq("org_id", orgId)
    .eq("scope", "member_feedback")
    .order("updated_at", { ascending: false });

  if (error) throw error;
  return mergeById<FeedbackEntry>((data || []) as PrefRow[], "created_at");
}

export async function saveOrgFeedback(
  db: SupabaseClient,
  orgId: string,
  entries: FeedbackEntry[],
  preferredUserId?: string | null
) {
  await saveCanonicalOrgScope(db, orgId, "member_feedback", entries, preferredUserId);
}

export async function loadOrgFeedbackRequests(
  db: SupabaseClient,
  orgId: string
): Promise<FeedbackRequest[]> {
  const { data, error } = await db
    .from("ps_layout_prefs")
    .select("org_id, user_id, value, updated_at")
    .eq("org_id", orgId)
    .eq("scope", "feedback_requests")
    .order("updated_at", { ascending: false });

  if (error) throw error;
  return mergeById<FeedbackRequest>((data || []) as PrefRow[], "created_at");
}

export async function saveOrgFeedbackRequests(
  db: SupabaseClient,
  orgId: string,
  requests: FeedbackRequest[],
  preferredUserId?: string | null
) {
  await saveCanonicalOrgScope(db, orgId, "feedback_requests", requests, preferredUserId);
}

export async function findFeedbackRequestByToken(
  db: SupabaseClient,
  token: string
): Promise<{
  prefRow: PrefRow;
  requests: FeedbackRequest[];
  requestIndex: number;
  recipientIndex: number;
} | null> {
  const { data: prefRows, error } = await db
    .from("ps_layout_prefs")
    .select("org_id, user_id, value, updated_at")
    .eq("scope", "feedback_requests")
    .order("updated_at", { ascending: false });

  if (error || !prefRows) return null;

  for (const row of prefRows as PrefRow[]) {
    if (!Array.isArray(row.value)) continue;
    const requests = row.value as FeedbackRequest[];
    for (let ri = 0; ri < requests.length; ri++) {
      const recipients = requests[ri]?.recipients;
      if (!Array.isArray(recipients)) continue;
      const recIndex = recipients.findIndex((rec) => rec?.token === token);
      if (recIndex !== -1) {
        return {
          prefRow: row,
          requests,
          requestIndex: ri,
          recipientIndex: recIndex,
        };
      }
    }
  }

  return null;
}

export async function getMemberFeedbackBundle(
  db: SupabaseClient,
  orgId: string,
  memberId: string
) {
  const [orgRes, allEntries, allRequests] = await Promise.all([
    db.from("organizations").select("name").eq("id", orgId).maybeSingle(),
    loadOrgFeedback(db, orgId),
    loadOrgFeedbackRequests(db, orgId),
  ]);

  const entries = allEntries.filter((e) => e.member_id === memberId);

  const pendingRequests: PendingMemberFeedbackRequest[] = [];
  for (const req of allRequests) {
    const rec = Array.isArray(req.recipients)
      ? req.recipients.find((r) => r?.member_id === memberId && r?.status === "pending")
      : null;
    if (rec?.token) {
      pendingRequests.push({
        requestId: req.id,
        token: rec.token,
        title: req.title,
        message: req.message,
        category: isFeedbackCategory(req.category) ? req.category : "general",
        created_at: req.created_at,
        sent_at: rec.sent_at,
      });
    }
  }

  return {
    orgName: orgRes.data?.name || "Your Gym",
    entries,
    pendingRequests,
    categories: FEEDBACK_CATEGORIES,
  };
}

export async function submitMemberFeedbackEntry(
  db: SupabaseClient,
  params: {
    orgId: string;
    memberId: string;
    memberName: string;
    rating: number;
    category?: unknown;
    comments: string;
    token?: string | null;
    preferredUserId?: string | null;
  }
): Promise<{ entry: FeedbackEntry; updatedRequests?: FeedbackRequest[] }> {
  const now = new Date().toISOString();
  const feedbackId = `fb-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

  let requests: FeedbackRequest[] | null = null;
  let matchedRequestIndex = -1;
  let matchedRecipientIndex = -1;

  if (params.token) {
    requests = await loadOrgFeedbackRequests(db, params.orgId);
    for (let ri = 0; ri < requests.length; ri++) {
      const recs = requests[ri]?.recipients;
      if (!Array.isArray(recs)) continue;
      const idx = recs.findIndex(
        (r) => r?.token === params.token && (!params.memberId || r.member_id === params.memberId)
      );
      if (idx !== -1) {
        matchedRequestIndex = ri;
        matchedRecipientIndex = idx;
        break;
      }
    }
  }

  const matchedReq = matchedRequestIndex !== -1 && requests ? requests[matchedRequestIndex] : null;
  const matchedRec =
    matchedReq && matchedRecipientIndex !== -1
      ? matchedReq.recipients[matchedRecipientIndex]
      : null;

  if (matchedRec?.status === "submitted") {
    const err = new Error("Feedback has already been submitted for this request. Thank you!");
    (err as Error & { status?: number }).status = 409;
    throw err;
  }

  const category: FeedbackCategory = isFeedbackCategory(params.category)
    ? params.category
    : matchedReq && isFeedbackCategory(matchedReq.category)
      ? matchedReq.category
      : "general";

  const newEntry: FeedbackEntry = {
    id: feedbackId,
    member_id: params.memberId,
    member_name: params.memberName || "Member",
    rating: params.rating,
    category,
    comments: params.comments,
    status: "open",
    created_at: now,
    source: matchedReq ? "member_request" : "member_app",
    ...(matchedReq ? { request_id: matchedReq.id } : {}),
  };

  const currentFeedback = await loadOrgFeedback(db, params.orgId);
  await saveOrgFeedback(db, params.orgId, [newEntry, ...currentFeedback], params.preferredUserId);

  let updatedRequests: FeedbackRequest[] | undefined;
  if (requests && matchedRequestIndex !== -1 && matchedRecipientIndex !== -1) {
    updatedRequests = requests.map((r, ri) => {
      if (ri !== matchedRequestIndex) return r;
      return {
        ...r,
        recipients: r.recipients.map((rec, recIdx) =>
          recIdx === matchedRecipientIndex
            ? {
                ...rec,
                status: "submitted" as const,
                submitted_at: now,
                feedback_id: feedbackId,
                rating: params.rating,
              }
            : rec
        ),
      };
    });
    await saveOrgFeedbackRequests(db, params.orgId, updatedRequests, params.preferredUserId);
  }

  return { entry: newEntry, updatedRequests };
}
