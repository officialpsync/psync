// app/api/chat/route.ts
// Authenticated staff Chat API for the Psync dashboard.
// Uses getStaffContext() so org_id and user_id are always verified server-side.

import { NextRequest } from "next/server";
import { adminClient, getStaffContext } from "@/lib/server/auth";
import { ensureChatConversation, markConversationReadBy } from "@/lib/server/chat";
import { fail, ok, readJson } from "@/lib/server/http";

async function resolveStaffName(db: ReturnType<typeof adminClient>, orgId: string, userId: string) {
  try {
    const { data: userData } = await db.auth.admin.getUserById(userId);
    const user = userData?.user;
    const meta = user?.user_metadata as Record<string, unknown> | undefined;
    const fromMeta = [meta?.name, meta?.full_name, meta?.username].find(
      (v): v is string => typeof v === "string" && !!v.trim()
    )?.trim();
    if (fromMeta) return fromMeta;

    const filter = user?.email ? `user_id.eq.${userId},email.eq.${user.email}` : `user_id.eq.${userId}`;
    const { data: staff } = await db
      .from("staff")
      .select("name")
      .eq("org_id", orgId)
      .or(filter)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (staff?.name?.trim()) return staff.name.trim();
    if (user?.email) return user.email.split("@")[0] || "Staff";
  } catch {
    // Non-fatal fallback
  }
  return "Staff";
}

export async function GET(req: NextRequest) {
  const auth = await getStaffContext(req.headers.get("authorization"));
  if (!auth.ok) return fail(auth.status, auth.error);

  const { orgId, userId } = auth.ctx;
  const db = adminClient();
  const { searchParams } = new URL(req.url);
  const conversationId = searchParams.get("conversationId")?.trim();

  try {
    if (conversationId) {
      const { data: conv, error: convErr } = await db
        .from("chat_conversations")
        .select("id, org_id")
        .eq("id", conversationId)
        .eq("org_id", orgId)
        .maybeSingle();

      if (convErr) throw convErr;
      if (!conv) return fail(404, "Conversation not found.");

      const { data: messages, error: msgErr } = await db
        .from("chat_messages")
        .select("*")
        .eq("conversation_id", conversationId)
        .order("created_at", { ascending: true })
        .limit(500);

      if (msgErr) throw msgErr;
      return ok({ ok: true, messages: messages || [] });
    }

    const [membersRes, convsRes, staffName] = await Promise.all([
      db
        .from("members")
        .select("id, full_name, phone, status")
        .eq("org_id", orgId)
        .order("full_name", { ascending: true }),
      db.from("chat_conversations").select("*").eq("org_id", orgId),
      resolveStaffName(db, orgId, userId),
    ]);

    if (membersRes.error) throw membersRes.error;
    if (convsRes.error) throw convsRes.error;

    return ok({
      ok: true,
      orgId,
      userId,
      staffName,
      members: membersRes.data || [],
      conversations: convsRes.data || [],
    });
  } catch (err: unknown) {
    console.error("Dashboard chat GET error:", err);
    const message = err instanceof Error ? err.message : "Failed to load chat data.";
    return fail(500, message);
  }
}

export async function POST(req: NextRequest) {
  const auth = await getStaffContext(req.headers.get("authorization"));
  if (!auth.ok) return fail(auth.status, auth.error);

  const body = await readJson(req, 32 * 1024);
  if (!body) return fail(400, "Invalid JSON payload.");

  const { orgId, userId } = auth.ctx;
  const db = adminClient();
  const action = typeof body.action === "string" ? body.action : "send";

  try {
    if (action === "mark_read") {
      const conversationId = typeof body.conversationId === "string" ? body.conversationId.trim() : "";
      if (!conversationId) return fail(400, "conversationId is required.");

      const { data: conv } = await db
        .from("chat_conversations")
        .select("id")
        .eq("id", conversationId)
        .eq("org_id", orgId)
        .maybeSingle();

      if (!conv) return fail(404, "Conversation not found.");
      await markConversationReadBy(db, conversationId, "staff");
      return ok({ ok: true });
    }

    const memberId = typeof body.memberId === "string" ? body.memberId.trim() : "";
    if (!memberId) return fail(400, "memberId is required.");

    const { data: member } = await db
      .from("members")
      .select("id")
      .eq("id", memberId)
      .eq("org_id", orgId)
      .maybeSingle();

    if (!member) return fail(404, "Member not found in this gym.");

    const conversation = await ensureChatConversation(db, orgId, memberId);

    if (action === "ensure_conversation") {
      return ok({ ok: true, conversation });
    }

    // action === "send"
    const text = typeof body.body === "string" ? body.body.trim() : "";
    const attachmentUrl =
      typeof body.attachmentUrl === "string" && body.attachmentUrl.trim()
        ? body.attachmentUrl.trim()
        : null;
    const attachmentType =
      typeof body.attachmentType === "string" && body.attachmentType.trim()
        ? body.attachmentType.trim().slice(0, 20)
        : null;

    if (!text && !attachmentUrl) {
      return fail(400, "Message body or attachment is required.");
    }
    if (text.length > 4000) {
      return fail(400, "Message is too long (max 4000 characters).");
    }

    const senderName =
      typeof body.senderName === "string" && body.senderName.trim()
        ? body.senderName.trim().slice(0, 120)
        : await resolveStaffName(db, orgId, userId);

    const { data: message, error: insErr } = await db
      .from("chat_messages")
      .insert({
        conversation_id: conversation.id,
        org_id: orgId,
        sender_type: "staff",
        sender_id: userId,
        sender_name: senderName,
        body: text || null,
        attachment_url: attachmentUrl,
        attachment_type: attachmentType,
      })
      .select("*")
      .single();

    if (insErr) throw insErr;

    // Staff replying in a thread implicitly acknowledges pending member messages.
    await markConversationReadBy(db, conversation.id, "staff").catch(() => {});

    const { data: updatedConv } = await db
      .from("chat_conversations")
      .select("*")
      .eq("id", conversation.id)
      .maybeSingle();

    return ok({
      ok: true,
      message,
      conversation: updatedConv || conversation,
    });
  } catch (err: unknown) {
    console.error("Dashboard chat POST error:", err);
    const message = err instanceof Error ? err.message : "Failed to send message.";
    return fail(500, message);
  }
}
