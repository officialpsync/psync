// lib/server/callSignaling.ts
// Shared WebRTC signaling relay backed by Upstash Redis (with in-memory fallback
// for local single-process dev). Ensures call invites, SDP offers/answers, and ICE
// candidates are never lost even when a mobile client wakes from background.

import { redis } from "@/lib/server/rateLimit";

export type CallType = "audio" | "video";
export type CallStatus = "ringing" | "accepted" | "connecting" | "rejected" | "cancelled" | "ended";

export interface IceCandidatePayload {
  candidate: string;
  sdpMid?: string | null;
  sdpMLineIndex?: number | null;
}

export interface SdpPayload {
  type: "offer" | "answer";
  sdp: string;
}

export interface CallSignalRecord {
  callId: string;
  orgId: string;
  memberId: string;
  memberName: string;
  conversationId: string | null;
  callType: CallType;
  callerRole: "staff" | "member";
  callerId: string;
  callerName: string;
  status: CallStatus;
  reason?: string | null;
  acceptorId?: string | null;
  offer: SdpPayload | null;
  answer: SdpPayload | null;
  callerIce: IceCandidatePayload[];
  calleeIce: IceCandidatePayload[];
  createdAt: string;
  updatedAt: string;
}

const CALL_TTL_SEC = 180;
const RING_TTL_SEC = 55;

// Fallback store when Redis env vars are absent in local dev
const memCalls = new Map<string, CallSignalRecord>();
const memOrgIncoming = new Map<string, string>();
const memMemberIncoming = new Map<string, string>();

async function kvGet<T>(key: string): Promise<T | null> {
  if (redis) {
    try {
      const val = await redis.get<T>(key);
      return val ?? null;
    } catch {
      return null;
    }
  }
  return null;
}

async function kvSet(key: string, value: unknown, ttlSec: number): Promise<void> {
  if (redis) {
    try {
      await redis.set(key, value, { ex: ttlSec });
      return;
    } catch {
      // fall through
    }
  }
}

async function kvDel(key: string): Promise<void> {
  if (redis) {
    try {
      await redis.del(key);
    } catch {}
  }
}

function callKey(callId: string) {
  return `psync:call:v1:${callId}`;
}

function orgRingKey(orgId: string) {
  return `psync:call:org-ring:v1:${orgId}`;
}

function memberRingKey(memberId: string) {
  return `psync:call:member-ring:v1:${memberId}`;
}

export async function getCallRecord(callId: string): Promise<CallSignalRecord | null> {
  if (!callId) return null;
  if (redis) {
    return kvGet<CallSignalRecord>(callKey(callId));
  }
  return memCalls.get(callId) ?? null;
}

async function saveCallRecord(record: CallSignalRecord): Promise<void> {
  record.updatedAt = new Date().toISOString();
  if (redis) {
    await kvSet(callKey(record.callId), record, CALL_TTL_SEC);
  } else {
    memCalls.set(record.callId, record);
  }
}

export async function createCallInvite(input: {
  callId: string;
  orgId: string;
  memberId: string;
  memberName: string;
  conversationId?: string | null;
  callType: CallType;
  callerRole: "staff" | "member";
  callerId: string;
  callerName: string;
}): Promise<CallSignalRecord> {
  const now = new Date().toISOString();
  const record: CallSignalRecord = {
    callId: input.callId,
    orgId: input.orgId,
    memberId: input.memberId,
    memberName: input.memberName || "Member",
    conversationId: input.conversationId || null,
    callType: input.callType === "video" ? "video" : "audio",
    callerRole: input.callerRole,
    callerId: input.callerId,
    callerName: input.callerName || (input.callerRole === "staff" ? "Gym Staff" : "Member"),
    status: "ringing",
    offer: null,
    answer: null,
    callerIce: [],
    calleeIce: [],
    createdAt: now,
    updatedAt: now,
  };

  await saveCallRecord(record);

  if (input.callerRole === "member") {
    if (redis) await kvSet(orgRingKey(input.orgId), input.callId, RING_TTL_SEC);
    else memOrgIncoming.set(input.orgId, input.callId);
  } else {
    if (redis) await kvSet(memberRingKey(input.memberId), input.callId, RING_TTL_SEC);
    else memMemberIncoming.set(input.memberId, input.callId);
  }

  return record;
}

export async function getIncomingCallForOrg(orgId: string): Promise<CallSignalRecord | null> {
  if (!orgId) return null;
  const callId = redis ? await kvGet<string>(orgRingKey(orgId)) : memOrgIncoming.get(orgId) ?? null;
  if (!callId) return null;
  const rec = await getCallRecord(callId);
  if (!rec || rec.status !== "ringing") return null;
  // Stale ring protection (> 50s)
  if (Date.now() - new Date(rec.createdAt).getTime() > 50_000) return null;
  return rec;
}

export async function getIncomingCallForMember(memberId: string): Promise<CallSignalRecord | null> {
  if (!memberId) return null;
  const callId = redis ? await kvGet<string>(memberRingKey(memberId)) : memMemberIncoming.get(memberId) ?? null;
  if (!callId) return null;
  const rec = await getCallRecord(callId);
  if (!rec || rec.status !== "ringing") return null;
  if (Date.now() - new Date(rec.createdAt).getTime() > 50_000) return null;
  return rec;
}

async function clearRingPointer(rec: CallSignalRecord) {
  if (rec.callerRole === "member") {
    if (redis) await kvDel(orgRingKey(rec.orgId));
    else if (memOrgIncoming.get(rec.orgId) === rec.callId) memOrgIncoming.delete(rec.orgId);
  } else {
    if (redis) await kvDel(memberRingKey(rec.memberId));
    else if (memMemberIncoming.get(rec.memberId) === rec.callId) memMemberIncoming.delete(rec.memberId);
  }
}

export async function updateCallSignal(
  callId: string,
  action: "accept" | "reject" | "cancel" | "end" | "offer" | "answer" | "ice",
  payload: {
    actorRole: "staff" | "member";
    actorId?: string;
    reason?: string;
    sdp?: SdpPayload;
    candidate?: IceCandidatePayload;
  }
): Promise<CallSignalRecord | null> {
  const rec = await getCallRecord(callId);
  if (!rec) return null;

  if (action === "accept") {
    if (rec.status === "ringing") {
      rec.status = "accepted";
      rec.acceptorId = payload.actorId || null;
      await clearRingPointer(rec);
    }
  } else if (action === "reject" || action === "cancel" || action === "end") {
    rec.status = action === "reject" ? "rejected" : action === "cancel" ? "cancelled" : "ended";
    if (payload.reason) rec.reason = payload.reason;
    await clearRingPointer(rec);
  } else if (action === "offer" && payload.sdp?.sdp) {
    rec.offer = { type: "offer", sdp: payload.sdp.sdp };
    if (rec.status === "ringing" || rec.status === "accepted") {
      rec.status = "connecting";
    }
  } else if (action === "answer" && payload.sdp?.sdp) {
    rec.answer = { type: "answer", sdp: payload.sdp.sdp };
    rec.status = "connecting";
  } else if (action === "ice" && payload.candidate?.candidate) {
    const clean: IceCandidatePayload = {
      candidate: payload.candidate.candidate,
      sdpMid: payload.candidate.sdpMid ?? null,
      sdpMLineIndex: payload.candidate.sdpMLineIndex ?? null,
    };
    const isCaller = payload.actorRole === rec.callerRole;
    const targetList = isCaller ? rec.callerIce : rec.calleeIce;
    if (!targetList.some((c) => c.candidate === clean.candidate) && targetList.length < 40) {
      targetList.push(clean);
    }
  }

  await saveCallRecord(rec);
  return rec;
}

export interface IceServerEntry {
  urls: string | string[];
  username?: string;
  credential?: string;
}

export async function getIceServers(): Promise<IceServerEntry[]> {
  const servers: IceServerEntry[] = [
    { urls: "stun:stun.l.google.com:19302" },
    { urls: "stun:stun1.l.google.com:19302" },
    { urls: "stun:stun2.l.google.com:19302" },
    { urls: "stun:stun.cloudflare.com:3478" },
  ];

  // Optional Cloudflare Calls TURN dynamic credentials
  const cfKeyId = process.env.CLOUDFLARE_TURN_KEY_ID;
  const cfApiToken = process.env.CLOUDFLARE_TURN_API_TOKEN;
  if (cfKeyId && cfApiToken) {
    try {
      const res = await fetch(
        `https://rtc.live.cloudflare.com/v1/turn/keys/${cfKeyId}/credentials/generate-ice-servers`,
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${cfApiToken}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ ttl: 3600 }),
        }
      );
      if (res.ok) {
        const data = (await res.json()) as { iceServers?: IceServerEntry[] };
        if (Array.isArray(data?.iceServers) && data.iceServers.length > 0) {
          return [...data.iceServers, ...servers];
        }
      }
    } catch {
      // Fall back to static/env servers
    }
  }

  // Optional env-configured TURN server(s)
  const turnUrls = process.env.TURN_URLS || process.env.NEXT_PUBLIC_TURN_URLS;
  const turnUsername = process.env.TURN_USERNAME || process.env.NEXT_PUBLIC_TURN_USERNAME;
  const turnCredential = process.env.TURN_CREDENTIAL || process.env.NEXT_PUBLIC_TURN_CREDENTIAL;
  if (turnUrls) {
    const urls = turnUrls
      .split(",")
      .map((u) => u.trim())
      .filter(Boolean);
    if (urls.length > 0) {
      servers.unshift({
        urls,
        ...(turnUsername ? { username: turnUsername } : {}),
        ...(turnCredential ? { credential: turnCredential } : {}),
      });
    }
  }

  return servers;
}
