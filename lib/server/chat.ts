// lib/server/chat.ts
// Shared server-side chat helpers using adminClient for both portal (member)
// and dashboard (staff) API routes.

import type { SupabaseClient } from "@supabase/supabase-js";

const SHORT_ATTACHMENT_TYPES: Record<string, string> = {
  "image/jpg": "image/jpeg",
  "audio/mp3": "audio/mpeg",
  "application/x-pdf": "application/pdf",
  "application/acrobat": "application/pdf",
  "applications/vnd.pdf": "application/pdf",
  "text/pdf": "application/pdf",
  "text/comma-separated-values": "text/csv",
  "application/csv": "text/csv",
  "application/x-csv": "text/csv",
  "text/rtf": "application/rtf",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "application/docx",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": "application/xlsx",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation": "application/pptx",
  "application/vnd.oasis.opendocument.text": "application/odt",
  "application/vnd.oasis.opendocument.spreadsheet": "application/ods",
  "application/vnd.oasis.opendocument.presentation": "application/odp",
  "application/vnd.ms-excel": "application/xls",
  "application/vnd.ms-powerpoint": "application/ppt",
  "application/x-zip-compressed": "application/zip",
};

/**
 * Normalizes a MIME or attachment type to fit chat_messages.attachment_type (VARCHAR(20))
 * without truncating long Office MIME strings mid-word.
 */
export function normalizeChatAttachmentType(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const clean = raw.split(";")[0].trim().toLowerCase();
  if (!clean) return null;
  const mapped = SHORT_ATTACHMENT_TYPES[clean] || clean;
  if (mapped.length <= 20) return mapped;
  if (mapped.startsWith("image/")) return "image";
  if (mapped.startsWith("video/")) return "video";
  if (mapped.startsWith("audio/")) return "audio";
  return "file";
}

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
