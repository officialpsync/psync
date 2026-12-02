// app/api/portal/chat/route.ts
// Member-facing Chat API for Psync mobile app and web portal.
// Uses adminClient so member chat works reliably without client-side RLS failures,
// scoped strictly to the resolved member and their gym organization.

import { NextRequest, NextResponse } from "next/server";
import { adminClient } from "@/lib/server/auth";
import { ensureChatConversation, markConversationReadBy } from "@/lib/server/chat";
import { resolvePortalMember } from "@/lib/server/portalMember";

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization",
  "Cache-Control": "no-store",
};

export async function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: CORS_HEADERS });
}

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const memberId = searchParams.get("m") || searchParams.get("memberId");
  const phone = searchParams.get("phone");
  const after = searchParams.get("after");
  const limitRaw = Number(searchParams.get("limit") || "500");
  const limit = Number.isFinite(limitRaw) && limitRaw > 0 ? Math.min(limitRaw, 500) : 500;

  if (!memberId && !phone) {
    return NextResponse.json(
      { ok: false, error: "Provide memberId (?m=) or phone (?phone=)" },
      { status: 400, headers: CORS_HEADERS }
    );
  }

  try {
    const db = adminClient();
    const member = await resolvePortalMember(db, { memberId, phone });
    if (!member) {
      return NextResponse.json(
        { ok: false, error: "Member not found." },
        { status: 404, headers: CORS_HEADERS }
      );
    }

    const [orgRes, conversation] = await Promise.all([
      db.from("organizations").select("name").eq("id", member.org_id).maybeSingle(),
      ensureChatConversation(db, member.org_id, member.id),
    ]);

    const branchObj = Array.isArray(member.branches) ? member.branches[0] : member.branches;
    const gymName = branchObj?.name || orgRes.data?.name || "Psync Club";

    let msgQuery = db
      .from("chat_messages")
      .select("*")
      .eq("conversation_id", conversation.id)
      .order("created_at", { ascending: true })
      .limit(limit);

    if (after && !Number.isNaN(new Date(after).getTime())) {
      msgQuery = msgQuery.gt("created_at", after);
    }

    const { data: messages, error: msgErr } = await msgQuery;
    if (msgErr) throw msgErr;

    return NextResponse.json(
      {
        ok: true,
        conversation,
        messages: messages || [],
        gymName,
        memberUnreadCount: Number(conversation.member_unread_count) || 0,
      },
      { headers: CORS_HEADERS }
    );
  } catch (err: unknown) {
    console.error("Portal chat GET error:", err);
    const message = err instanceof Error ? err.message : "Failed to load chat";
    return NextResponse.json(
      { ok: false, error: message },
      { status: 500, headers: CORS_HEADERS }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const payload = await req.json();
    const action = typeof payload?.action === "string" ? payload.action : "send";
    const memberId = payload?.memberId || payload?.m;
    const phone = payload?.phone;

    if (!memberId && !phone) {
      return NextResponse.json(
        { ok: false, error: "memberId is required." },
        { status: 400, headers: CORS_HEADERS }
      );
    }

    const db = adminClient();
    const member = await resolvePortalMember(db, { memberId, phone });
    if (!member) {
      return NextResponse.json(
        { ok: false, error: "Member not found." },
        { status: 404, headers: CORS_HEADERS }
      );
    }

    const conversation = await ensureChatConversation(db, member.org_id, member.id);

    if (action === "mark_read") {
      await markConversationReadBy(db, conversation.id, "member");
      return NextResponse.json({ ok: true }, { headers: CORS_HEADERS });
    }

    if (action === "ensure_conversation") {
      return NextResponse.json({ ok: true, conversation }, { headers: CORS_HEADERS });
    }

    // action === "send"
    const rawBody = typeof payload?.body === "string" ? payload.body.trim() : "";
    const attachmentUrl =
      typeof payload?.attachmentUrl === "string" && payload.attachmentUrl.trim()
        ? payload.attachmentUrl.trim()
        : null;
    const attachmentType =
      typeof payload?.attachmentType === "string" && payload.attachmentType.trim()
        ? payload.attachmentType.trim().slice(0, 20)
        : null;

    if (!rawBody && !attachmentUrl) {
      return NextResponse.json(
        { ok: false, error: "Message body or attachment is required." },
        { status: 400, headers: CORS_HEADERS }
      );
    }

    if (rawBody.length > 4000) {
      return NextResponse.json(
        { ok: false, error: "Message is too long (max 4000 characters)." },
        { status: 400, headers: CORS_HEADERS }
      );
    }

    const { data: message, error: insErr } = await db
      .from("chat_messages")
      .insert({
        conversation_id: conversation.id,
        org_id: member.org_id,
        sender_type: "member",
        sender_id: member.id,
        sender_name: member.full_name || "Member",
        body: rawBody || null,
        attachment_url: attachmentUrl,
        attachment_type: attachmentType,
      })
      .select("*")
      .single();

    if (insErr) throw insErr;

    const { data: updatedConv } = await db
      .from("chat_conversations")
      .select("*")
      .eq("id", conversation.id)
      .maybeSingle();

    return NextResponse.json(
      { ok: true, message, conversation: updatedConv || conversation },
      { headers: CORS_HEADERS }
    );
  } catch (err: unknown) {
    console.error("Portal chat POST error:", err);
    const message = err instanceof Error ? err.message : "Failed to send message";
    return NextResponse.json(
      { ok: false, error: message },
      { status: 500, headers: CORS_HEADERS }
    );
  }
}
