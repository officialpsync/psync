// app/api/portal/chat/call/route.ts
// Member-facing call signaling & ICE config API for the Psync mobile app and web portal.

import { NextRequest, NextResponse } from "next/server";
import { adminClient } from "@/lib/server/auth";
import {
  createCallInvite,
  getCallRecord,
  getIceServers,
  getIncomingCallForMember,
  updateCallSignal,
} from "@/lib/server/callSignaling";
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
  const mode = searchParams.get("mode") || "";
  const callId = searchParams.get("callId")?.trim() || "";

  if (mode === "ice") {
    const iceServers = await getIceServers();
    return NextResponse.json({ ok: true, iceServers }, { headers: CORS_HEADERS });
  }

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

    if (callId) {
      const call = await getCallRecord(callId);
      if (!call || call.memberId !== member.id) {
        return NextResponse.json({ ok: true, call: null }, { headers: CORS_HEADERS });
      }
      return NextResponse.json({ ok: true, call }, { headers: CORS_HEADERS });
    }

    const incoming = await getIncomingCallForMember(member.id);
    return NextResponse.json({ ok: true, incoming }, { headers: CORS_HEADERS });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Call sync error";
    return NextResponse.json({ ok: false, error: message }, { status: 500, headers: CORS_HEADERS });
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => null);
    const action = typeof body?.action === "string" ? body.action : "";
    const callId = typeof body?.callId === "string" ? body.callId.trim() : "";
    const memberId = body?.memberId || body?.m;
    const phone = body?.phone;

    if ((!memberId && !phone) || !callId) {
      return NextResponse.json(
        { ok: false, error: "memberId and callId are required." },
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

    if (action === "invite") {
      const [call, iceServers] = await Promise.all([
        createCallInvite({
          callId,
          orgId: member.org_id,
          memberId: member.id,
          memberName: member.full_name || "Member",
          conversationId: typeof body.conversationId === "string" ? body.conversationId : null,
          callType: body.callType === "video" ? "video" : "audio",
          callerRole: "member",
          callerId: member.id,
          callerName: member.full_name || "Member",
        }),
        getIceServers(),
      ]);
      return NextResponse.json({ ok: true, call, iceServers }, { headers: CORS_HEADERS });
    }

    const existing = await getCallRecord(callId);
    if (!existing || existing.memberId !== member.id) {
      return NextResponse.json({ ok: true, call: null }, { headers: CORS_HEADERS });
    }

    if (
      action === "accept" ||
      action === "reject" ||
      action === "cancel" ||
      action === "end" ||
      action === "offer" ||
      action === "answer" ||
      action === "ice"
    ) {
      const call = await updateCallSignal(callId, action, {
        actorRole: "member",
        actorId: member.id,
        reason: typeof body.reason === "string" ? body.reason : undefined,
        sdp: body.sdp && typeof body.sdp === "object" ? body.sdp : undefined,
        candidate: body.candidate && typeof body.candidate === "object" ? body.candidate : undefined,
      });
      const iceServers = action === "accept" ? await getIceServers() : undefined;
      return NextResponse.json(
        { ok: true, call, ...(iceServers ? { iceServers } : {}) },
        { headers: CORS_HEADERS }
      );
    }

    return NextResponse.json({ ok: false, error: "Unknown call action." }, { status: 400, headers: CORS_HEADERS });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Call signaling error";
    return NextResponse.json({ ok: false, error: message }, { status: 500, headers: CORS_HEADERS });
  }
}
