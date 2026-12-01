// lib/server/chat.ts
// Shared server-side chat helpers using adminClient for both portal (member)
// and dashboard (staff) API routes.

import type { SupabaseClient } from "@supabase/supabase-js";

export async function ensureChatConversation(
  db: SupabaseClient,
  orgId: string,
  memberId: string
) {
  const { data: existing, error: selErr } = await db
    .from("chat_conversations")
    .select("*")
    .eq("org_id", orgId)
    .eq("member_id", memberId)
    .maybeSingle();

  if (selErr) throw selErr;
  if (existing?.id) return existing;

  const { data: inserted, error: insErr } = await db
    .from("chat_conversations")
    .insert({ org_id: orgId, member_id: memberId })
    .select("*")
    .single();

  if (!insErr && inserted) return inserted;

  // Handle concurrent insert race on (org_id, member_id)
  const { data: winner, error: retryErr } = await db
    .from("chat_conversations")
    .select("*")
    .eq("org_id", orgId)
    .eq("member_id", memberId)
    .maybeSingle();

  if (retryErr) throw retryErr;
  if (!winner) throw insErr || new Error("Could not create conversation");
  return winner;
}

export async function markConversationReadBy(
  db: SupabaseClient,
  conversationId: string,
  readerType: "member" | "staff"
) {
  const incomingSenderType = readerType === "member" ? "staff" : "member";
  const unreadColumn =
    readerType === "member" ? "member_unread_count" : "staff_unread_count";

  const [{ error: msgErr }, { error: convErr }] = await Promise.all([
    db
      .from("chat_messages")
      .update({ read_at: new Date().toISOString() })
      .eq("conversation_id", conversationId)
      .eq("sender_type", incomingSenderType)
      .is("read_at", null),
    db
      .from("chat_conversations")
      .update({ [unreadColumn]: 0 })
      .eq("id", conversationId),
  ]);

  if (msgErr) throw msgErr;
  if (convErr) throw convErr;
}
