// app/api/chat/call/route.ts
// Staff-side call signaling & ICE config API for the Psync dashboard.

import { NextRequest } from "next/server";
import { adminClient, getStaffContext } from "@/lib/server/auth";
import {
  createCallInvite,
  getCallRecord,
  getIceServers,
  getIncomingCallForOrg,
  updateCallSignal,
} from "@/lib/server/callSignaling";
import { fail, ok, readJson } from "@/lib/server/http";

export async function GET(req: NextRequest) {
  const auth = await getStaffContext(req.headers.get("authorization"));
  if (!auth.ok) return fail(auth.status, auth.error);

  const { orgId } = auth.ctx;
  const { searchParams } = new URL(req.url);
  const mode = searchParams.get("mode") || "";
  const callId = searchParams.get("callId")?.trim() || "";

  if (mode === "ice") {
    const iceServers = await getIceServers();
    return ok({ ok: true, iceServers });
  }

  if (callId) {
    const call = await getCallRecord(callId);
    if (!call || call.orgId !== orgId) {
      return ok({ ok: true, call: null });
    }
    return ok({ ok: true, call });
  }

  const incoming = await getIncomingCallForOrg(orgId);
  return ok({ ok: true, incoming });
}

export async function POST(req: NextRequest) {
  const auth = await getStaffContext(req.headers.get("authorization"));
  if (!auth.ok) return fail(auth.status, auth.error);

  const body = await readJson(req, 64 * 1024);
  if (!body) return fail(400, "Invalid JSON payload.");

  const { orgId, userId } = auth.ctx;
  const action = typeof body.action === "string" ? body.action : "";
  const callId = typeof body.callId === "string" ? body.callId.trim() : "";

  if (!callId) return fail(400, "callId is required.");

  if (action === "invite") {
    const memberId = typeof body.memberId === "string" ? body.memberId.trim() : "";
    if (!memberId) return fail(400, "memberId is required.");

    const db = adminClient();
    const { data: member } = await db
      .from("members")
      .select("id, full_name")
      .eq("id", memberId)
      .eq("org_id", orgId)
      .maybeSingle();
    if (!member) return fail(404, "Member not found.");

    const [call, iceServers] = await Promise.all([
      createCallInvite({
        callId,
        orgId,
        memberId: member.id,
        memberName: member.full_name || (typeof body.memberName === "string" ? body.memberName : "Member"),
        conversationId: typeof body.conversationId === "string" ? body.conversationId : null,
        callType: body.callType === "video" ? "video" : "audio",
        callerRole: "staff",
        callerId: userId,
        callerName: typeof body.callerName === "string" && body.callerName.trim() ? body.callerName.trim() : "Gym Staff",
      }),
      getIceServers(),
    ]);
    return ok({ ok: true, call, iceServers });
  }

  const existing = await getCallRecord(callId);
  if (!existing || existing.orgId !== orgId) {
    return ok({ ok: true, call: null });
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
      actorRole: "staff",
      actorId: userId,
      reason: typeof body.reason === "string" ? body.reason : undefined,
      sdp: body.sdp && typeof body.sdp === "object" ? (body.sdp as { type: "offer" | "answer"; sdp: string }) : undefined,
      candidate:
        body.candidate && typeof body.candidate === "object"
          ? (body.candidate as { candidate: string; sdpMid?: string | null; sdpMLineIndex?: number | null })
          : undefined,
    });
    const iceServers = action === "accept" ? await getIceServers() : undefined;
    return ok({ ok: true, call, ...(iceServers ? { iceServers } : {}) });
  }

  return fail(400, "Unknown call action.");
}
