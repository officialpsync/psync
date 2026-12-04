"use client";

// app/dashboard/chat/page.tsx
// WhatsApp-style in-gym messaging for staff.
// Left: every member of the gym. Right: 1:1 thread with the selected member.
// Realtime (WebSocket) via Supabase Realtime: live messages, typing indicators,
// online presence and read receipts. No custom server needed.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Search, Send, Check, CheckCheck, MessageSquare, X, Paperclip,
  Smile, MoreVertical, Loader2, ArrowLeft, FileText,
} from "lucide-react";
import { createClient } from "@/lib/supabase";
import { useRole } from "../components/useRole";
import { Avatar, useToast } from "../components/ui";

const supabase = createClient();

type MemberRow = {
  id: string;
  full_name: string | null;
  phone: string | null;
  status: string | null;
  photo_url?: string | null;
};

type Conversation = {
  id: string;
  org_id: string;
  member_id: string;
  last_message: string | null;
  last_message_at: string | null;
  last_sender_type: "member" | "staff" | null;
  member_unread_count: number;
  staff_unread_count: number;
};

type ChatMessage = {
  id: string;
  conversation_id: string;
  sender_type: "member" | "staff";
  sender_id: string;
  sender_name: string | null;
  body: string | null;
  attachment_url: string | null;
  attachment_type: string | null;
  created_at: string;
  read_at: string | null;
  pending?: boolean;
};

function fmtTime(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

function fmtDayDivider(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const today = new Date();
  const yest = new Date();
  yest.setDate(today.getDate() - 1);
  const same = (a: Date, b: Date) =>
    a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
  if (same(d, today)) return "Today";
  if (same(d, yest)) return "Yesterday";
  return d.toLocaleDateString([], { day: "numeric", month: "short", year: "numeric" });
}

function dayKey(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
}

function extractAttachmentName(url: string | null | undefined): string {
  if (!url) return "Attachment";
  try {
    const clean = url.split("?")[0].split("#")[0];
    const last = decodeURIComponent(clean.split("/").pop() || "");
    const stripped = last.replace(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}-?/i, "");
    return stripped || last || "Attachment";
  } catch {
    return "Attachment";
  }
}

function inferDashboardAttachmentKind(type: string | null | undefined, url: string | null | undefined): "image" | "video" | "audio" | "file" {
  const t = String(type || "").toLowerCase();
  if (t.startsWith("image")) return "image";
  if (t.startsWith("video")) return "video";
  if (t.startsWith("audio")) return "audio";
  const ext = extractAttachmentName(url).split(".").pop()?.toLowerCase() || "";
  if (["jpg", "jpeg", "png", "webp", "gif", "heic", "heif"].includes(ext)) return "image";
  if (["mp4", "webm", "mov"].includes(ext)) return "video";
  if (["mp3", "m4a", "aac", "wav", "ogg", "weba"].includes(ext)) return "audio";
  return "file";
}

function extractAttachmentBadge(url: string | null | undefined, attachmentType?: string | null): string {
  const fromUrl = extractAttachmentName(url).split(".").pop()?.trim().toUpperCase();
  if (fromUrl && fromUrl.length <= 5 && fromUrl !== "ATTACHMENT") return fromUrl;
  const t = String(attachmentType || "").toLowerCase();
  if (t.includes("pdf")) return "PDF";
  if (t.includes("docx")) return "DOCX";
  if (t.includes("msword")) return "DOC";
  if (t.includes("xlsx")) return "XLSX";
  if (t.includes("xls")) return "XLS";
  if (t.includes("pptx")) return "PPTX";
  if (t.includes("ppt")) return "PPT";
  if (t.includes("csv")) return "CSV";
  if (t.includes("plain")) return "TXT";
  if (t.includes("zip")) return "ZIP";
  return "FILE";
}

function normalizeStagedAttachmentType(file: File): string {
  const mime = String(file.type || "").split(";")[0].trim().toLowerCase();
  if (mime === "application/vnd.openxmlformats-officedocument.wordprocessingml.document") return "application/docx";
  if (mime === "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet") return "application/xlsx";
  if (mime === "application/vnd.openxmlformats-officedocument.presentationml.presentation") return "application/pptx";
  if (mime === "application/vnd.ms-excel") return "application/xls";
  if (mime === "application/vnd.ms-powerpoint") return "application/ppt";
  if (mime === "application/vnd.oasis.opendocument.text") return "application/odt";
  if (mime === "application/vnd.oasis.opendocument.spreadsheet") return "application/ods";
  if (mime === "application/vnd.oasis.opendocument.presentation") return "application/odp";
  if (mime === "application/x-pdf" || mime === "application/acrobat" || mime === "text/pdf") return "application/pdf";
  if (mime === "text/rtf") return "application/rtf";
  if (mime === "application/csv" || mime === "text/comma-separated-values") return "text/csv";
  if (mime && mime !== "application/octet-stream" && mime.length <= 20) return mime;
  const ext = file.name.split(".").pop()?.toLowerCase() || "";
  if (ext === "pdf") return "application/pdf";
  if (ext === "doc" || ext === "docx") return `application/${ext}`;
  if (ext === "xls" || ext === "xlsx") return `application/${ext}`;
  if (ext === "ppt" || ext === "pptx") return `application/${ext}`;
  if (ext === "odt" || ext === "ods" || ext === "odp" || ext === "rtf") return `application/${ext}`;
  if (ext === "csv") return "text/csv";
  if (ext === "txt") return "text/plain";
  if (ext === "md") return "text/markdown";
  if (ext === "json") return "application/json";
  if (ext === "zip") return "application/zip";
  if (["jpg", "jpeg", "png", "webp", "gif", "heic", "heif"].includes(ext)) return `image/${ext === "jpg" ? "jpeg" : ext}`;
  if (["mp4", "webm", "mov"].includes(ext)) return `video/${ext === "mov" ? "quicktime" : ext}`;
  if (["mp3", "m4a", "aac", "wav", "ogg"].includes(ext)) return `audio/${ext === "mp3" ? "mpeg" : ext}`;
  return "file";
}

export default function ChatPage() {
  const role = useRole();
  const { show } = useToast();
  const orgId = role.org_id;
  const userId = role.user_id;

  const [staffName, setStaffName] = useState<string>("Staff");
  const [members, setMembers] = useState<MemberRow[]>([]);
  const [conversations, setConversations] = useState<Record<string, Conversation>>({});
  const [selectedMemberId, setSelectedMemberId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [loadingMembers, setLoadingMembers] = useState(true);
  const [loadingThread, setLoadingThread] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [typingName, setTypingName] = useState<string | null>(null);
  const [online, setOnline] = useState<Record<string, boolean>>({});
  const [showMobileThread, setShowMobileThread] = useState(false);
  const [uploadingFile, setUploadingFile] = useState(false);
  const [stagedFile, setStagedFile] = useState<{ url: string; type: string; name: string } | null>(null);
  const [lightboxUrl, setLightboxUrl] = useState<string | null>(null);

  const scrollRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const incomingTypingTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const outgoingTypingTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const channelRef = useRef<ReturnType<typeof supabase.channel> | null>(null);
  const selectedRef = useRef<string | null>(null);
  const activeConvRef = useRef<string | null>(null);
  useEffect(() => {
    selectedRef.current = selectedMemberId;
    activeConvRef.current = selectedMemberId ? conversations[selectedMemberId]?.id ?? null : null;
  }, [selectedMemberId, conversations]);

  /* ---------- load members + conversations via /api/chat ---------- */
  const loadMembers = useCallback(async (silent = false) => {
    if (!orgId) return;
    if (!silent) {
      setLoadingMembers(true);
      setLoadError(null);
    }
    try {
      const res = await fetch("/api/chat", { cache: "no-store" });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.ok) {
        throw new Error(data?.error || `Failed to load messages (${res.status})`);
      }
      setMembers((data.members ?? []) as MemberRow[]);
      const map: Record<string, Conversation> = {};
      for (const c of (data.conversations ?? []) as Conversation[]) {
        map[c.member_id] = c;
      }
      setConversations(map);
      if (typeof data.staffName === "string" && data.staffName.trim()) {
        setStaffName(data.staffName.trim());
      }
      setLoadError(null);
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Failed to load chat";
      if (!silent) setLoadError(msg);
    } finally {
      if (!silent) setLoadingMembers(false);
    }
  }, [orgId]);

  // eslint-disable-next-line react-hooks/set-state-in-effect -- kick off async member load
  useEffect(() => { loadMembers(); }, [loadMembers]);

  /* ---------- realtime: conversations list + member photo updates ---------- */
  useEffect(() => {
    if (!orgId) return;
    const ch = supabase
      .channel(`chat-conv-list-${orgId}`)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "chat_conversations", filter: `org_id=eq.${orgId}` },
        (payload) => {
          const c = (payload.eventType === "DELETE" ? payload.old : payload.new) as Conversation;
          if (!c?.member_id) return;
          setConversations((prev) => {
            const next = { ...prev };
            if (payload.eventType === "DELETE") delete next[c.member_id];
            else next[c.member_id] = c;
            return next;
          });
        },
      )
      .on(
        "postgres_changes",
        { event: "UPDATE", schema: "public", table: "members", filter: `org_id=eq.${orgId}` },
        (payload) => {
          const updated = payload.new as MemberRow;
          if (!updated?.id) return;
          setMembers((prev) =>
            prev.map((m) =>
              m.id === updated.id
                ? {
                    ...m,
                    full_name: updated.full_name ?? m.full_name,
                    phone: updated.phone ?? m.phone,
                    status: updated.status ?? m.status,
                    photo_url: updated.photo_url ?? null,
                  }
                : m
            )
          );
        },
      )
      .subscribe();
    return () => { supabase.removeChannel(ch); };
  }, [orgId]);

  /* ---------- load thread via /api/chat ---------- */
  const loadThread = useCallback(async (conversationId: string, silent = false) => {
    if (!silent) setLoadingThread(true);
    try {
      const res = await fetch(`/api/chat?conversationId=${encodeURIComponent(conversationId)}`, {
        cache: "no-store",
      });
      const data = await res.json().catch(() => null);
      if (res.ok && data?.ok && Array.isArray(data.messages)) {
        if (activeConvRef.current && activeConvRef.current !== conversationId) return;
        const fetched = data.messages as ChatMessage[];
        setMessages((prev) => {
          const pending = prev.filter(
            (m) => m.pending && m.conversation_id === conversationId,
          );
          const merged = [...fetched];
          for (const p of pending) {
            if (!merged.some((m) => m.id === p.id)) merged.push(p);
          }
          return merged;
        });
        if (!silent) {
          requestAnimationFrame(() => {
            if (scrollRef.current) scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
          });
        }
      }
    } catch {
      // Keep existing messages on transient network errors
    } finally {
      if (!silent) setLoadingThread(false);
    }
  }, []);

  /* ---------- mark staff-side read (messages + conversation unread counter) ---------- */
  const markRead = useCallback(async (conversationId: string) => {
    setConversations((prev) => {
      const entry = Object.values(prev).find((c) => c.id === conversationId);
      if (!entry || entry.staff_unread_count === 0) return prev;
      return { ...prev, [entry.member_id]: { ...entry, staff_unread_count: 0 } };
    });
    try {
      await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "mark_read", conversationId }),
      });
    } catch {
      // Non-fatal
    }
  }, []);

  /* ---------- thread realtime (messages + typing + presence) ---------- */
  const activeConversationId = selectedMemberId ? conversations[selectedMemberId]?.id ?? null : null;
  useEffect(() => {
    const conversationId = activeConversationId;
    if (!conversationId) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- reset thread when empty member is selected
      setMessages((prev) => (prev.length === 0 ? prev : []));
      return;
    }
    loadThread(conversationId);
    markRead(conversationId);

    const ch = supabase.channel(`chat-thread-${conversationId}`, {
      config: { presence: { key: userId || "staff" } },
    });

    ch.on(
      "postgres_changes",
      { event: "INSERT", schema: "public", table: "chat_messages", filter: `conversation_id=eq.${conversationId}` },
      (payload) => {
        const m = payload.new as ChatMessage;
        setMessages((prev) => (prev.some((x) => x.id === m.id) ? prev : [...prev, m]));
        if (m.sender_type === "member") markRead(conversationId);
        requestAnimationFrame(() => {
          if (scrollRef.current) scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
        });
      },
    );

    ch.on(
      "postgres_changes",
      { event: "UPDATE", schema: "public", table: "chat_messages", filter: `conversation_id=eq.${conversationId}` },
      (payload) => {
        const m = payload.new as ChatMessage;
        setMessages((prev) => prev.map((x) => (x.id === m.id ? { ...x, ...m } : x)));
      },
    );

    ch.on("broadcast", { event: "typing" }, ({ payload }) => {
      const p = payload as { senderId?: string; name?: string };
      if (!p?.senderId || p.senderId === userId) return;
      if (p.name) {
        setTypingName(p.name);
        if (incomingTypingTimer.current) clearTimeout(incomingTypingTimer.current);
        incomingTypingTimer.current = setTimeout(() => setTypingName(null), 3000);
      } else {
        setTypingName(null);
      }
    });

    ch.on("presence", { event: "sync" }, () => {
      const state = ch.presenceState() as Record<string, Array<Record<string, unknown>>>;
      const map: Record<string, boolean> = {};
      for (const key of Object.keys(state)) {
        for (const meta of state[key]) {
          if (meta?.role === "member" && typeof meta?.id === "string") map[meta.id] = true;
        }
      }
      setOnline(map);
    });

    ch.subscribe((status) => {
      if (status === "SUBSCRIBED") {
        ch.track({ role: "staff", id: userId, name: staffName });
      }
    });
    channelRef.current = ch;

    return () => {
      channelRef.current = null;
      supabase.removeChannel(ch);
      setTypingName(null);
      if (incomingTypingTimer.current) clearTimeout(incomingTypingTimer.current);
      if (outgoingTypingTimer.current) clearTimeout(outgoingTypingTimer.current);
    };
    // staffName intentionally omitted: re-subscribing on name change is unnecessary.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeConversationId, loadThread, markRead, userId]);

  /* ---------- periodic & focus sync safety net ---------- */
  useEffect(() => {
    if (!orgId) return;
    const syncAll = () => {
      loadMembers(true);
      if (activeConversationId) {
        loadThread(activeConversationId, true);
      }
    };
    const interval = setInterval(syncAll, 12000);
    const onFocus = () => syncAll();
    window.addEventListener("focus", onFocus);
    return () => {
      clearInterval(interval);
      window.removeEventListener("focus", onFocus);
    };
  }, [orgId, activeConversationId, loadMembers, loadThread]);

  /* ---------- typing broadcast ---------- */
  const sendTyping = useCallback(() => {
    const ch = channelRef.current;
    if (!ch) return;
    ch.send({ type: "broadcast", event: "typing", payload: { senderId: userId, name: staffName } });
    if (outgoingTypingTimer.current) clearTimeout(outgoingTypingTimer.current);
    outgoingTypingTimer.current = setTimeout(() => {
      channelRef.current?.send({ type: "broadcast", event: "typing", payload: { senderId: userId, name: "" } });
    }, 2000);
  }, [userId, staffName]);

  /* ---------- send via /api/chat ---------- */
  const doSend = useCallback(async (text: string, attachment?: { url: string; type: string; name?: string }) => {
    const memberId = selectedRef.current;
    const body = text.trim();
    if ((!body && !attachment) || !memberId || sending) return;
    setSending(true);
    setDraft("");

    if (outgoingTypingTimer.current) {
      clearTimeout(outgoingTypingTimer.current);
      outgoingTypingTimer.current = null;
    }
    channelRef.current?.send({ type: "broadcast", event: "typing", payload: { senderId: userId, name: "" } });

    const knownConvId = conversations[memberId]?.id || `pending-${memberId}`;
    const optimistic: ChatMessage = {
      id: `tmp-${Date.now()}`,
      conversation_id: knownConvId,
      sender_type: "staff",
      sender_id: userId,
      sender_name: staffName,
      body: body || null,
      attachment_url: attachment?.url ?? null,
      attachment_type: attachment?.type ?? null,
      created_at: new Date().toISOString(),
      read_at: null,
      pending: true,
    };
    setMessages((prev) => [...prev, optimistic]);
    requestAnimationFrame(() => {
      if (scrollRef.current) scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    });

    try {
      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "send",
          memberId,
          body: body || "",
          attachmentUrl: attachment?.url ?? null,
          attachmentType: attachment?.type ?? null,
          senderName: staffName,
        }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.ok || !data?.message) {
        throw new Error(data?.error || "Failed to send");
      }

      const savedMsg = data.message as ChatMessage;
      const savedConv = data.conversation as Conversation | undefined;

      setMessages((prev) => {
        const withoutTmp = prev.filter((m) => m.id !== optimistic.id);
        if (withoutTmp.some((m) => m.id === savedMsg.id)) return withoutTmp;
        return [...withoutTmp, savedMsg];
      });
      if (savedConv?.member_id) {
        setConversations((prev) => ({ ...prev, [savedConv.member_id]: savedConv }));
      }
    } catch (e) {
      setMessages((prev) => prev.filter((m) => m.id !== optimistic.id));
      setDraft((d) => d || text);
      if (attachment) {
        setStagedFile({ url: attachment.url, type: attachment.type, name: attachment.name || extractAttachmentName(attachment.url) });
      }
      show(e instanceof Error ? e.message : "Failed to send");
    } finally {
      setSending(false);
    }
  }, [conversations, userId, staffName, sending, show]);

  const onSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (stagedFile) {
      const file = stagedFile;
      setStagedFile(null);
      doSend(draft, file);
      return;
    }
    doSend(draft);
  };

  const handleChatFile = useCallback(async (file: File) => {
    const isVideo = file.type.startsWith("video/");
    const maxMb = isVideo ? 50 : 25;
    if (file.size <= 0) {
      show("File cannot be empty");
      return;
    }
    if (file.size > maxMb * 1024 * 1024) {
      show(`File must be under ${maxMb} MB`);
      return;
    }
    setUploadingFile(true);
    try {
      const { uploadToCloudflareR2 } = await import("@/lib/r2-client");
      const url = await uploadToCloudflareR2(file, "chat");
      setStagedFile({
        url,
        type: normalizeStagedAttachmentType(file),
        name: file.name || extractAttachmentName(url),
      });
    } catch (err) {
      show(err instanceof Error ? err.message : "File upload failed");
    } finally {
      setUploadingFile(false);
    }
  }, [show]);

  /* ---------- derived ---------- */
  const selectedMember = useMemo(
    () => members.find((m) => m.id === selectedMemberId) ?? null,
    [members, selectedMemberId],
  );

  const filteredMembers = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = q
      ? members.filter(
          (m) =>
            (m.full_name ?? "").toLowerCase().includes(q) ||
            (m.phone ?? "").toLowerCase().includes(q),
        )
      : members;
    // Conversations with recent activity float to the top.
    return [...list].sort((a, b) => {
      const ca = conversations[a.id]?.last_message_at ?? "";
      const cb = conversations[b.id]?.last_message_at ?? "";
      if (ca && cb) return cb.localeCompare(ca);
      if (ca) return -1;
      if (cb) return 1;
      return (a.full_name ?? "").localeCompare(b.full_name ?? "");
    });
  }, [members, search, conversations]);

  const totalStaffUnread = useMemo(
    () => Object.values(conversations).reduce((n, c) => n + (c.staff_unread_count || 0), 0),
    [conversations],
  );

  const openMember = (m: MemberRow) => {
    setSelectedMemberId(m.id);
    setStagedFile(null);
    setShowMobileThread(true);
  };

  const typingLabel = typingName;

  if (role.loading) {
    return (
      <div style={{ padding: 24, color: "var(--text-tertiary)", display: "flex", gap: 10, alignItems: "center" }}>
        <Loader2 size={18} className="ps-spin" /> Loading messages…
      </div>
    );
  }

  /* ---------- render ---------- */
  return (
    <div className="chat-page">
      <style>{CHAT_CSS}</style>
      <div className="chat-shell" data-mobile-thread={showMobileThread ? "true" : "false"}>
        {/* ── Member list ── */}
        <aside className="chat-list">
          <header className="chat-list-head">
            <div className="chat-title-row">
              <h2>Messages</h2>
              {totalStaffUnread > 0 && <span className="chat-unread-pill">{totalStaffUnread}</span>}
            </div>
            <div className="chat-search">
              <Search size={15} aria-hidden />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search members"
                aria-label="Search members"
              />
              {search && (
                <button type="button" className="chat-search-clear" onClick={() => setSearch("")} aria-label="Clear search">
                  <X size={14} />
                </button>
              )}
            </div>
          </header>

          <div className="chat-list-body">
            {loadingMembers ? (
              <div className="chat-empty"><Loader2 size={20} className="ps-spin" /> Loading members…</div>
            ) : loadError ? (
              <div className="chat-empty">
                <MessageSquare size={22} />
                <span>{loadError}</span>
                <button
                  type="button"
                  onClick={() => loadMembers()}
                  style={{
                    marginTop: 6,
                    padding: "6px 14px",
                    borderRadius: 8,
                    border: "1px solid var(--border, rgba(0,0,0,.12))",
                    background: "var(--surface, #fff)",
                    color: "var(--text-primary, #111)",
                    fontSize: 12.5,
                    fontWeight: 600,
                    cursor: "pointer",
                  }}
                >
                  Retry
                </button>
              </div>
            ) : filteredMembers.length === 0 ? (
              <div className="chat-empty">
                <MessageSquare size={22} />
                <span>No members found</span>
              </div>
            ) : (
              filteredMembers.map((m) => {
                const conv = conversations[m.id];
                const active = m.id === selectedMemberId;
                const unread = conv?.staff_unread_count ?? 0;
                return (
                  <button
                    type="button"
                    key={m.id}
                    className="chat-row"
                    data-active={active ? "true" : "false"}
                    onClick={() => openMember(m)}
                  >
                    <span className="chat-avatar-wrap">
                      <Avatar name={m.full_name || m.phone || "Member"} src={m.photo_url} size={42} />
                      {online[m.id] && <span className="chat-online-dot" />}
                    </span>
                    <span className="chat-row-main">
                      <span className="chat-row-top">
                        <span className="chat-row-name">{m.full_name || m.phone || "Member"}</span>
                        {conv?.last_message_at && (
                          <span className="chat-row-time">{fmtTime(conv.last_message_at)}</span>
                        )}
                      </span>
                      <span className="chat-row-bottom">
                        <span className="chat-row-preview">
                          {conv?.last_sender_type === "staff" && <CheckCheck size={13} className="chat-tick" />}
                          {conv?.last_message ?? (m.phone ?? "Start a conversation")}
                        </span>
                        {unread > 0 && <span className="chat-badge">{unread > 99 ? "99+" : unread}</span>}
                      </span>
                    </span>
                  </button>
                );
              })
            )}
          </div>
        </aside>

        {/* ── Thread ── */}
        <section className="chat-thread">
          {!selectedMember ? (
            <div className="chat-thread-empty">
              <div className="chat-empty-illustration"><MessageSquare size={34} /></div>
              <h3>Your conversations</h3>
              <p>Select a member to start chatting. Messages sync instantly with the member app.</p>
            </div>
          ) : (
            <>
              <header className="chat-thread-head">
                <button type="button" className="chat-back" onClick={() => setShowMobileThread(false)} aria-label="Back">
                  <ArrowLeft size={20} />
                </button>
                <span className="chat-avatar-wrap">
                  <Avatar name={selectedMember.full_name || selectedMember.phone || "Member"} src={selectedMember.photo_url} size={40} />
                  {online[selectedMember.id] && <span className="chat-online-dot" />}
                </span>
                <div className="chat-head-meta">
                  <div className="chat-head-name">{selectedMember.full_name || selectedMember.phone || "Member"}</div>
                  <div className="chat-head-status">
                    {typingLabel ? (
                      <span className="chat-typing-text">{typingLabel} is typing…</span>
                    ) : online[selectedMember.id] ? (
                      <span className="chat-online-text">Online</span>
                    ) : (
                      <span>{selectedMember.phone ?? "Member"}</span>
                    )}
                  </div>
                </div>
                <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
                  <button type="button" className="chat-icon-btn" aria-label="Member options" title="Member options">
                    <MoreVertical size={19} />
                  </button>
                </div>
              </header>

              <div
                className="chat-messages"
                ref={scrollRef}
                onDragOver={(e) => {
                  if (e.dataTransfer?.types?.includes("Files")) {
                    e.preventDefault();
                  }
                }}
                onDrop={(e) => {
                  const file = e.dataTransfer?.files?.[0];
                  if (file) {
                    e.preventDefault();
                    handleChatFile(file);
                  }
                }}
              >
                {loadingThread ? (
                  <div className="chat-empty"><Loader2 size={20} className="ps-spin" /> Loading…</div>
                ) : messages.length === 0 ? (
                  <div className="chat-thread-empty chat-thread-empty--sm">
                    <p>No messages yet. Say hello to {selectedMember.full_name || "this member"}.</p>
                  </div>
                ) : (
                  messages.map((m, i) => {
                    const mine = m.sender_type === "staff";
                    const showDay = i === 0 || dayKey(messages[i - 1].created_at) !== dayKey(m.created_at);
                    return (
                      <div key={m.id}>
                        {showDay && <div className="chat-day-divider"><span>{fmtDayDivider(m.created_at)}</span></div>}
                        <div className="chat-msg-row" data-mine={mine ? "true" : "false"}>
                          <div className="chat-bubble" data-pending={m.pending ? "true" : "false"}>
                            {m.attachment_url && (() => {
                              const kind = inferDashboardAttachmentKind(m.attachment_type, m.attachment_url);
                              return (
                              <div className="chat-attachment">
                                {kind === "image" ? (
                                  // eslint-disable-next-line @next/next/no-img-element
                                  <img
                                    src={m.attachment_url}
                                    alt="attachment"
                                    onClick={() => setLightboxUrl(m.attachment_url)}
                                    style={{ cursor: "zoom-in" }}
                                  />
                                ) : kind === "video" ? (
                                  <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                                    <video
                                      src={m.attachment_url}
                                      controls
                                      preload="metadata"
                                      style={{ maxWidth: "100%", maxHeight: 240, borderRadius: 10 }}
                                    />
                                    <a href={m.attachment_url} target="_blank" rel="noopener noreferrer">
                                      <Paperclip size={13} /> {extractAttachmentName(m.attachment_url)}
                                    </a>
                                  </div>
                                ) : kind === "audio" ? (
                                  <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                                    <audio src={m.attachment_url} controls preload="metadata" style={{ maxWidth: 260 }} />
                                    <a href={m.attachment_url} target="_blank" rel="noopener noreferrer">
                                      <Paperclip size={13} /> {extractAttachmentName(m.attachment_url)}
                                    </a>
                                  </div>
                                ) : (
                                  <a className="chat-file-card" href={m.attachment_url} target="_blank" rel="noopener noreferrer">
                                    <span className="chat-file-badge">
                                      <FileText size={15} style={{ flexShrink: 0 }} />
                                      <span>{extractAttachmentBadge(m.attachment_url, m.attachment_type)}</span>
                                    </span>
                                    <span className="chat-file-meta">
                                      <span className="chat-file-name">{extractAttachmentName(m.attachment_url)}</span>
                                      <span className="chat-file-sub">Open or download</span>
                                    </span>
                                  </a>
                                )}
                              </div>
                              );
                            })()}
                            {m.body && <span className="chat-bubble-text">{m.body}</span>}
                            <span className="chat-meta">
                              <span>{fmtTime(m.created_at)}</span>
                              {mine && !m.pending && (
                                m.read_at
                                  ? <CheckCheck size={14} className="chat-tick chat-tick--read" />
                                  : <Check size={14} className="chat-tick" />
                              )}
                              {m.pending && <Loader2 size={12} className="ps-spin" />}
                            </span>
                          </div>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>

              {stagedFile && (
                <div className="chat-staged-bar">
                  <div className="chat-staged-thumb">
                    {stagedFile.type.startsWith("image") ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={stagedFile.url} alt="Ready to send" />
                    ) : (
                      <div className="chat-staged-file-icon">
                        <FileText size={22} />
                      </div>
                    )}
                    <button
                      type="button"
                      className="chat-staged-remove"
                      onClick={() => setStagedFile(null)}
                      aria-label="Remove attachment"
                    >
                      <X size={13} />
                    </button>
                  </div>
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div style={{ fontSize: 13, fontWeight: 600, color: "var(--text-primary, #111)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                      {stagedFile.name}
                    </div>
                    <div style={{ fontSize: 12, color: "var(--text-secondary, #666)" }}>
                      Ready to send • Add a caption or press Send
                    </div>
                  </div>
                </div>
              )}

              <form className="chat-composer" onSubmit={onSubmit}>
                <input
                  ref={fileRef}
                  type="file"
                  accept="image/*,video/*,audio/*,.pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.odt,.ods,.odp,.rtf,.txt,.csv,.md,.json,.zip"
                  style={{ display: "none" }}
                  onChange={async (e) => {
                    const file = e.target.files?.[0];
                    e.target.value = "";
                    if (!file) return;
                    await handleChatFile(file);
                  }}
                />
                <button
                  type="button"
                  className="chat-icon-btn"
                  disabled={uploadingFile}
                  onClick={() => fileRef.current?.click()}
                  aria-label="Share file or image"
                  title="Share file or image"
                >
                  {uploadingFile ? <Loader2 size={19} className="ps-spin" /> : <Paperclip size={20} />}
                </button>
                <div className="chat-input-wrap">
                  <input
                    className="chat-input"
                    value={draft}
                    onChange={(e) => { setDraft(e.target.value); sendTyping(); }}
                    onPaste={(e) => {
                      const items = e.clipboardData?.items;
                      if (!items) return;
                      for (const item of Array.from(items)) {
                        if (item.kind === "file") {
                          const file = item.getAsFile();
                          if (file) {
                            e.preventDefault();
                            handleChatFile(file);
                            break;
                          }
                        }
                      }
                    }}
                    placeholder={stagedFile ? "Add a caption (optional)…" : "Type a message"}
                    aria-label="Message"
                  />
                  <button type="button" className="chat-icon-btn chat-emoji" aria-label="Emoji" title="Emoji" onClick={() => setDraft((d) => d + "😊")}>
                    <Smile size={20} />
                  </button>
                </div>
                <button type="submit" className="chat-send" disabled={sending || uploadingFile || (!draft.trim() && !stagedFile)} aria-label="Send">
                  {sending ? <Loader2 size={18} className="ps-spin" /> : <Send size={18} />}
                </button>
              </form>
            </>
          )}
        </section>
      </div>

      {lightboxUrl && (
        <div
          onClick={() => setLightboxUrl(null)}
          style={{
            position: "fixed",
            inset: 0,
            zIndex: 9998,
            background: "rgba(0,0,0,0.86)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            padding: 20,
          }}
          role="dialog"
          aria-label="Image preview"
        >
          <button
            type="button"
            onClick={() => setLightboxUrl(null)}
            aria-label="Close image preview"
            style={{
              position: "absolute",
              top: 18,
              right: 18,
              width: 38,
              height: 38,
              borderRadius: 19,
              border: "none",
              background: "rgba(255,255,255,0.16)",
              color: "#fff",
              display: "grid",
              placeItems: "center",
              cursor: "pointer",
            }}
          >
            <X size={20} />
          </button>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={lightboxUrl}
            alt="Shared chat image"
            onClick={(e) => e.stopPropagation()}
            style={{ maxWidth: "92vw", maxHeight: "88vh", borderRadius: 12, objectFit: "contain" }}
          />
        </div>
      )}
    </div>
  );
}

const CHAT_CSS = `
.ps-shell:has(.chat-page) {
  height: 100dvh;
  max-height: 100dvh;
  overflow: hidden;
}
.ps-shell:has(.chat-page) > .ps-main {
  min-height: 0;
  overflow: hidden;
}
.chat-page {
  flex: 1; min-width: 0; width: 100%; min-height: 0;
  display: flex; flex-direction: column;
  padding: 14px 18px 18px; box-sizing: border-box;
  overflow: hidden;
}
.chat-shell {
  flex: 1; min-height: 0;
  display:grid; grid-template-columns: 340px 1fr; grid-template-rows: minmax(0, 1fr); gap:0;
  border:1px solid var(--border, rgba(0,0,0,.08));
  border-radius:16px; overflow:hidden; background:var(--surface, #fff);
}
.chat-list { display:flex; flex-direction:column; min-height:0; overflow:hidden; border-right:1px solid var(--border, rgba(0,0,0,.08)); background:var(--surface,#fff); }
.chat-list-head { flex-shrink:0; padding:14px 14px 10px; border-bottom:1px solid var(--border, rgba(0,0,0,.06)); }
.chat-title-row { display:flex; align-items:center; gap:8px; margin-bottom:10px; }
.chat-title-row h2 { margin:0; font-size:16px; font-weight:700; color:var(--text-primary,#111); }
.chat-unread-pill { background:var(--accent,#FA114F); color:#fff; font-size:11px; font-weight:700; padding:2px 7px; border-radius:999px; }
.chat-search { display:flex; align-items:center; gap:8px; background:var(--surface-subtle, rgba(0,0,0,.04)); border-radius:10px; padding:0 10px; height:38px; color:var(--text-tertiary,#888); }
.chat-search input { flex:1; border:none; background:transparent; outline:none; font-size:14px; color:var(--text-primary,#111); }
.chat-search-clear { border:none; background:transparent; color:inherit; display:flex; cursor:pointer; padding:2px; }
.chat-list-body { flex:1; overflow-y:auto; overscroll-behavior:contain; min-height:0; }
.chat-empty { padding:28px 16px; display:flex; flex-direction:column; align-items:center; gap:8px; color:var(--text-tertiary,#888); font-size:13px; text-align:center; }
.chat-row { display:flex; gap:11px; width:100%; text-align:left; padding:11px 14px; border:none; background:transparent; cursor:pointer; align-items:center; }
.chat-row:hover { background:var(--surface-subtle, rgba(0,0,0,.03)); }
.chat-row[data-active="true"] { background:var(--accent-dim, rgba(250,17,79,.08)); }
.chat-avatar-wrap { position:relative; flex:0 0 auto; display:inline-flex; }
.chat-online-dot { position:absolute; right:-1px; bottom:-1px; width:12px; height:12px; border-radius:50%; background:var(--green,#30D158); border:2px solid var(--surface,#fff); }
.chat-row-main { flex:1; min-width:0; display:flex; flex-direction:column; gap:3px; }
.chat-row-top { display:flex; justify-content:space-between; gap:8px; align-items:baseline; }
.chat-row-name { font-weight:600; font-size:14px; color:var(--text-primary,#111); white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
.chat-row-time { font-size:11px; color:var(--text-tertiary,#999); flex:0 0 auto; }
.chat-row-bottom { display:flex; justify-content:space-between; gap:8px; align-items:center; }
.chat-row-preview { font-size:12.5px; color:var(--text-tertiary,#888); white-space:nowrap; overflow:hidden; text-overflow:ellipsis; display:flex; align-items:center; gap:3px; }
.chat-tick { color:var(--text-tertiary,#9aa); flex:0 0 auto; }
.chat-tick--read { color:var(--blue,#0A84FF); }
.chat-badge { background:var(--accent,#FA114F); color:#fff; font-size:11px; font-weight:700; min-width:18px; height:18px; padding:0 5px; border-radius:999px; display:inline-flex; align-items:center; justify-content:center; }
.chat-thread { display:flex; flex-direction:column; min-height:0; overflow:hidden; background:var(--surface-subtle, rgba(0,0,0,.02)); }
.chat-thread-head { flex-shrink:0; display:flex; align-items:center; gap:12px; padding:11px 16px; border-bottom:1px solid var(--border, rgba(0,0,0,.06)); background:var(--surface,#fff); }
.chat-back { display:none; border:none; background:transparent; color:inherit; cursor:pointer; padding:4px; }
.chat-head-meta { flex:1; min-width:0; display:flex; flex-direction:column; }
.chat-head-name { font-weight:700; font-size:15px; color:var(--text-primary,#111); white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
.chat-head-status { font-size:12px; color:var(--text-tertiary,#888); }
.chat-online-text { color:var(--green,#30D158); font-weight:600; }
.chat-typing-text { color:var(--accent,#FA114F); font-style:italic; }
.chat-icon-btn { border:none; background:transparent; color:var(--text-secondary,#666); cursor:pointer; padding:7px; border-radius:9px; display:inline-flex; align-items:center; justify-content:center; }
.chat-icon-btn:hover { background:var(--surface-subtle, rgba(0,0,0,.05)); }
.chat-messages { flex:1; overflow-y:auto; overscroll-behavior:contain; min-height:0; padding:18px 22px; display:flex; flex-direction:column; }
.chat-thread-empty { margin:auto; text-align:center; color:var(--text-tertiary,#888); max-width:340px; }
.chat-thread-empty--sm { margin:auto; }
.chat-empty-illustration { width:70px; height:70px; border-radius:22px; background:var(--accent-dim, rgba(250,17,79,.1)); color:var(--accent,#FA114F); display:flex; align-items:center; justify-content:center; margin:0 auto 16px; }
.chat-thread-empty h3 { margin:0 0 6px; color:var(--text-primary,#111); font-size:17px; }
.chat-thread-empty p { margin:0; font-size:13.5px; line-height:1.5; }
.chat-day-divider { display:flex; justify-content:center; margin:14px 0; }
.chat-day-divider span { font-size:11px; font-weight:600; color:var(--text-tertiary,#888); background:var(--surface,#fff); border:1px solid var(--border, rgba(0,0,0,.06)); padding:3px 10px; border-radius:999px; }
.chat-msg-row { display:flex; margin:3px 0; }
.chat-msg-row[data-mine="true"] { justify-content:flex-end; }
.chat-bubble { max-width:min(72%,520px); padding:8px 11px 6px; border-radius:14px; background:var(--surface,#fff); border:1px solid var(--border, rgba(0,0,0,.06)); display:flex; flex-direction:column; gap:3px; }
.chat-msg-row[data-mine="true"] .chat-bubble { background:var(--accent-dim, rgba(250,17,79,.12)); border-color:transparent; }
.chat-bubble[data-pending="true"] { opacity:.7; }
.chat-bubble-text { font-size:14px; line-height:1.42; color:var(--text-primary,#111); white-space:pre-wrap; word-break:break-word; }
.chat-meta { align-self:flex-end; display:flex; align-items:center; gap:4px; font-size:10.5px; color:var(--text-tertiary,#99a); }
.chat-attachment { margin-bottom:2px; }
.chat-attachment img { max-width:100%; border-radius:10px; display:block; max-height:260px; object-fit:cover; }
.chat-attachment a { display:inline-flex; align-items:center; gap:5px; font-size:13px; color:var(--blue,#0A84FF); text-decoration:none; }
.chat-file-card { display:inline-flex; align-items:center; gap:9px; padding:8px 11px; border-radius:10px; background:var(--surface-subtle, rgba(0,0,0,.05)); border:1px solid var(--border, rgba(0,0,0,.08)); max-width:280px; }
.chat-file-badge { display:inline-flex; align-items:center; gap:4px; padding:4px 7px; border-radius:7px; background:var(--accent-dim, rgba(250,17,79,.12)); color:var(--accent, #FA114F); font-size:10.5px; font-weight:700; flex-shrink:0; }
.chat-file-meta { display:flex; flex-direction:column; min-width:0; }
.chat-file-name { overflow:hidden; text-overflow:ellipsis; white-space:nowrap; font-weight:600; color:var(--text-primary,#111); font-size:13px; }
.chat-file-sub { font-size:11px; color:var(--text-tertiary,#777); }
.chat-composer { flex-shrink:0; display:flex; align-items:flex-end; gap:8px; padding:11px 14px; border-top:1px solid var(--border, rgba(0,0,0,.06)); background:var(--surface,#fff); }
.chat-staged-bar { flex-shrink:0; display:flex; align-items:center; gap:12px; padding:8px 14px; border-top:1px solid var(--border, rgba(0,0,0,.06)); background:var(--surface,#fff); }
.chat-staged-thumb { position:relative; width:54px; height:54px; border-radius:10px; overflow:hidden; border:1px solid var(--border, rgba(0,0,0,.1)); flex-shrink:0; }
.chat-staged-thumb img { width:100%; height:100%; object-fit:cover; display:block; }
.chat-staged-file-icon { width:100%; height:100%; display:grid; place-items:center; background:var(--surface-subtle, rgba(0,0,0,.05)); color:var(--accent,#FA114F); }
.chat-staged-remove { position:absolute; top:2px; right:2px; width:18px; height:18px; border-radius:9px; border:none; background:rgba(0,0,0,0.7); color:#fff; display:grid; place-items:center; cursor:pointer; padding:0; }
.chat-input-wrap { flex:1; display:flex; align-items:center; background:var(--surface-subtle, rgba(0,0,0,.04)); border-radius:12px; padding:0 6px 0 12px; }
.chat-input { flex:1; border:none; background:transparent; outline:none; height:42px; font-size:14.5px; color:var(--text-primary,#111); }
.chat-emoji { padding:6px; }
.chat-send { width:42px; height:42px; border-radius:12px; border:none; background:var(--accent,#FA114F); color:#fff; display:inline-flex; align-items:center; justify-content:center; cursor:pointer; flex:0 0 auto; }
.chat-send:disabled { opacity:.5; cursor:default; }
.ps-spin { animation: ps-spin 1s linear infinite; }
@keyframes ps-spin { to { transform: rotate(360deg); } }
@media (max-width: 720px) {
  .chat-shell { grid-template-columns: 1fr; }
  .chat-list { border-right:none; }
  .chat-thread { display:none; }
  .chat-shell[data-mobile-thread="true"] .chat-list { display:none; }
  .chat-shell[data-mobile-thread="true"] .chat-thread { display:flex; }
  .chat-back { display:inline-flex; }
}
`;