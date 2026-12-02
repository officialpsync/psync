"use client";

// app/dashboard/components/CallManager.tsx
// Global WebRTC Voice & Video Call provider + floating/fullscreen call UI for staff.
// Mounted in RouteGuard so staff receive incoming call alerts on any dashboard page
// and can initiate voice/video calls from /dashboard/chat.

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import {
  Phone,
  PhoneOff,
  Video,
  VideoOff,
  Mic,
  MicOff,
  Minimize2,
  Maximize2,
  Volume2,
} from "lucide-react";
import { createClient } from "@/lib/supabase";
import { useRole } from "./useRole";
import { useToast } from "./ui";

const supabase = createClient();

const ICE_SERVERS: RTCConfiguration = {
  iceServers: [
    { urls: "stun:stun.l.google.com:19302" },
    { urls: "stun:stun1.l.google.com:19302" },
    { urls: "stun:stun2.l.google.com:19302" },
    { urls: "stun:stun.cloudflare.com:3478" },
  ],
};

export type CallType = "audio" | "video";
export type CallPhase = "idle" | "ringing_outgoing" | "ringing_incoming" | "connecting" | "connected";

export interface CallSessionInfo {
  callId: string;
  orgId: string;
  memberId: string;
  memberName: string;
  conversationId?: string | null;
  callType: CallType;
  direction: "outgoing" | "incoming";
  callerId: string;
  callerName: string;
}

interface StartCallInput {
  memberId: string;
  memberName: string;
  conversationId?: string | null;
  callType: CallType;
  staffName?: string;
}

interface CallContextValue {
  phase: CallPhase;
  activeCall: CallSessionInfo | null;
  startCall: (input: StartCallInput) => Promise<void>;
  endCall: () => void;
}

const CallContext = createContext<CallContextValue>({
  phase: "idle",
  activeCall: null,
  startCall: async () => {},
  endCall: () => {},
});

export function useCall() {
  return useContext(CallContext);
}

function fmtDuration(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

let sharedAudioCtx: AudioContext | null = null;
function ensureAudioContext(): AudioContext | null {
  if (typeof window === "undefined") return null;
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) return null;
  if (!sharedAudioCtx || sharedAudioCtx.state === "closed") {
    sharedAudioCtx = new AudioCtx();
  }
  if (sharedAudioCtx.state === "suspended") {
    sharedAudioCtx.resume().catch(() => {});
  }
  return sharedAudioCtx;
}

function createRingtonePlayer() {
  let timer: ReturnType<typeof setInterval> | null = null;

  const playBeep = () => {
    try {
      const ctx = ensureAudioContext();
      if (!ctx) return;
      const now = ctx.currentTime;
      for (const offset of [0, 0.22]) {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = "sine";
        osc.frequency.setValueAtTime(offset === 0 ? 480 : 587.33, now + offset);
        gain.gain.setValueAtTime(0.0001, now + offset);
        gain.gain.exponentialRampToValueAtTime(0.09, now + offset + 0.03);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + offset + 0.18);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now + offset);
        osc.stop(now + offset + 0.19);
      }
    } catch {
      // Autoplay policy or unsupported WebAudio — ignore gracefully
    }
  };

  return {
    start() {
      playBeep();
      if (timer) clearInterval(timer);
      timer = setInterval(playBeep, 2200);
    },
    stop() {
      if (timer) {
        clearInterval(timer);
        timer = null;
      }
    },
  };
}

async function acquireStaffMedia(
  callType: CallType
): Promise<{ stream: MediaStream; videoFallback: boolean }> {
  if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
    throw new Error("Microphone/Camera access requires HTTPS or localhost.");
  }

  if (callType === "video") {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: true,
        video: { facingMode: "user", width: { ideal: 1280 }, height: { ideal: 720 } },
      });
      return { stream, videoFallback: false };
    } catch {
      // Camera missing, busy, or denied — fall back to audio-only so video call still connects!
      const audioOnly = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
      return { stream: audioOnly, videoFallback: true };
    }
  }

  const audioStream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
  return { stream: audioStream, videoFallback: false };
}

async function sendCallSummaryLog(
  memberId: string,
  callType: CallType,
  text: string,
  senderName?: string
) {
  try {
    await fetch("/api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "send",
        memberId,
        body: text,
        attachmentType: callType === "video" ? "call_video" : "call_audio",
        senderName: senderName || undefined,
      }),
    });
  } catch {
    // Non-fatal
  }
}

export function CallProvider({ children }: { children: React.ReactNode }) {
  const role = useRole();
  const { show } = useToast();
  const orgId = role.org_id;
  const userId = role.user_id;

  const [phase, setPhase] = useState<CallPhase>("idle");
  const [activeCall, setActiveCall] = useState<CallSessionInfo | null>(null);
  const [localStream, setLocalStream] = useState<MediaStream | null>(null);
  const [remoteStream, setRemoteStream] = useState<MediaStream | null>(null);
  const [remoteTrackSeq, setRemoteTrackSeq] = useState(0);
  const [muted, setMuted] = useState(false);
  const [cameraOff, setCameraOff] = useState(false);
  const [mediaNotice, setMediaNotice] = useState<string | null>(null);
  const [minimized, setMinimized] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);

  const phaseRef = useRef<CallPhase>("idle");
  const callRef = useRef<CallSessionInfo | null>(null);
  const pcRef = useRef<RTCPeerConnection | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const localMediaPromiseRef = useRef<Promise<MediaStream | null> | null>(null);
  const roomChannelRef = useRef<ReturnType<typeof supabase.channel> | null>(null);
  const orgChannelRef = useRef<ReturnType<typeof supabase.channel> | null>(null);
  const wakeChannelRef = useRef<ReturnType<typeof supabase.channel> | null>(null);
  const inviteIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const acceptRetryRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const ringTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const durationIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const titleFlashRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const originalTitleRef = useRef<string | null>(null);
  const desktopNotifRef = useRef<Notification | null>(null);
  const pendingIceRef = useRef<RTCIceCandidateInit[]>([]);
  const offerSentRef = useRef(false);
  const offerReceivedRef = useRef(false);
  const connectedAtRef = useRef<number | null>(null);
  const ringtoneRef = useRef<ReturnType<typeof createRingtonePlayer> | null>(null);

  const localVideoRef = useRef<HTMLVideoElement | null>(null);
  const remoteVideoRef = useRef<HTMLVideoElement | null>(null);
  const remoteAudioRef = useRef<HTMLAudioElement | null>(null);

  useEffect(() => {
    phaseRef.current = phase;
  }, [phase]);

  useEffect(() => {
    callRef.current = activeCall;
  }, [activeCall]);

  // Unlock browser AudioContext on first user interaction so incoming ringtones play cleanly
  useEffect(() => {
    if (typeof window === "undefined") return;
    const unlock = () => {
      ensureAudioContext();
    };
    window.addEventListener("pointerdown", unlock, { once: true, passive: true });
    window.addEventListener("keydown", unlock, { once: true, passive: true });
    return () => {
      window.removeEventListener("pointerdown", unlock);
      window.removeEventListener("keydown", unlock);
    };
  }, []);

  useEffect(() => {
    if (localVideoRef.current && localStream) {
      localVideoRef.current.srcObject = localStream;
    }
  }, [localStream, minimized, phase, cameraOff]);

  useEffect(() => {
    if (remoteVideoRef.current && remoteStream) {
      remoteVideoRef.current.srcObject = remoteStream;
    }
    if (remoteAudioRef.current && remoteStream) {
      remoteAudioRef.current.srcObject = remoteStream;
      remoteAudioRef.current.play().catch(() => {});
    }
  }, [remoteStream, remoteTrackSeq, minimized, phase]);

  const stopRingAlerts = useCallback(() => {
    ringtoneRef.current?.stop();
    ringtoneRef.current = null;
    if (titleFlashRef.current) {
      clearInterval(titleFlashRef.current);
      titleFlashRef.current = null;
    }
    if (typeof document !== "undefined" && originalTitleRef.current !== null) {
      document.title = originalTitleRef.current;
      originalTitleRef.current = null;
    }
    if (desktopNotifRef.current) {
      try {
        desktopNotifRef.current.close();
      } catch {}
      desktopNotifRef.current = null;
    }
  }, []);

  const cleanupCallResources = useCallback(() => {
    stopRingAlerts();
    if (inviteIntervalRef.current) {
      clearInterval(inviteIntervalRef.current);
      inviteIntervalRef.current = null;
    }
    if (acceptRetryRef.current) {
      clearInterval(acceptRetryRef.current);
      acceptRetryRef.current = null;
    }
    if (ringTimeoutRef.current) {
      clearTimeout(ringTimeoutRef.current);
      ringTimeoutRef.current = null;
    }
    if (durationIntervalRef.current) {
      clearInterval(durationIntervalRef.current);
      durationIntervalRef.current = null;
    }
    if (pcRef.current) {
      try {
        pcRef.current.onicecandidate = null;
        pcRef.current.ontrack = null;
        pcRef.current.onconnectionstatechange = null;
        pcRef.current.oniceconnectionstatechange = null;
        pcRef.current.close();
      } catch {}
      pcRef.current = null;
    }
    if (localStreamRef.current) {
      for (const t of localStreamRef.current.getTracks()) {
        try {
          t.stop();
        } catch {}
      }
      localStreamRef.current = null;
    }
    if (roomChannelRef.current) {
      try {
        supabase.removeChannel(roomChannelRef.current);
      } catch {}
      roomChannelRef.current = null;
    }
    if (wakeChannelRef.current) {
      try {
        supabase.removeChannel(wakeChannelRef.current);
      } catch {}
      wakeChannelRef.current = null;
    }
    localMediaPromiseRef.current = null;
    pendingIceRef.current = [];
    offerSentRef.current = false;
    offerReceivedRef.current = false;
    connectedAtRef.current = null;
    setLocalStream(null);
    setRemoteStream(null);
    setRemoteTrackSeq(0);
    setMuted(false);
    setCameraOff(false);
    setMediaNotice(null);
    setMinimized(false);
    setElapsedSec(0);
    setActiveCall(null);
    setPhase("idle");
  }, [stopRingAlerts]);

  const startDurationTimer = useCallback(() => {
    if (connectedAtRef.current) return;
    connectedAtRef.current = Date.now();
    setElapsedSec(0);
    if (durationIntervalRef.current) clearInterval(durationIntervalRef.current);
    durationIntervalRef.current = setInterval(() => {
      if (connectedAtRef.current) {
        setElapsedSec(Math.floor((Date.now() - connectedAtRef.current) / 1000));
      }
    }, 1000);
  }, []);

  const createPeerConnection = useCallback(
    (call: CallSessionInfo, stream: MediaStream, roomCh: ReturnType<typeof supabase.channel>) => {
      const pc = new RTCPeerConnection(ICE_SERVERS);
      for (const track of stream.getTracks()) {
        pc.addTrack(track, stream);
      }

      // Ensure video m-line exists even if staff has no webcam (audio-only fallback)
      if (call.callType === "video" && stream.getVideoTracks().length === 0) {
        try {
          pc.addTransceiver("video", { direction: "recvonly" });
        } catch {}
      }

      const incomingStream = new MediaStream();
      setRemoteStream(incomingStream);

      pc.ontrack = (event) => {
        if (event.streams?.[0]) {
          setRemoteStream(event.streams[0]);
        } else if (event.track) {
          incomingStream.addTrack(event.track);
          setRemoteStream(new MediaStream(incomingStream.getTracks()));
        }
        setRemoteTrackSeq((n) => n + 1);
      };

      pc.onicecandidate = (event) => {
        if (event.candidate) {
          roomCh.send({
            type: "broadcast",
            event: "webrtc-ice",
            payload: {
              callId: call.callId,
              senderId: userId,
              candidate: event.candidate.toJSON ? event.candidate.toJSON() : event.candidate,
            },
          });
        }
      };

      const markConnectedIfReady = (state: string) => {
        if (state === "connected" || state === "completed") {
          setPhase("connected");
          startDurationTimer();
        } else if (state === "failed") {
          show("Call connection failed. Please try again.");
          cleanupCallResources();
        }
      };

      pc.onconnectionstatechange = () => markConnectedIfReady(pc.connectionState);
      pc.oniceconnectionstatechange = () => markConnectedIfReady(pc.iceConnectionState);

      pcRef.current = pc;
      return pc;
    },
    [userId, startDurationTimer, show, cleanupCallResources]
  );

  const flushPendingIce = useCallback(async (pc: RTCPeerConnection) => {
    const queued = [...pendingIceRef.current];
    pendingIceRef.current = [];
    for (const c of queued) {
      try {
        await pc.addIceCandidate(new RTCIceCandidate(c));
      } catch {
        // Ignore stale candidate
      }
    }
  }, []);

  const resolveActiveMedia = useCallback(async (): Promise<MediaStream | null> => {
    if (localStreamRef.current) return localStreamRef.current;
    if (localMediaPromiseRef.current) return localMediaPromiseRef.current;
    return null;
  }, []);

  const joinCallRoom = useCallback(
    (call: CallSessionInfo, isCaller: boolean) => {
      if (roomChannelRef.current) {
        try {
          supabase.removeChannel(roomChannelRef.current);
        } catch {}
      }

      const roomCh = supabase.channel(`chat-call-room-${call.callId}`, {
        config: { broadcast: { self: false, ack: true } },
      });
      roomChannelRef.current = roomCh;

      roomCh.on("broadcast", { event: "call-accepted" }, async ({ payload }) => {
        const p = payload as { callId?: string };
        if (p?.callId !== call.callId || !isCaller) return;
        if (offerSentRef.current) return;
        offerSentRef.current = true;

        stopRingAlerts();
        if (inviteIntervalRef.current) {
          clearInterval(inviteIntervalRef.current);
          inviteIntervalRef.current = null;
        }
        if (ringTimeoutRef.current) {
          clearTimeout(ringTimeoutRef.current);
          ringTimeoutRef.current = null;
        }
        setPhase("connecting");

        try {
          const activeStream = await resolveActiveMedia();
          if (!activeStream || phaseRef.current === "idle") return;
          const pc = pcRef.current || createPeerConnection(call, activeStream, roomCh);
          const offer = await pc.createOffer({
            offerToReceiveAudio: true,
            offerToReceiveVideo: call.callType === "video",
          });
          await pc.setLocalDescription(offer);
          roomCh.send({
            type: "broadcast",
            event: "webrtc-offer",
            payload: { callId: call.callId, senderId: userId, sdp: offer },
          });
        } catch {
          show("Could not establish WebRTC connection.");
          cleanupCallResources();
        }
      });

      roomCh.on("broadcast", { event: "webrtc-offer" }, async ({ payload }) => {
        const p = payload as { callId?: string; senderId?: string; sdp?: RTCSessionDescriptionInit };
        if (p?.callId !== call.callId || p?.senderId === userId || !p?.sdp) return;
        if (offerReceivedRef.current) return;
        offerReceivedRef.current = true;
        if (acceptRetryRef.current) {
          clearInterval(acceptRetryRef.current);
          acceptRetryRef.current = null;
        }

        try {
          const activeStream = await resolveActiveMedia();
          if (!activeStream || phaseRef.current === "idle") return;
          const pc = pcRef.current || createPeerConnection(call, activeStream, roomCh);
          await pc.setRemoteDescription(new RTCSessionDescription(p.sdp));
          await flushPendingIce(pc);
          const answer = await pc.createAnswer();
          await pc.setLocalDescription(answer);
          roomCh.send({
            type: "broadcast",
            event: "webrtc-answer",
            payload: { callId: call.callId, senderId: userId, sdp: answer },
          });
        } catch {
          show("Failed to answer call.");
          cleanupCallResources();
        }
      });

      roomCh.on("broadcast", { event: "webrtc-answer" }, async ({ payload }) => {
        const p = payload as { callId?: string; senderId?: string; sdp?: RTCSessionDescriptionInit };
        if (p?.callId !== call.callId || p?.senderId === userId || !p?.sdp) return;
        try {
          if (!pcRef.current) return;
          await pcRef.current.setRemoteDescription(new RTCSessionDescription(p.sdp));
          await flushPendingIce(pcRef.current);
        } catch {
          // ignore
        }
      });

      roomCh.on("broadcast", { event: "webrtc-ice" }, async ({ payload }) => {
        const p = payload as { callId?: string; senderId?: string; candidate?: RTCIceCandidateInit };
        if (p?.callId !== call.callId || p?.senderId === userId || !p?.candidate) return;
        const pc = pcRef.current;
        if (pc && pc.remoteDescription) {
          try {
            await pc.addIceCandidate(new RTCIceCandidate(p.candidate));
          } catch {}
        } else {
          pendingIceRef.current.push(p.candidate);
        }
      });

      roomCh.on("broadcast", { event: "call-rejected" }, ({ payload }) => {
        const p = payload as { callId?: string; reason?: string };
        if (p?.callId !== call.callId) return;
        const msg = p?.reason === "busy" ? `${call.memberName} is on another call` : `${call.memberName} declined the call`;
        show(msg);
        if (isCaller) {
          const icon = call.callType === "video" ? "📹" : "📞";
          sendCallSummaryLog(
            call.memberId,
            call.callType,
            `${icon} ${call.callType === "video" ? "Video" : "Voice"} call declined`,
            call.callerName
          );
        }
        cleanupCallResources();
      });

      roomCh.on("broadcast", { event: "call-ended" }, ({ payload }) => {
        const p = payload as { callId?: string; senderId?: string };
        if (p?.callId !== call.callId || p?.senderId === userId) return;
        const dur = connectedAtRef.current ? Math.floor((Date.now() - connectedAtRef.current) / 1000) : 0;
        if (isCaller && dur > 0) {
          const icon = call.callType === "video" ? "📹" : "📞";
          sendCallSummaryLog(
            call.memberId,
            call.callType,
            `${icon} ${call.callType === "video" ? "Video" : "Voice"} call • ${fmtDuration(dur)}`,
            call.callerName
          );
        }
        show("Call ended");
        cleanupCallResources();
      });

      return roomCh;
    },
    [userId, stopRingAlerts, resolveActiveMedia, createPeerConnection, flushPendingIce, show, cleanupCallResources]
  );

  /* ---------- Subscribe to org-wide incoming calls from members ---------- */
  useEffect(() => {
    if (!role.authenticated || !orgId || !userId) return;

    const orgCh = supabase.channel(`chat-call-org-${orgId}`, {
      config: { broadcast: { self: false, ack: true } },
    });
    orgChannelRef.current = orgCh;

    orgCh.on("broadcast", { event: "call-invite" }, ({ payload }) => {
      const p = payload as Partial<CallSessionInfo> & { callerRole?: string };
      if (!p?.callId || !p?.memberId || p.callerRole !== "member") return;

      // Deduplicate repeated invites for the same call
      if (callRef.current?.callId === p.callId) return;

      // If staff is already on another call, signal busy
      if (phaseRef.current !== "idle") {
        const busyCh = supabase.channel(`chat-call-room-${p.callId}`);
        busyCh.subscribe((status) => {
          if (status === "SUBSCRIBED") {
            busyCh.send({
              type: "broadcast",
              event: "call-rejected",
              payload: { callId: p.callId, reason: "busy" },
            });
            setTimeout(() => supabase.removeChannel(busyCh), 800);
          }
        });
        return;
      }

      const incoming: CallSessionInfo = {
        callId: p.callId,
        orgId,
        memberId: p.memberId,
        memberName: p.callerName || p.memberName || "Member",
        conversationId: p.conversationId || null,
        callType: p.callType === "video" ? "video" : "audio",
        direction: "incoming",
        callerId: p.callerId || p.memberId,
        callerName: p.callerName || "Member",
      };

      setActiveCall(incoming);
      setPhase("ringing_incoming");
      setMinimized(false);

      const rt = createRingtonePlayer();
      ringtoneRef.current = rt;
      rt.start();

      // Flash browser tab title & send desktop Notification for background tabs
      if (typeof document !== "undefined") {
        if (originalTitleRef.current === null) originalTitleRef.current = document.title;
        const callLabel = incoming.callType === "video" ? "📹 Video Call" : "📞 Voice Call";
        let tick = false;
        if (titleFlashRef.current) clearInterval(titleFlashRef.current);
        titleFlashRef.current = setInterval(() => {
          tick = !tick;
          document.title = tick
            ? `${callLabel} — ${incoming.memberName}`
            : originalTitleRef.current || "Psync Dashboard";
        }, 1000);
      }

      if (typeof window !== "undefined" && "Notification" in window && Notification.permission === "granted") {
        try {
          const n = new Notification(
            `Incoming ${incoming.callType === "video" ? "Video" : "Voice"} Call`,
            {
              body: `${incoming.memberName} is calling you on Psync`,
              tag: `psync-call-${incoming.callId}`,
              requireInteraction: true,
            }
          );
          n.onclick = () => {
            window.focus();
            n.close();
          };
          desktopNotifRef.current = n;
        } catch {}
      }

      if (ringTimeoutRef.current) clearTimeout(ringTimeoutRef.current);
      ringTimeoutRef.current = setTimeout(() => {
        if (phaseRef.current === "ringing_incoming" && callRef.current?.callId === incoming.callId) {
          cleanupCallResources();
        }
      }, 45000);
    });

    orgCh.on("broadcast", { event: "call-cancel" }, ({ payload }) => {
      const p = payload as { callId?: string };
      if (p?.callId && callRef.current?.callId === p.callId && phaseRef.current === "ringing_incoming") {
        cleanupCallResources();
      }
    });

    orgCh.on("broadcast", { event: "call-claimed" }, ({ payload }) => {
      const p = payload as { callId?: string; acceptorId?: string };
      if (
        p?.callId &&
        callRef.current?.callId === p.callId &&
        p.acceptorId !== userId &&
        phaseRef.current === "ringing_incoming"
      ) {
        show("Call answered by another staff member");
        cleanupCallResources();
      }
    });

    orgCh.subscribe();
    return () => {
      orgChannelRef.current = null;
      supabase.removeChannel(orgCh);
    };
  }, [role.authenticated, orgId, userId, cleanupCallResources, show]);

  /* ---------- Start outgoing call (staff -> member) ---------- */
  const startCall = useCallback(
    async ({ memberId, memberName, conversationId, callType, staffName }: StartCallInput) => {
      if (!orgId || !userId) {
        show("Sign in to place calls.");
        return;
      }
      if (phaseRef.current !== "idle") {
        show("You are already in a call.");
        return;
      }

      ensureAudioContext();
      if (typeof window !== "undefined" && "Notification" in window && Notification.permission === "default") {
        Notification.requestPermission().catch(() => {});
      }

      const callId =
        typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
          ? crypto.randomUUID()
          : `call-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

      const call: CallSessionInfo = {
        callId,
        orgId,
        memberId,
        memberName: memberName || "Member",
        conversationId: conversationId || null,
        callType,
        direction: "outgoing",
        callerId: userId,
        callerName: staffName || "Gym Staff",
      };

      // 1. Show calling UI & join room immediately so signaling never blocks on camera hardware
      setActiveCall(call);
      setPhase("ringing_outgoing");
      setMuted(false);
      setCameraOff(false);
      setMediaNotice(null);
      setMinimized(false);

      const roomCh = joinCallRoom(call, true);
      roomCh.subscribe();

      // 2. Acquire local mic/camera in parallel (with audio-only fallback if webcam unavailable)
      const mediaPromise = acquireStaffMedia(callType)
        .then(({ stream, videoFallback }) => {
          if (phaseRef.current === "idle" || callRef.current?.callId !== callId) {
            for (const t of stream.getTracks()) t.stop();
            return null;
          }
          localStreamRef.current = stream;
          setLocalStream(stream);
          if (videoFallback) {
            setCameraOff(true);
            setMediaNotice("Camera unavailable — connected with audio only");
          }
          return stream;
        })
        .catch((err) => {
          if (callRef.current?.callId === callId && phaseRef.current !== "idle") {
            show(err instanceof Error ? err.message : "Microphone permission is required for calls.");
            wakeChannelRef.current?.send({
              type: "broadcast",
              event: "call-cancel",
              payload: { callId, reason: "media_error" },
            });
            cleanupCallResources();
          }
          return null;
        });
      localMediaPromiseRef.current = mediaPromise;

      // 3. Send call-invite on member wake channel (plus thread channel if open)
      const memberWakeCh = supabase.channel(`chat-call-member-${memberId}`, {
        config: { broadcast: { self: false, ack: true } },
      });
      wakeChannelRef.current = memberWakeCh;

      const sendInvitePayload = () => {
        memberWakeCh.send({
          type: "broadcast",
          event: "call-invite",
          payload: {
            callId,
            orgId,
            memberId,
            memberName: call.memberName,
            conversationId: conversationId || null,
            callType,
            callerRole: "staff",
            callerId: userId,
            callerName: call.callerName,
            createdAt: new Date().toISOString(),
          },
        });
      };

      memberWakeCh.subscribe((status) => {
        if (status === "SUBSCRIBED") {
          sendInvitePayload();
          if (inviteIntervalRef.current) clearInterval(inviteIntervalRef.current);
          inviteIntervalRef.current = setInterval(() => {
            if (phaseRef.current === "ringing_outgoing" && callRef.current?.callId === callId) {
              sendInvitePayload();
            } else {
              if (inviteIntervalRef.current) {
                clearInterval(inviteIntervalRef.current);
                inviteIntervalRef.current = null;
              }
            }
          }, 2500);
        }
      });

      if (ringTimeoutRef.current) clearTimeout(ringTimeoutRef.current);
      ringTimeoutRef.current = setTimeout(() => {
        if (phaseRef.current === "ringing_outgoing" && callRef.current?.callId === callId) {
          memberWakeCh.send({
            type: "broadcast",
            event: "call-cancel",
            payload: { callId, reason: "timeout" },
          });
          const icon = callType === "video" ? "📹" : "📞";
          sendCallSummaryLog(
            memberId,
            callType,
            `${icon} Missed ${callType === "video" ? "video" : "voice"} call`,
            call.callerName
          );
          show(`${call.memberName} did not answer`);
          cleanupCallResources();
        }
      }, 45000);
    },
    [orgId, userId, show, joinCallRoom, cleanupCallResources]
  );

  /* ---------- Accept incoming call (member -> staff) ---------- */
  const acceptIncomingCall = useCallback(async () => {
    const call = callRef.current;
    if (!call || phaseRef.current !== "ringing_incoming") return;

    stopRingAlerts();
    if (ringTimeoutRef.current) {
      clearTimeout(ringTimeoutRef.current);
      ringTimeoutRef.current = null;
    }

    setPhase("connecting");
    setMuted(false);
    setCameraOff(false);
    setMediaNotice(null);

    // Claim call so other staff tabs stop ringing
    orgChannelRef.current?.send({
      type: "broadcast",
      event: "call-claimed",
      payload: { callId: call.callId, acceptorId: userId },
    });

    const mediaPromise = acquireStaffMedia(call.callType)
      .then(({ stream, videoFallback }) => {
        if (phaseRef.current === "idle" || callRef.current?.callId !== call.callId) {
          for (const t of stream.getTracks()) t.stop();
          return null;
        }
        localStreamRef.current = stream;
        setLocalStream(stream);
        if (videoFallback) {
          setCameraOff(true);
          setMediaNotice("Camera unavailable — receiving video with audio only");
        }
        return stream;
      })
      .catch((err) => {
        show(err instanceof Error ? err.message : "Microphone permission is required.");
        cleanupCallResources();
        return null;
      });
    localMediaPromiseRef.current = mediaPromise;

    const roomCh = joinCallRoom(call, false);
    const sendAccepted = () => {
      roomCh.send({
        type: "broadcast",
        event: "call-accepted",
        payload: {
          callId: call.callId,
          acceptorId: userId,
          acceptorRole: "staff",
        },
      });
    };

    roomCh.subscribe((status) => {
      if (status === "SUBSCRIBED") {
        // Ensure local media is ready before inviting the caller to send SDP offer
        mediaPromise.then((stream) => {
          if (!stream || phaseRef.current === "idle") return;
          sendAccepted();
          if (acceptRetryRef.current) clearInterval(acceptRetryRef.current);
          let attempts = 0;
          acceptRetryRef.current = setInterval(() => {
            attempts += 1;
            if (
              offerReceivedRef.current ||
              phaseRef.current !== "connecting" ||
              attempts >= 4
            ) {
              if (acceptRetryRef.current) {
                clearInterval(acceptRetryRef.current);
                acceptRetryRef.current = null;
              }
              return;
            }
            sendAccepted();
          }, 1800);
        });
      }
    });
  }, [stopRingAlerts, show, userId, joinCallRoom, cleanupCallResources]);

  /* ---------- Decline incoming call ---------- */
  const declineIncomingCall = useCallback(() => {
    const call = callRef.current;
    if (!call) {
      cleanupCallResources();
      return;
    }
    const rejectCh = supabase.channel(`chat-call-room-${call.callId}`);
    rejectCh.subscribe((status) => {
      if (status === "SUBSCRIBED") {
        rejectCh.send({
          type: "broadcast",
          event: "call-rejected",
          payload: { callId: call.callId, reason: "declined" },
        });
        setTimeout(() => supabase.removeChannel(rejectCh), 600);
      }
    });
    cleanupCallResources();
  }, [cleanupCallResources]);

  /* ---------- End active / outgoing call ---------- */
  const endCall = useCallback(() => {
    const call = callRef.current;
    const currentPhase = phaseRef.current;
    if (!call) {
      cleanupCallResources();
      return;
    }

    if (currentPhase === "ringing_outgoing") {
      wakeChannelRef.current?.send({
        type: "broadcast",
        event: "call-cancel",
        payload: { callId: call.callId, reason: "cancelled" },
      });
      const icon = call.callType === "video" ? "📹" : "📞";
      sendCallSummaryLog(
        call.memberId,
        call.callType,
        `${icon} Cancelled ${call.callType === "video" ? "video" : "voice"} call`,
        call.callerName
      );
    } else if (currentPhase === "connecting" || currentPhase === "connected") {
      const dur = connectedAtRef.current ? Math.floor((Date.now() - connectedAtRef.current) / 1000) : 0;
      roomChannelRef.current?.send({
        type: "broadcast",
        event: "call-ended",
        payload: { callId: call.callId, senderId: userId, durationSec: dur },
      });
      if (call.direction === "outgoing" && dur > 0) {
        const icon = call.callType === "video" ? "📹" : "📞";
        sendCallSummaryLog(
          call.memberId,
          call.callType,
          `${icon} ${call.callType === "video" ? "Video" : "Voice"} call • ${fmtDuration(dur)}`,
          call.callerName
        );
      }
    }

    cleanupCallResources();
  }, [cleanupCallResources, userId]);

  const toggleMute = useCallback(() => {
    const stream = localStreamRef.current;
    if (!stream) return;
    const next = !muted;
    for (const track of stream.getAudioTracks()) {
      track.enabled = !next;
    }
    setMuted(next);
  }, [muted]);

  const toggleCamera = useCallback(() => {
    const stream = localStreamRef.current;
    if (!stream || stream.getVideoTracks().length === 0) return;
    const next = !cameraOff;
    for (const track of stream.getVideoTracks()) {
      track.enabled = !next;
    }
    setCameraOff(next);
  }, [cameraOff]);

  useEffect(() => {
    return () => {
      cleanupCallResources();
    };
  }, [cleanupCallResources]);

  const isVideo = activeCall?.callType === "video";
  const hasLocalVideo = Boolean(localStream && localStream.getVideoTracks().length > 0 && !cameraOff);

  return (
    <CallContext.Provider value={{ phase, activeCall, startCall, endCall }}>
      {children}

      {/* Hidden audio element ensures voice audio always plays on web */}
      <audio ref={remoteAudioRef} autoPlay playsInline style={{ display: "none" }} />

      {/* Incoming Call Modal / Toast */}
      {phase === "ringing_incoming" && activeCall && (
        <div
          style={{
            position: "fixed",
            right: 20,
            bottom: 24,
            zIndex: 9999,
            width: "min(360px, calc(100vw - 32px))",
            background: "linear-gradient(145deg, #18181c, #111114)",
            color: "#ffffff",
            borderRadius: 20,
            padding: 20,
            boxShadow: "0 20px 50px rgba(0,0,0,0.45)",
            border: "1px solid rgba(255,255,255,0.14)",
          }}
          role="dialog"
          aria-label="Incoming call"
        >
          <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
            <div
              style={{
                width: 48,
                height: 48,
                borderRadius: 24,
                background: "rgba(250,17,79,0.22)",
                color: "#FA114F",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                fontWeight: 800,
                fontSize: 18,
                flexShrink: 0,
              }}
            >
              {activeCall.memberName.charAt(0).toUpperCase()}
            </div>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontSize: 12, color: "#30D158", fontWeight: 700, display: "flex", alignItems: "center", gap: 6 }}>
                {isVideo ? <Video size={13} /> : <Phone size={13} />}
                Incoming {isVideo ? "Video" : "Voice"} Call
              </div>
              <div
                style={{
                  fontSize: 16,
                  fontWeight: 700,
                  marginTop: 2,
                  whiteSpace: "nowrap",
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                }}
              >
                {activeCall.memberName}
              </div>
            </div>
          </div>

          <div style={{ display: "flex", gap: 10, marginTop: 18 }}>
            <button
              type="button"
              onClick={declineIncomingCall}
              style={{
                flex: 1,
                height: 42,
                borderRadius: 12,
                border: "none",
                background: "#FF3B30",
                color: "#fff",
                fontWeight: 700,
                fontSize: 13.5,
                cursor: "pointer",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                gap: 6,
              }}
            >
              <PhoneOff size={16} /> Decline
            </button>
            <button
              type="button"
              onClick={acceptIncomingCall}
              style={{
                flex: 1,
                height: 42,
                borderRadius: 12,
                border: "none",
                background: "#30D158",
                color: "#fff",
                fontWeight: 700,
                fontSize: 13.5,
                cursor: "pointer",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                gap: 6,
              }}
            >
              {isVideo ? <Video size={16} /> : <Phone size={16} />} Accept
            </button>
          </div>
        </div>
      )}

      {/* Active / Outgoing Call Window */}
      {(phase === "ringing_outgoing" || phase === "connecting" || phase === "connected") && activeCall && (
        minimized ? (
          <div
            style={{
              position: "fixed",
              right: 20,
              bottom: 24,
              zIndex: 9999,
              background: "#16161a",
              color: "#fff",
              borderRadius: 999,
              padding: "8px 14px",
              display: "flex",
              alignItems: "center",
              gap: 10,
              boxShadow: "0 12px 30px rgba(0,0,0,0.4)",
              border: "1px solid rgba(255,255,255,0.14)",
            }}
          >
            <span style={{ width: 8, height: 8, borderRadius: 4, background: phase === "connected" ? "#30D158" : "#FF9F0A" }} />
            <span style={{ fontSize: 13, fontWeight: 700 }}>{activeCall.memberName}</span>
            <span style={{ fontSize: 12, color: "rgba(255,255,255,0.7)" }}>
              {phase === "connected" ? fmtDuration(elapsedSec) : phase === "ringing_outgoing" ? "Ringing…" : "Connecting…"}
            </span>
            <button
              type="button"
              onClick={() => setMinimized(false)}
              aria-label="Expand call"
              style={{ border: "none", background: "rgba(255,255,255,0.12)", color: "#fff", borderRadius: 999, width: 28, height: 28, display: "grid", placeItems: "center", cursor: "pointer" }}
            >
              <Maximize2 size={14} />
            </button>
            <button
              type="button"
              onClick={endCall}
              aria-label="End call"
              style={{ border: "none", background: "#FF3B30", color: "#fff", borderRadius: 999, width: 28, height: 28, display: "grid", placeItems: "center", cursor: "pointer" }}
            >
              <PhoneOff size={14} />
            </button>
          </div>
        ) : (
          <div
            style={{
              position: "fixed",
              inset: 0,
              zIndex: 9999,
              background: "rgba(9, 10, 14, 0.88)",
              backdropFilter: "blur(10px)",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              padding: 16,
            }}
            role="dialog"
            aria-label="Active call"
          >
            <div
              style={{
                width: isVideo ? "min(860px, 100%)" : "min(400px, 100%)",
                height: isVideo ? "min(600px, 88vh)" : "auto",
                background: "#141519",
                color: "#fff",
                borderRadius: 24,
                overflow: "hidden",
                border: "1px solid rgba(255,255,255,0.12)",
                boxShadow: "0 24px 60px rgba(0,0,0,0.6)",
                display: "flex",
                flexDirection: "column",
                position: "relative",
              }}
            >
              {/* Top bar */}
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  padding: "14px 18px",
                  background: isVideo ? "linear-gradient(to bottom, rgba(0,0,0,0.65), transparent)" : "transparent",
                  position: isVideo ? "absolute" : "relative",
                  top: 0,
                  left: 0,
                  right: 0,
                  zIndex: 3,
                }}
              >
                <div>
                  <div style={{ fontSize: 15, fontWeight: 700 }}>{activeCall.memberName}</div>
                  <div style={{ fontSize: 12, color: phase === "connected" ? "#30D158" : "rgba(255,255,255,0.7)", fontWeight: 600 }}>
                    {phase === "connected"
                      ? `${isVideo ? "Video" : "Voice"} call • ${fmtDuration(elapsedSec)}`
                      : phase === "ringing_outgoing"
                      ? "Ringing…"
                      : "Connecting…"}
                  </div>
                  {mediaNotice && (
                    <div style={{ fontSize: 11, color: "#FF9F0A", marginTop: 2 }}>{mediaNotice}</div>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => setMinimized(true)}
                  title="Minimize call"
                  aria-label="Minimize call"
                  style={{
                    border: "none",
                    background: "rgba(255,255,255,0.14)",
                    color: "#fff",
                    width: 34,
                    height: 34,
                    borderRadius: 17,
                    display: "grid",
                    placeItems: "center",
                    cursor: "pointer",
                  }}
                >
                  <Minimize2 size={16} />
                </button>
              </div>

              {/* Media Stage */}
              {isVideo ? (
                <div style={{ flex: 1, position: "relative", background: "#0b0b0e", minHeight: 320 }}>
                  <video
                    ref={remoteVideoRef}
                    autoPlay
                    playsInline
                    style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }}
                  />
                  {phase !== "connected" && (
                    <div
                      style={{
                        position: "absolute",
                        inset: 0,
                        display: "flex",
                        flexDirection: "column",
                        alignItems: "center",
                        justifyContent: "center",
                        gap: 10,
                        background: "rgba(11,11,14,0.6)",
                      }}
                    >
                      <div
                        style={{
                          width: 76,
                          height: 76,
                          borderRadius: 38,
                          background: "rgba(250,17,79,0.22)",
                          color: "#FA114F",
                          display: "grid",
                          placeItems: "center",
                          fontSize: 28,
                          fontWeight: 800,
                        }}
                      >
                        {activeCall.memberName.charAt(0).toUpperCase()}
                      </div>
                      <div style={{ fontSize: 14, color: "rgba(255,255,255,0.8)" }}>
                        {phase === "ringing_outgoing" ? "Calling member…" : "Connecting video…"}
                      </div>
                    </div>
                  )}
                  {/* Local PiP preview */}
                  {hasLocalVideo && (
                    <video
                      ref={localVideoRef}
                      autoPlay
                      playsInline
                      muted
                      style={{
                        position: "absolute",
                        right: 16,
                        bottom: 84,
                        width: 132,
                        height: 176,
                        borderRadius: 14,
                        objectFit: "cover",
                        background: "#1f2028",
                        border: "2px solid rgba(255,255,255,0.25)",
                        transform: "scaleX(-1)",
                      }}
                    />
                  )}
                </div>
              ) : (
                <div
                  style={{
                    padding: "28px 20px 20px",
                    display: "flex",
                    flexDirection: "column",
                    alignItems: "center",
                    gap: 14,
                  }}
                >
                  <div
                    style={{
                      width: 96,
                      height: 96,
                      borderRadius: 48,
                      background: "rgba(250,17,79,0.2)",
                      border: "2px solid rgba(250,17,79,0.45)",
                      color: "#FA114F",
                      display: "grid",
                      placeItems: "center",
                      fontSize: 36,
                      fontWeight: 800,
                    }}
                  >
                    {activeCall.memberName.charAt(0).toUpperCase()}
                  </div>
                  <div style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 13, color: "rgba(255,255,255,0.65)" }}>
                    <Volume2 size={15} />
                    <span>{phase === "connected" ? "Voice connected" : phase === "ringing_outgoing" ? "Ringing member…" : "Connecting audio…"}</span>
                  </div>
                </div>
              )}

              {/* Call Controls */}
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  gap: 16,
                  padding: "16px 20px",
                  background: isVideo ? "linear-gradient(to top, rgba(0,0,0,0.8), transparent)" : "rgba(255,255,255,0.03)",
                  position: isVideo ? "absolute" : "relative",
                  bottom: 0,
                  left: 0,
                  right: 0,
                  zIndex: 3,
                }}
              >
                <button
                  type="button"
                  onClick={toggleMute}
                  title={muted ? "Unmute" : "Mute"}
                  aria-label={muted ? "Unmute" : "Mute"}
                  style={{
                    width: 48,
                    height: 48,
                    borderRadius: 24,
                    border: "none",
                    background: muted ? "#fff" : "rgba(255,255,255,0.16)",
                    color: muted ? "#111" : "#fff",
                    display: "grid",
                    placeItems: "center",
                    cursor: "pointer",
                  }}
                >
                  {muted ? <MicOff size={20} /> : <Mic size={20} />}
                </button>

                {isVideo && (
                  <button
                    type="button"
                    onClick={toggleCamera}
                    disabled={!localStream || localStream.getVideoTracks().length === 0}
                    title={cameraOff ? "Turn camera on" : "Turn camera off"}
                    aria-label={cameraOff ? "Turn camera on" : "Turn camera off"}
                    style={{
                      width: 48,
                      height: 48,
                      borderRadius: 24,
                      border: "none",
                      background: cameraOff ? "#fff" : "rgba(255,255,255,0.16)",
                      color: cameraOff ? "#111" : "#fff",
                      display: "grid",
                      placeItems: "center",
                      cursor: "pointer",
                      opacity: !localStream || localStream.getVideoTracks().length === 0 ? 0.45 : 1,
                    }}
                  >
                    {cameraOff ? <VideoOff size={20} /> : <Video size={20} />}
                  </button>
                )}

                <button
                  type="button"
                  onClick={endCall}
                  title="End call"
                  aria-label="End call"
                  style={{
                    width: 56,
                    height: 48,
                    borderRadius: 24,
                    border: "none",
                    background: "#FF3B30",
                    color: "#fff",
                    display: "grid",
                    placeItems: "center",
                    cursor: "pointer",
                  }}
                >
                  <PhoneOff size={21} />
                </button>
              </div>
            </div>
          </div>
        )
      )}
    </CallContext.Provider>
  );
}
