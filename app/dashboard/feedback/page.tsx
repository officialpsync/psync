"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  Bell,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  ExternalLink,
  Link2,
  MessageSquare,
  MessageSquareHeart,
  Plus,
  RefreshCw,
  Search,
  Send,
  Star,
  ThumbsUp,
  Trash2,
  User,
  Users,
} from "lucide-react";
import {
  buildFeedbackMessage,
  FEEDBACK_CATEGORIES,
  formatWhatsAppHref,
  type FeedbackAudienceType,
  type FeedbackCategory,
  type FeedbackChannel,
  type FeedbackEntry,
  type FeedbackRequest,
  type FeedbackStatus,
} from "@/lib/feedback";
import { createClient } from "@/lib/supabase";
import { useRole } from "../components/useRole";
import { DesignStyles } from "../components/DesignSystem";
import { Sheet } from "../components/Sheet";
import { Avatar, Skeleton, useToast } from "../components/ui";

type MemberOption = {
  id: string;
  full_name: string;
  phone: string | null;
  whatsapp_number: string | null;
  status: string | null;
  photo_url?: string | null;
};

type QuickPromptPreset = {
  id: string;
  label: string;
  title: string;
  category: FeedbackCategory;
  message: string;
};

const QUICK_PRESETS: QuickPromptPreset[] = [
  {
    id: "checkin",
    label: "General Check-in",
    title: "Quick Gym Experience Check-in",
    category: "general",
    message:
      "Hi {first_name}, we'd love to hear how your workouts at {gym_name} are going! Share a quick rating so we can keep improving.",
  },
  {
    id: "trainers",
    label: "Trainers & Coaching",
    title: "Coaching & Trainer Feedback",
    category: "trainers",
    message:
      "Hi {first_name}, how has your coaching and floor guidance been lately? Tap the link below to share quick feedback.",
  },
  {
    id: "classes",
    label: "Group Classes",
    title: "Group Class Session Rating",
    category: "classes",
    message:
      "Hi {first_name}, thanks for joining our group sessions! Let us know what you enjoyed and what we can improve.",
  },
  {
    id: "facility",
    label: "Facility & Equipment",
    title: "Facility & Equipment Review",
    category: "facility",
    message:
      "Hi {first_name}, we're reviewing our equipment and cleanliness standards at {gym_name}. Mind sharing a quick 1-minute rating?",
  },
];

const AUDIENCE_LABELS: Record<FeedbackAudienceType, string> = {
  single: "Single Member",
  multiple: "Selected Members",
  active: "All Active Members",
  all: "All Members",
};

const CHANNEL_LABELS: Record<FeedbackChannel, string> = {
  link: "Portal Link",
  whatsapp: "WhatsApp",
  chat: "In-Gym Chat",
  app_notification: "App Alert",
};

function getOrigin(): string {
  if (typeof window !== "undefined") return window.location.origin;
  return "";
}

function portalFeedbackUrl(token: string): string {
  const origin = getOrigin();
  return `${origin}/portal/feedback?token=${encodeURIComponent(token)}`;
}

export default function MemberFeedbackPage() {
  const roleData = useRole();
  const { toast, show } = useToast();

  const [orgName, setOrgName] = useState("Our Gym");
  const [feedbackList, setFeedbackList] = useState<FeedbackEntry[]>([]);
  const [requests, setRequests] = useState<FeedbackRequest[]>([]);
  const [members, setMembers] = useState<MemberOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<"responses" | "requests">("responses");

  // Log Feedback Modal State
  const [logOpen, setLogOpen] = useState(false);
  const [selectedMemberId, setSelectedMemberId] = useState("");
  const [rating, setRating] = useState(5);
  const [category, setCategory] = useState<FeedbackCategory>("facility");
  const [comments, setComments] = useState("");
  const [status, setStatus] = useState<FeedbackStatus>("open");
  const [savingLog, setSavingLog] = useState(false);

  // Seek Feedback Modal State
  const [seekOpen, setSeekOpen] = useState(false);
  const [audienceType, setAudienceType] = useState<FeedbackAudienceType>("single");
  const [singleRecipientId, setSingleRecipientId] = useState("");
  const [selectedMemberIds, setSelectedMemberIds] = useState<string[]>([]);
  const [memberPickerQuery, setMemberPickerQuery] = useState("");
  const [memberPickerOnlyActive, setMemberPickerOnlyActive] = useState(false);
  const [reqTitle, setReqTitle] = useState(QUICK_PRESETS[0].title);
  const [reqCategory, setReqCategory] = useState<FeedbackCategory>(QUICK_PRESETS[0].category);
  const [reqMessage, setReqMessage] = useState(QUICK_PRESETS[0].message);
  const [sendChat, setSendChat] = useState(true);
  const [sendWhatsappLog, setSendWhatsappLog] = useState(true);
  const [sendAppAlert, setSendAppAlert] = useState(false);
  const [sendingRequest, setSendingRequest] = useState(false);

  // Request Detail & Delete State
  const [activeRequestId, setActiveRequestId] = useState<string | null>(null);
  const [recipientFilter, setRecipientFilter] = useState<"all" | "pending" | "submitted">("all");
  const [recipientSearch, setRecipientSearch] = useState("");
  const [copiedToken, setCopiedToken] = useState<string | null>(null);
  const [deleteConfirmId, setDeleteConfirmId] = useState<string | null>(null);

  // Reply / Resolution Note State
  const [editingNoteId, setEditingNoteId] = useState<string | null>(null);
  const [noteDraft, setNoteDraft] = useState("");
  const [notifyChatOnNote, setNotifyChatOnNote] = useState(true);
  const [savingNote, setSavingNote] = useState(false);

  // Responses Filters
  const [searchQuery, setSearchQuery] = useState("");
  const [ratingFilter, setRatingFilter] = useState<string>("all");
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [categoryFilter, setCategoryFilter] = useState<string>("all");

  // Requests Filters
  const [requestSearch, setRequestSearch] = useState("");
  const [requestAudienceFilter, setRequestAudienceFilter] = useState<"any" | FeedbackAudienceType>("any");

  const loadFeedback = useCallback(
    async (silent = false) => {
      if (!roleData.org_id) return;
      if (!silent) setLoading(true);
      try {
        const res = await fetch("/api/feedback", { cache: "no-store" });
        const data = await res.json().catch(() => null);
        if (!res.ok || !data?.ok) {
          throw new Error(data?.error || "Failed to load feedback data");
        }
        if (typeof data.orgName === "string" && data.orgName.trim()) {
          setOrgName(data.orgName.trim());
        }
        if (Array.isArray(data.members)) {
          setMembers(data.members as MemberOption[]);
        }
        setFeedbackList(Array.isArray(data.feedbackList) ? (data.feedbackList as FeedbackEntry[]) : []);
        setRequests(Array.isArray(data.requests) ? (data.requests as FeedbackRequest[]) : []);
      } catch (err) {
        console.error("Error loading feedback:", err);
        if (!silent) show("Failed to load feedback data", "error");
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [roleData.org_id, show]
  );

  useEffect(() => {
    const t = setTimeout(() => {
      void loadFeedback(false);
    }, 0);
    return () => clearTimeout(t);
  }, [loadFeedback]);

  useEffect(() => {
    if (!roleData.org_id) return;
    const supabase = createClient();
    const channel = supabase
      .channel(`feedback-sync-${roleData.org_id}`)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "ps_layout_prefs",
          filter: `org_id=eq.${roleData.org_id}`,
        },
        (payload) => {
          const scope = (payload.new as { scope?: string } | null)?.scope;
          if (!scope || scope === "member_feedback" || scope === "feedback_requests") {
            loadFeedback(true);
          }
        }
      )
      .subscribe();

    const interval = setInterval(() => loadFeedback(true), 6000);
    const onFocus = () => loadFeedback(true);
    window.addEventListener("focus", onFocus);
    return () => {
      clearInterval(interval);
      window.removeEventListener("focus", onFocus);
      supabase.removeChannel(channel);
    };
  }, [roleData.org_id, loadFeedback]);

  async function refreshAll() {
    await loadFeedback(false);
    show("Feedback synced", "success");
  }

  // Members filtered for Seek Feedback picker
  const pickerMembers = useMemo(() => {
    const q = memberPickerQuery.trim().toLowerCase();
    return members.filter((m) => {
      if (memberPickerOnlyActive && m.status !== "active") return false;
      if (!q) return true;
      return (
        m.full_name.toLowerCase().includes(q) ||
        (m.phone && m.phone.toLowerCase().includes(q)) ||
        (m.whatsapp_number && m.whatsapp_number.toLowerCase().includes(q))
      );
    });
  }, [members, memberPickerQuery, memberPickerOnlyActive]);

  const activeMembers = useMemo(
    () => members.filter((m) => m.status === "active"),
    [members]
  );

  const memberPhotoById = useMemo(() => {
    const map = new Map<string, string | null>();
    for (const m of members) map.set(m.id, m.photo_url ?? null);
    return map;
  }, [members]);

  const resolvedTargets = useMemo<MemberOption[]>(() => {
    if (audienceType === "single") {
      const m = members.find((item) => item.id === singleRecipientId);
      return m ? [m] : [];
    }
    if (audienceType === "multiple") {
      const set = new Set(selectedMemberIds);
      return members.filter((item) => set.has(item.id));
    }
    if (audienceType === "active") {
      return activeMembers;
    }
    return members;
  }, [audienceType, members, singleRecipientId, selectedMemberIds, activeMembers]);

  // Save new manually logged feedback
  const handleSaveFeedback = async () => {
    if (!roleData.org_id) return;
    const targetMember = members.find((m) => m.id === selectedMemberId);
    if (!targetMember) {
      show("Please choose a member", "error");
      return;
    }
    if (!comments.trim()) {
      show("Please enter feedback comments", "error");
      return;
    }

    setSavingLog(true);
    try {
      const res = await fetch("/api/feedback", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "log_feedback",
          memberId: targetMember.id,
          rating,
          category,
          comments: comments.trim(),
          status,
        }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.ok) {
        throw new Error(data?.error || "Failed to save feedback");
      }

      if (Array.isArray(data.feedbackList)) {
        setFeedbackList(data.feedbackList as FeedbackEntry[]);
      }
      setLogOpen(false);
      setSelectedMemberId("");
      setComments("");
      setRating(5);
      show("Member feedback recorded", "success");
    } catch (err) {
      console.error("Error saving feedback:", err);
      show("Failed to save feedback", "error");
    } finally {
      setSavingLog(false);
    }
  };

  // Toggle Status (Open / Under Review / Resolved) & Optional Resolution Note
  const handleUpdateStatus = async (
    id: string,
    newStatus: FeedbackStatus,
    options?: { resolutionNote?: string; notifyChat?: boolean }
  ) => {
    if (!roleData.org_id) return;

    const prevList = feedbackList;
    const updated = feedbackList.map((item) =>
      item.id === id
        ? {
            ...item,
            status: newStatus,
            resolved_at: newStatus === "resolved" ? new Date().toISOString() : undefined,
            ...(options?.resolutionNote !== undefined
              ? { resolution_note: options.resolutionNote.trim() || undefined }
              : {}),
          }
        : item
    );

    setFeedbackList(updated);
    try {
      const res = await fetch("/api/feedback", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "update_status",
          id,
          status: newStatus,
          ...(options?.resolutionNote !== undefined
            ? { resolutionNote: options.resolutionNote }
            : {}),
          ...(options?.notifyChat ? { notifyChat: true } : {}),
        }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.ok) {
        throw new Error(data?.error || "Failed to update status");
      }
      if (Array.isArray(data.feedbackList)) {
        setFeedbackList(data.feedbackList as FeedbackEntry[]);
      }
      show(
        options?.resolutionNote !== undefined
          ? "Gym note saved & synced to member app"
          : `Feedback marked as ${newStatus.replace("_", " ")}`,
        "success"
      );
      return true;
    } catch (err) {
      console.error("Error updating feedback status:", err);
      setFeedbackList(prevList);
      show("Failed to update status", "error");
      return false;
    }
  };

  const handleSaveNote = async (entry: FeedbackEntry, nextStatus: FeedbackStatus) => {
    setSavingNote(true);
    const okSaved = await handleUpdateStatus(entry.id, nextStatus, {
      resolutionNote: noteDraft,
      notifyChat: notifyChatOnNote && Boolean(noteDraft.trim()),
    });
    setSavingNote(false);
    if (okSaved) {
      setEditingNoteId(null);
      setNoteDraft("");
    }
  };

  // Send feedback request to 1, multiple, active, or all members
  const handleSendFeedbackRequest = async (openSingleWhatsApp = false) => {
    if (!roleData.org_id) return;
    if (resolvedTargets.length === 0) {
      show(
        audienceType === "single"
          ? "Please select a member"
          : audienceType === "multiple"
            ? "Please select at least one member"
            : "No matching members found in your gym",
        "error"
      );
      return;
    }
    if (!reqTitle.trim()) {
      show("Please enter a request title", "error");
      return;
    }
    if (!reqMessage.trim()) {
      show("Please enter a message for your members", "error");
      return;
    }

    setSendingRequest(true);
    try {
      const res = await fetch("/api/feedback", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "create_request",
          title: reqTitle.trim(),
          message: reqMessage.trim(),
          category: reqCategory,
          audienceType,
          memberIds: resolvedTargets.map((m) => m.id),
          sendChat,
          sendWhatsappLog,
          sendAppAlert,
          origin: getOrigin(),
        }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.ok || !data?.request) {
        throw new Error(data?.error || "Failed to create feedback request");
      }

      const newRequest = data.request as FeedbackRequest;
      const updatedRequests = Array.isArray(data.requests)
        ? (data.requests as FeedbackRequest[])
        : [newRequest, ...requests];

      setRequests(updatedRequests);
      setSeekOpen(false);
      setActiveTab("requests");
      setActiveRequestId(newRequest.id);
      setRecipientFilter("all");
      setRecipientSearch("");

      const recipients = newRequest.recipients || [];
      if (openSingleWhatsApp && recipients.length === 1) {
        const target = recipients[0];
        const href = formatWhatsAppHref(
          target.whatsapp_number || target.phone,
          buildFeedbackMessage(
            newRequest.message,
            target.member_name,
            portalFeedbackUrl(target.token),
            orgName
          )
        );
        if (href) window.open(href, "_blank", "noopener,noreferrer");
      }

      const chatCount = Number(data.chatCount) || 0;
      const chatNote = chatCount > 0 ? ` (${chatCount} sent to in-gym chat)` : "";
      show(
        `Feedback request created for ${recipients.length} member${recipients.length > 1 ? "s" : ""}${chatNote}`,
        "success"
      );
    } catch (err) {
      console.error("Error sending feedback request:", err);
      show("Failed to create feedback request", "error");
    } finally {
      setSendingRequest(false);
    }
  };

  const handleCopyLink = async (token: string) => {
    const url = portalFeedbackUrl(token);
    try {
      await navigator.clipboard.writeText(url);
      setCopiedToken(token);
      setTimeout(() => setCopiedToken((curr) => (curr === token ? null : curr)), 2000);
      show("Feedback link copied to clipboard", "success");
    } catch {
      show("Could not copy link", "error");
    }
  };

  const handleRemindPendingInChat = async (req: FeedbackRequest) => {
    const pendingRecipients = req.recipients.filter((r) => r.status === "pending");
    if (pendingRecipients.length === 0) {
      show("All recipients have already responded", "success");
      return;
    }

    try {
      const res = await fetch("/api/feedback", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "remind_pending",
          requestId: req.id,
          origin: getOrigin(),
        }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.ok) {
        throw new Error(data?.error || "Failed to send reminder");
      }

      if (Array.isArray(data.requests)) {
        setRequests(data.requests as FeedbackRequest[]);
      }
      const count = Number(data.chatCount) || 0;
      show(
        count > 0
          ? `Sent reminder to ${count} pending member${count > 1 ? "s" : ""} via chat`
          : "Updated reminder timestamp; copy or open WhatsApp for pending members",
        "success"
      );
    } catch {
      show("Failed to send reminder", "error");
    }
  };

  const handleDeleteRequest = async (id: string) => {
    if (!roleData.org_id) return;
    const prev = requests;
    const updated = requests.filter((r) => r.id !== id);
    setRequests(updated);
    if (activeRequestId === id) setActiveRequestId(null);
    setDeleteConfirmId(null);

    try {
      const res = await fetch("/api/feedback", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "delete_request", requestId: id }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.ok) {
        throw new Error(data?.error || "Failed to remove request");
      }
      if (Array.isArray(data.requests)) {
        setRequests(data.requests as FeedbackRequest[]);
      }
      show("Feedback request removed", "success");
    } catch {
      setRequests(prev);
      show("Failed to remove request", "error");
    }
  };

  // Open Seek Modal pre-configured
  const openSeekModal = (mode: FeedbackAudienceType = "single") => {
    setAudienceType(mode);
    setMemberPickerQuery("");
    setSeekOpen(true);
  };

  // Toggle member in multiple selection
  const toggleMultiMember = (id: string) => {
    setSelectedMemberIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const selectAllFiltered = () => {
    setSelectedMemberIds((prev) => {
      const set = new Set(prev);
      pickerMembers.forEach((m) => set.add(m.id));
      return Array.from(set);
    });
  };

  // Calculated Metrics
  const metrics = useMemo(() => {
    const totalPendingReplies = requests.reduce(
      (sum, req) => sum + req.recipients.filter((r) => r.status === "pending").length,
      0
    );

    if (feedbackList.length === 0) {
      return {
        avgRating: null as number | null,
        total: 0,
        satisfactionPct: null as number | null,
        pendingFollowUps: 0,
        pendingReplies: totalPendingReplies,
      };
    }

    const sum = feedbackList.reduce((acc, f) => acc + f.rating, 0);
    const avg = Number((sum / feedbackList.length).toFixed(1));
    const positive = feedbackList.filter((f) => f.rating >= 4).length;
    const satPct = Math.round((positive / feedbackList.length) * 100);
    const pendingFollowUps = feedbackList.filter((f) => f.status !== "resolved").length;

    return {
      avgRating: avg,
      total: feedbackList.length,
      satisfactionPct: satPct,
      pendingFollowUps,
      pendingReplies: totalPendingReplies,
    };
  }, [feedbackList, requests]);

  const filteredList = useMemo(() => {
    return feedbackList.filter((f) => {
      if (ratingFilter !== "all") {
        if (ratingFilter === "5" && f.rating !== 5) return false;
        if (ratingFilter === "4" && f.rating !== 4) return false;
        if (ratingFilter === "low" && f.rating > 3) return false;
      }
      if (statusFilter !== "all" && f.status !== statusFilter) return false;
      if (categoryFilter !== "all" && f.category !== categoryFilter) return false;
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        return (
          f.member_name.toLowerCase().includes(q) ||
          f.comments.toLowerCase().includes(q) ||
          FEEDBACK_CATEGORIES[f.category]?.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [feedbackList, ratingFilter, statusFilter, categoryFilter, searchQuery]);

  const filteredRequests = useMemo(() => {
    const q = requestSearch.trim().toLowerCase();
    return requests.filter((req) => {
      if (requestAudienceFilter !== "any" && req.audience_type !== requestAudienceFilter) {
        return false;
      }
      if (!q) return true;
      return (
        req.title.toLowerCase().includes(q) ||
        req.message.toLowerCase().includes(q) ||
        FEEDBACK_CATEGORIES[req.category]?.toLowerCase().includes(q) ||
        req.recipients.some((r) => r.member_name.toLowerCase().includes(q))
      );
    });
  }, [requests, requestSearch, requestAudienceFilter]);

  const activeRequest = useMemo(
    () => requests.find((r) => r.id === activeRequestId) || null,
    [requests, activeRequestId]
  );

  const visibleRecipients = useMemo(() => {
    if (!activeRequest) return [];
    const q = recipientSearch.trim().toLowerCase();
    return activeRequest.recipients.filter((r) => {
      if (recipientFilter !== "all" && r.status !== recipientFilter) return false;
      if (!q) return true;
      return (
        r.member_name.toLowerCase().includes(q) ||
        (r.phone && r.phone.toLowerCase().includes(q)) ||
        (r.whatsapp_number && r.whatsapp_number.toLowerCase().includes(q))
      );
    });
  }, [activeRequest, recipientFilter, recipientSearch]);

  const singleSelectedMember = useMemo(
    () => members.find((m) => m.id === singleRecipientId) || null,
    [members, singleRecipientId]
  );

  return (
    <div className="ps-page db" style={{ padding: "24px 18px 64px", maxWidth: 1680, margin: "0 auto" }}>
      <DesignStyles />

      {/* Header */}
      <header className="db-header" style={{ alignItems: "center", marginBottom: 20 }}>
        <div style={{ minWidth: 0 }}>
          <h1
            style={{
              fontSize: 24,
              fontWeight: 700,
              color: "var(--text-primary)",
              letterSpacing: "-0.025em",
              margin: 0,
            }}
          >
            Member Feedback & Reviews
          </h1>
          <p style={{ fontSize: 13.5, color: "var(--text-secondary)", margin: "4px 0 0" }}>
            Seek feedback from one member or broadcast requests to selected or all members, and track responses.
          </p>
        </div>

        <div className="db-header-actions" style={{ flexWrap: "wrap" }}>
          <button
            type="button"
            className="ps-btn ps-btn--secondary"
            onClick={refreshAll}
            disabled={loading}
            title="Refresh feedback responses"
          >
            <RefreshCw size={15} className={loading ? "ps-spin" : ""} />
            <span>Refresh</span>
          </button>
          <button
            type="button"
            className="ps-btn ps-btn--secondary"
            onClick={() => setLogOpen(true)}
          >
            <Plus size={15} />
            <span>Log Feedback</span>
          </button>
          <button
            type="button"
            className="ps-btn ps-btn--primary"
            onClick={() => openSeekModal("single")}
          >
            <Send size={15} />
            <span>Seek Feedback</span>
          </button>
        </div>
      </header>

      {/* KPI Cards */}
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))",
          gap: 14,
          marginBottom: 20,
        }}
      >
        <div
          style={{
            background: "var(--surface)",
            border: "1px solid var(--border)",
            borderRadius: 14,
            padding: "16px 18px",
          }}
        >
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
            <span style={{ fontSize: 12.5, fontWeight: 600, color: "var(--text-secondary)" }}>Average Gym Rating</span>
            <div
              style={{
                width: 30,
                height: 30,
                borderRadius: 8,
                background: "var(--amber-dim)",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                color: "var(--amber)",
              }}
            >
              <Star size={15} fill="currentColor" />
            </div>
          </div>
          <div style={{ fontSize: 26, fontWeight: 700, color: "var(--text-primary)", fontVariantNumeric: "tabular-nums" }}>
            {loading ? <Skeleton w={64} h={30} r={8} /> : metrics.avgRating ? `${metrics.avgRating} / 5.0` : "—"}
          </div>
          <div style={{ fontSize: 12, color: "var(--text-tertiary)", marginTop: 4 }}>
            {metrics.total > 0
              ? `Based on ${metrics.total} review${metrics.total > 1 ? "s" : ""}`
              : "No reviews recorded yet"}
          </div>
        </div>

        <div
          style={{
            background: "var(--surface)",
            border: "1px solid var(--border)",
            borderRadius: 14,
            padding: "16px 18px",
          }}
        >
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
            <span style={{ fontSize: 12.5, fontWeight: 600, color: "var(--text-secondary)" }}>Total Responses</span>
            <div
              style={{
                width: 30,
                height: 30,
                borderRadius: 8,
                background: "var(--accent-dim)",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                color: "var(--accent)",
              }}
            >
              <MessageSquareHeart size={15} />
            </div>
          </div>
          <div style={{ fontSize: 26, fontWeight: 700, color: "var(--text-primary)", fontVariantNumeric: "tabular-nums" }}>
            {loading ? <Skeleton w={48} h={30} r={8} /> : metrics.total}
          </div>
          <div style={{ fontSize: 12, color: "var(--text-tertiary)", marginTop: 4 }}>
            {metrics.pendingReplies > 0
              ? `${metrics.pendingReplies} requested awaiting reply`
              : "Direct & requested reviews"}
          </div>
        </div>

        <div
          style={{
            background: "var(--surface)",
            border: "1px solid var(--border)",
            borderRadius: 14,
            padding: "16px 18px",
          }}
        >
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
            <span style={{ fontSize: 12.5, fontWeight: 600, color: "var(--text-secondary)" }}>Member Satisfaction</span>
            <div
              style={{
                width: 30,
                height: 30,
                borderRadius: 8,
                background: "var(--green-dim)",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                color: "var(--green)",
              }}
            >
              <ThumbsUp size={15} />
            </div>
          </div>
          <div style={{ fontSize: 26, fontWeight: 700, color: "var(--text-primary)", fontVariantNumeric: "tabular-nums" }}>
            {loading ? <Skeleton w={52} h={30} r={8} /> : metrics.satisfactionPct !== null ? `${metrics.satisfactionPct}%` : "—"}
          </div>
          <div style={{ fontSize: 12, color: "var(--text-tertiary)", marginTop: 4 }}>
            Rated 4 or 5 stars
          </div>
        </div>

        <div
          style={{
            background: "var(--surface)",
            border: "1px solid var(--border)",
            borderRadius: 14,
            padding: "16px 18px",
          }}
        >
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
            <span style={{ fontSize: 12.5, fontWeight: 600, color: "var(--text-secondary)" }}>Open Follow-ups</span>
            <div
              style={{
                width: 30,
                height: 30,
                borderRadius: 8,
                background: "var(--red-dim)",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                color: "var(--red)",
              }}
            >
              <Clock size={15} />
            </div>
          </div>
          <div style={{ fontSize: 26, fontWeight: 700, color: "var(--text-primary)", fontVariantNumeric: "tabular-nums" }}>
            {loading ? <Skeleton w={48} h={30} r={8} /> : metrics.pendingFollowUps}
          </div>
          <div style={{ fontSize: 12, color: "var(--text-tertiary)", marginTop: 4 }}>
            Pending staff resolution
          </div>
        </div>
      </div>

      {/* View Switcher Tabs */}
      <div
        role="tablist"
        aria-label="Feedback views"
        style={{
          display: "inline-flex",
          gap: 6,
          padding: 4,
          borderRadius: 12,
          background: "var(--surface-2)",
          border: "1px solid var(--border)",
          marginBottom: 16,
        }}
      >
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "responses"}
          onClick={() => setActiveTab("responses")}
          style={{
            height: 34,
            padding: "0 14px",
            borderRadius: 9,
            border: "none",
            fontSize: 13,
            fontWeight: 600,
            cursor: "pointer",
            display: "inline-flex",
            alignItems: "center",
            gap: 8,
            background: activeTab === "responses" ? "var(--surface)" : "transparent",
            color: activeTab === "responses" ? "var(--text-primary)" : "var(--text-secondary)",
            boxShadow: activeTab === "responses" ? "var(--shadow-sm)" : "none",
          }}
        >
          <MessageSquareHeart size={14} />
          <span>Feedback Responses</span>
          <span
            style={{
              fontSize: 11,
              fontWeight: 700,
              padding: "1px 7px",
              borderRadius: 999,
              background: "var(--surface-3)",
              color: "var(--text-secondary)",
            }}
          >
            {feedbackList.length}
          </span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "requests"}
          onClick={() => setActiveTab("requests")}
          style={{
            height: 34,
            padding: "0 14px",
            borderRadius: 9,
            border: "none",
            fontSize: 13,
            fontWeight: 600,
            cursor: "pointer",
            display: "inline-flex",
            alignItems: "center",
            gap: 8,
            background: activeTab === "requests" ? "var(--surface)" : "transparent",
            color: activeTab === "requests" ? "var(--text-primary)" : "var(--text-secondary)",
            boxShadow: activeTab === "requests" ? "var(--shadow-sm)" : "none",
          }}
        >
          <Send size={14} />
          <span>Feedback Requests</span>
          <span
            style={{
              fontSize: 11,
              fontWeight: 700,
              padding: "1px 7px",
              borderRadius: 999,
              background: metrics.pendingReplies > 0 ? "var(--accent-dim)" : "var(--surface-3)",
              color: metrics.pendingReplies > 0 ? "var(--accent)" : "var(--text-secondary)",
            }}
          >
            {requests.length}
          </span>
        </button>
      </div>

      {/* Main Content Card */}
      {activeTab === "responses" ? (
        <div
          style={{
            background: "var(--surface)",
            border: "1px solid var(--border)",
            borderRadius: 14,
            overflow: "hidden",
          }}
        >
          {/* Filter Bar */}
          <div
            style={{
              padding: "14px 18px",
              borderBottom: "1px solid var(--border)",
              display: "flex",
              gap: 12,
              alignItems: "center",
              flexWrap: "wrap",
              justifyContent: "space-between",
            }}
          >
            <div style={{ position: "relative", width: "100%", maxWidth: 340 }}>
              <Search
                size={15}
                style={{
                  position: "absolute",
                  left: 12,
                  top: "50%",
                  transform: "translateY(-50%)",
                  color: "var(--text-tertiary)",
                }}
              />
              <input
                type="text"
                placeholder="Search member, comments, or category..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                style={{
                  width: "100%",
                  height: 36,
                  padding: "0 12px 0 34px",
                  borderRadius: 9,
                  border: "1px solid var(--border)",
                  background: "var(--surface-2)",
                  fontSize: 13,
                  color: "var(--text-primary)",
                  outline: "none",
                }}
              />
            </div>

            <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
              <select
                value={ratingFilter}
                onChange={(e) => setRatingFilter(e.target.value)}
                aria-label="Filter by rating"
                style={{
                  height: 36,
                  padding: "0 10px",
                  borderRadius: 9,
                  border: "1px solid var(--border)",
                  background: "var(--surface-2)",
                  fontSize: 12.5,
                  color: "var(--text-secondary)",
                  outline: "none",
                }}
              >
                <option value="all">All Ratings</option>
                <option value="5">5 Stars only</option>
                <option value="4">4 Stars only</option>
                <option value="low">1-3 Stars (Attention)</option>
              </select>

              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                aria-label="Filter by status"
                style={{
                  height: 36,
                  padding: "0 10px",
                  borderRadius: 9,
                  border: "1px solid var(--border)",
                  background: "var(--surface-2)",
                  fontSize: 12.5,
                  color: "var(--text-secondary)",
                  outline: "none",
                }}
              >
                <option value="all">All Statuses</option>
                <option value="open">Open</option>
                <option value="under_review">Under Review</option>
                <option value="resolved">Resolved</option>
              </select>

              <select
                value={categoryFilter}
                onChange={(e) => setCategoryFilter(e.target.value)}
                aria-label="Filter by category"
                style={{
                  height: 36,
                  padding: "0 10px",
                  borderRadius: 9,
                  border: "1px solid var(--border)",
                  background: "var(--surface-2)",
                  fontSize: 12.5,
                  color: "var(--text-secondary)",
                  outline: "none",
                }}
              >
                <option value="all">All Categories</option>
                {Object.entries(FEEDBACK_CATEGORIES).map(([catKey, label]) => (
                  <option key={catKey} value={catKey}>
                    {label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {loading ? (
            <div style={{ padding: 20, display: "flex", flexDirection: "column", gap: 12 }}>
              <Skeleton w="100%" h={72} r={10} />
              <Skeleton w="100%" h={72} r={10} />
              <Skeleton w="100%" h={72} r={10} />
            </div>
          ) : filteredList.length === 0 ? (
            <div style={{ padding: "56px 20px", textAlign: "center" }}>
              <div
                style={{
                  width: 48,
                  height: 48,
                  borderRadius: 12,
                  background: "var(--accent-dim)",
                  color: "var(--accent)",
                  display: "inline-flex",
                  alignItems: "center",
                  justifyContent: "center",
                  marginBottom: 14,
                }}
              >
                <MessageSquareHeart size={22} />
              </div>
              <h3 style={{ fontSize: 16, fontWeight: 700, color: "var(--text-primary)", margin: "0 0 6px" }}>
                {feedbackList.length === 0 ? "No member feedback yet" : "No feedback matches your filters"}
              </h3>
              <p style={{ fontSize: 13.5, color: "var(--text-secondary)", maxWidth: 440, margin: "0 auto 18px" }}>
                {feedbackList.length === 0
                  ? "Request feedback from a single member, select specific members, or send to your entire gym."
                  : "Try clearing or adjusting your search query and filters."}
              </p>
              <div style={{ display: "inline-flex", gap: 8, flexWrap: "wrap", justifyContent: "center" }}>
                <button
                  type="button"
                  className="ps-btn ps-btn--primary"
                  onClick={() => openSeekModal("single")}
                >
                  <Send size={15} />
                  <span>Seek Feedback</span>
                </button>
                <button
                  type="button"
                  className="ps-btn ps-btn--secondary"
                  onClick={() => setLogOpen(true)}
                >
                  <Plus size={15} />
                  <span>Log In-Person</span>
                </button>
              </div>
            </div>
          ) : (
            <div style={{ padding: 18, display: "flex", flexDirection: "column", gap: 12 }}>
              {filteredList.map((entry) => (
                <div
                  key={entry.id}
                  style={{
                    border: "1px solid var(--border)",
                    borderRadius: 12,
                    padding: "16px 18px",
                    background: "var(--surface)",
                  }}
                >
                  <div
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "flex-start",
                      gap: 12,
                      marginBottom: 8,
                      flexWrap: "wrap",
                    }}
                  >
                    <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                      <Avatar name={entry.member_name} src={memberPhotoById.get(entry.member_id)} size={34} />
                      <div>
                        <Link
                          href={`/dashboard/members/${entry.member_id}`}
                          style={{
                            fontSize: 14,
                            fontWeight: 700,
                            color: "var(--text-primary)",
                            textDecoration: "none",
                          }}
                        >
                          {entry.member_name}
                        </Link>
                        <div style={{ fontSize: 12, color: "var(--text-tertiary)", display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                          <span>
                            {new Date(entry.created_at).toLocaleString("en-IN", {
                              month: "short",
                              day: "numeric",
                              hour: "2-digit",
                              minute: "2-digit",
                            })}
                          </span>
                          <span>·</span>
                          <span>
                            {entry.source === "member_app"
                              ? "Submitted via app"
                              : entry.source === "member_request"
                                ? "Submitted via link"
                                : "Logged by staff"}
                          </span>
                        </div>
                      </div>
                    </div>

                    <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                      <div style={{ display: "flex", gap: 2 }}>
                        {[1, 2, 3, 4, 5].map((s) => (
                          <Star
                            key={s}
                            size={14}
                            fill={s <= entry.rating ? "var(--amber-fill)" : "none"}
                            color={s <= entry.rating ? "var(--amber-fill)" : "var(--text-tertiary)"}
                          />
                        ))}
                      </div>

                      <span
                        style={{
                          fontSize: 11.5,
                          fontWeight: 600,
                          padding: "3px 9px",
                          borderRadius: 6,
                          background: "var(--surface-2)",
                          color: "var(--text-secondary)",
                        }}
                      >
                        {FEEDBACK_CATEGORIES[entry.category]}
                      </span>

                      <span
                        style={{
                          fontSize: 11.5,
                          fontWeight: 600,
                          padding: "3px 9px",
                          borderRadius: 6,
                          background:
                            entry.status === "resolved"
                              ? "var(--green-dim)"
                              : entry.status === "under_review"
                                ? "var(--accent-dim)"
                                : "var(--red-dim)",
                          color:
                            entry.status === "resolved"
                              ? "var(--green)"
                              : entry.status === "under_review"
                                ? "var(--accent)"
                                : "var(--red)",
                          textTransform: "capitalize",
                        }}
                      >
                        {entry.status.replace("_", " ")}
                      </span>
                    </div>
                  </div>

                  <p style={{ fontSize: 13.5, color: "var(--text-secondary)", margin: "0 0 12px", lineHeight: 1.55 }}>
                    &ldquo;{entry.comments}&rdquo;
                  </p>

                  {entry.resolution_note && editingNoteId !== entry.id && (
                    <div
                      style={{
                        marginBottom: 12,
                        padding: "9px 12px",
                        borderRadius: 9,
                        background: "var(--surface-2)",
                        border: "1px solid var(--border)",
                        fontSize: 12.5,
                        color: "var(--text-primary)",
                      }}
                    >
                      <span style={{ fontWeight: 700, color: "var(--text-secondary)", marginRight: 6 }}>
                        Gym Note (synced to app):
                      </span>
                      <span>{entry.resolution_note}</span>
                    </div>
                  )}

                  {editingNoteId === entry.id && (
                    <div
                      style={{
                        marginBottom: 12,
                        padding: 12,
                        borderRadius: 10,
                        background: "var(--surface-2)",
                        border: "1px solid var(--border)",
                        display: "flex",
                        flexDirection: "column",
                        gap: 8,
                      }}
                    >
                      <textarea
                        rows={2}
                        placeholder="Write a reply or resolution note visible in the member's app..."
                        value={noteDraft}
                        onChange={(e) => setNoteDraft(e.target.value)}
                        style={{
                          width: "100%",
                          padding: "8px 10px",
                          borderRadius: 8,
                          border: "1px solid var(--border)",
                          background: "var(--surface)",
                          color: "var(--text-primary)",
                          fontSize: 13,
                          lineHeight: 1.45,
                          outline: "none",
                          resize: "vertical",
                          boxSizing: "border-box",
                        }}
                      />
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                        <label style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12, color: "var(--text-secondary)", cursor: "pointer" }}>
                          <input
                            type="checkbox"
                            checked={notifyChatOnNote}
                            onChange={(e) => setNotifyChatOnNote(e.target.checked)}
                          />
                          <span>Also send reply in In-Gym Chat</span>
                        </label>
                        <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                          <button
                            type="button"
                            className="ps-btn ps-btn--secondary ps-btn--sm"
                            onClick={() => {
                              setEditingNoteId(null);
                              setNoteDraft("");
                            }}
                            disabled={savingNote}
                          >
                            Cancel
                          </button>
                          <button
                            type="button"
                            className="ps-btn ps-btn--secondary ps-btn--sm"
                            onClick={() => handleSaveNote(entry, entry.status)}
                            disabled={savingNote}
                          >
                            Save Note
                          </button>
                          {entry.status !== "resolved" && (
                            <button
                              type="button"
                              className="ps-btn ps-btn--primary ps-btn--sm"
                              onClick={() => handleSaveNote(entry, "resolved")}
                              disabled={savingNote}
                            >
                              <Check size={13} />
                              <span>Save &amp; Resolve</span>
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  )}

                  <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, flexWrap: "wrap" }}>
                    <button
                      type="button"
                      className="ps-btn ps-btn--secondary ps-btn--sm"
                      onClick={() => {
                        if (editingNoteId === entry.id) {
                          setEditingNoteId(null);
                          setNoteDraft("");
                        } else {
                          setEditingNoteId(entry.id);
                          setNoteDraft(entry.resolution_note || "");
                        }
                      }}
                    >
                      <MessageSquare size={13} />
                      <span>{entry.resolution_note ? "Edit Note" : "Reply / Note"}</span>
                    </button>
                    {entry.status === "open" && (
                      <button
                        type="button"
                        className="ps-btn ps-btn--secondary ps-btn--sm"
                        onClick={() => handleUpdateStatus(entry.id, "under_review")}
                      >
                        <Clock size={13} />
                        <span>Mark Under Review</span>
                      </button>
                    )}
                    {entry.status !== "resolved" ? (
                      <button
                        type="button"
                        className="ps-btn ps-btn--secondary ps-btn--sm"
                        style={{ color: "var(--green)", borderColor: "var(--green)" }}
                        onClick={() => handleUpdateStatus(entry.id, "resolved")}
                      >
                        <Check size={13} />
                        <span>Mark Resolved</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        className="ps-btn ps-btn--secondary ps-btn--sm"
                        onClick={() => handleUpdateStatus(entry.id, "open")}
                      >
                        Reopen
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      ) : (
        <div
          style={{
            background: "var(--surface)",
            border: "1px solid var(--border)",
            borderRadius: 14,
            overflow: "hidden",
          }}
        >
          {/* Requests Toolbar */}
          <div
            style={{
              padding: "14px 18px",
              borderBottom: "1px solid var(--border)",
              display: "flex",
              gap: 12,
              alignItems: "center",
              flexWrap: "wrap",
              justifyContent: "space-between",
            }}
          >
            <div style={{ position: "relative", width: "100%", maxWidth: 340 }}>
              <Search
                size={15}
                style={{
                  position: "absolute",
                  left: 12,
                  top: "50%",
                  transform: "translateY(-50%)",
                  color: "var(--text-tertiary)",
                }}
              />
              <input
                type="text"
                placeholder="Search requests by title or recipient..."
                value={requestSearch}
                onChange={(e) => setRequestSearch(e.target.value)}
                style={{
                  width: "100%",
                  height: 36,
                  padding: "0 12px 0 34px",
                  borderRadius: 9,
                  border: "1px solid var(--border)",
                  background: "var(--surface-2)",
                  fontSize: 13,
                  color: "var(--text-primary)",
                  outline: "none",
                }}
              />
            </div>

            <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
              <select
                value={requestAudienceFilter}
                onChange={(e) => setRequestAudienceFilter(e.target.value as "any" | FeedbackAudienceType)}
                aria-label="Filter requests by audience"
                style={{
                  height: 36,
                  padding: "0 10px",
                  borderRadius: 9,
                  border: "1px solid var(--border)",
                  background: "var(--surface-2)",
                  fontSize: 12.5,
                  color: "var(--text-secondary)",
                  outline: "none",
                }}
              >
                <option value="any">All Target Types</option>
                <option value="single">Single Member</option>
                <option value="multiple">Multiple Selected</option>
                <option value="active">All Active Members</option>
                <option value="all">All Members</option>
              </select>

              <button
                type="button"
                className="ps-btn ps-btn--secondary ps-btn--sm"
                onClick={() => openSeekModal("multiple")}
              >
                <Users size={14} />
                <span>Ask Multiple</span>
              </button>
              <button
                type="button"
                className="ps-btn ps-btn--primary ps-btn--sm"
                onClick={() => openSeekModal("single")}
              >
                <User size={14} />
                <span>Ask Single User</span>
              </button>
            </div>
          </div>

          {loading ? (
            <div style={{ padding: 20, display: "flex", flexDirection: "column", gap: 12 }}>
              <Skeleton w="100%" h={82} r={10} />
              <Skeleton w="100%" h={82} r={10} />
            </div>
          ) : filteredRequests.length === 0 ? (
            <div style={{ padding: "56px 20px", textAlign: "center" }}>
              <div
                style={{
                  width: 48,
                  height: 48,
                  borderRadius: 12,
                  background: "var(--accent-dim)",
                  color: "var(--accent)",
                  display: "inline-flex",
                  alignItems: "center",
                  justifyContent: "center",
                  marginBottom: 14,
                }}
              >
                <Send size={22} />
              </div>
              <h3 style={{ fontSize: 16, fontWeight: 700, color: "var(--text-primary)", margin: "0 0 6px" }}>
                {requests.length === 0 ? "No feedback requests sent yet" : "No requests match your search"}
              </h3>
              <p style={{ fontSize: 13.5, color: "var(--text-secondary)", maxWidth: 460, margin: "0 auto 18px" }}>
                Send personalized feedback links to one member, hand-pick multiple members, or reach all active members at once.
              </p>
              <div style={{ display: "inline-flex", gap: 8, flexWrap: "wrap", justifyContent: "center" }}>
                <button
                  type="button"
                  className="ps-btn ps-btn--primary"
                  onClick={() => openSeekModal("single")}
                >
                  <User size={15} />
                  <span>Seek from Single Member</span>
                </button>
                <button
                  type="button"
                  className="ps-btn ps-btn--secondary"
                  onClick={() => openSeekModal("multiple")}
                >
                  <Users size={15} />
                  <span>Seek from Multiple / All</span>
                </button>
              </div>
            </div>
          ) : (
            <div style={{ padding: 18, display: "flex", flexDirection: "column", gap: 12 }}>
              {filteredRequests.map((req) => {
                const total = req.recipients.length;
                const submittedCount = req.recipients.filter((r) => r.status === "submitted").length;
                const pct = total > 0 ? Math.round((submittedCount / total) * 100) : 0;
                const singleRec = total === 1 ? req.recipients[0] : null;
                const singleWaHref = singleRec
                  ? formatWhatsAppHref(
                      singleRec.whatsapp_number || singleRec.phone,
                      buildFeedbackMessage(
                        req.message,
                        singleRec.member_name,
                        portalFeedbackUrl(singleRec.token),
                        orgName
                      )
                    )
                  : null;

                return (
                  <div
                    key={req.id}
                    style={{
                      border: "1px solid var(--border)",
                      borderRadius: 12,
                      padding: "16px 18px",
                      background: "var(--surface)",
                    }}
                  >
                    <div
                      style={{
                        display: "flex",
                        justifyContent: "space-between",
                        alignItems: "flex-start",
                        gap: 12,
                        flexWrap: "wrap",
                        marginBottom: 8,
                      }}
                    >
                      <div style={{ minWidth: 0, flex: "1 1 280px" }}>
                        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", marginBottom: 4 }}>
                          <h3 style={{ fontSize: 15, fontWeight: 700, color: "var(--text-primary)", margin: 0 }}>
                            {req.title}
                          </h3>
                          <span
                            style={{
                              fontSize: 11.5,
                              fontWeight: 600,
                              padding: "2px 8px",
                              borderRadius: 6,
                              background: "var(--accent-dim)",
                              color: "var(--accent)",
                            }}
                          >
                            {singleRec ? `1 User: ${singleRec.member_name}` : `${AUDIENCE_LABELS[req.audience_type]} (${total})`}
                          </span>
                          <span
                            style={{
                              fontSize: 11.5,
                              fontWeight: 600,
                              padding: "2px 8px",
                              borderRadius: 6,
                              background: "var(--surface-2)",
                              color: "var(--text-secondary)",
                            }}
                          >
                            {FEEDBACK_CATEGORIES[req.category]}
                          </span>
                        </div>
                        <p style={{ fontSize: 13, color: "var(--text-secondary)", margin: 0, lineHeight: 1.45 }}>
                          {req.message}
                        </p>
                      </div>

                      <div style={{ textAlign: "right", flexShrink: 0 }}>
                        <div style={{ fontSize: 13, fontWeight: 700, color: "var(--text-primary)" }}>
                          {submittedCount} / {total} responded
                        </div>
                        <div style={{ fontSize: 11.5, color: "var(--text-tertiary)", marginTop: 2 }}>
                          Sent {new Date(req.created_at).toLocaleDateString("en-IN", { month: "short", day: "numeric" })}
                        </div>
                      </div>
                    </div>

                    {/* Progress Bar */}
                    <div
                      style={{
                        height: 6,
                        borderRadius: 999,
                        background: "var(--surface-2)",
                        overflow: "hidden",
                        margin: "10px 0 12px",
                      }}
                    >
                      <div
                        style={{
                          width: `${pct}%`,
                          height: "100%",
                          background: pct === 100 ? "var(--green)" : "var(--accent)",
                          transition: "width 200ms ease",
                        }}
                      />
                    </div>

                    {/* Footer: Channels & Actions */}
                    <div
                      style={{
                        display: "flex",
                        justifyContent: "space-between",
                        alignItems: "center",
                        gap: 10,
                        flexWrap: "wrap",
                      }}
                    >
                      <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
                        {req.channels.map((ch) => (
                          <span
                            key={ch}
                            style={{
                              fontSize: 11,
                              fontWeight: 600,
                              padding: "2px 8px",
                              borderRadius: 6,
                              border: "1px solid var(--border)",
                              color: "var(--text-secondary)",
                              background: "var(--surface-2)",
                            }}
                          >
                            {CHANNEL_LABELS[ch]}
                          </span>
                        ))}
                      </div>

                      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
                        {singleRec && (
                          <button
                            type="button"
                            className="ps-btn ps-btn--secondary ps-btn--sm"
                            onClick={() => handleCopyLink(singleRec.token)}
                          >
                            {copiedToken === singleRec.token ? <Check size={13} /> : <Copy size={13} />}
                            <span>{copiedToken === singleRec.token ? "Copied" : "Copy Link"}</span>
                          </button>
                        )}
                        {singleWaHref && (
                          <a
                            href={singleWaHref}
                            target="_blank"
                            rel="noreferrer"
                            className="ps-btn ps-btn--secondary ps-btn--sm"
                            style={{ textDecoration: "none", color: "var(--green)", borderColor: "var(--green)" }}
                          >
                            <MessageSquare size={13} />
                            <span>WhatsApp</span>
                          </a>
                        )}
                        <button
                          type="button"
                          className="ps-btn ps-btn--secondary ps-btn--sm"
                          onClick={() => {
                            setActiveRequestId(req.id);
                            setRecipientFilter("all");
                            setRecipientSearch("");
                          }}
                        >
                          <Link2 size={13} />
                          <span>Recipients & Links ({total})</span>
                        </button>

                        {deleteConfirmId === req.id ? (
                          <div style={{ display: "inline-flex", gap: 4 }}>
                            <button
                              type="button"
                              className="ps-btn ps-btn--sm"
                              style={{ background: "var(--red)", color: "#fff", border: "none" }}
                              onClick={() => handleDeleteRequest(req.id)}
                            >
                              Confirm Delete
                            </button>
                            <button
                              type="button"
                              className="ps-btn ps-btn--secondary ps-btn--sm"
                              onClick={() => setDeleteConfirmId(null)}
                            >
                              Cancel
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            className="ps-btn ps-btn--secondary ps-btn--sm"
                            aria-label="Delete feedback request"
                            onClick={() => setDeleteConfirmId(req.id)}
                          >
                            <Trash2 size={13} />
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Sheet: Seek Feedback (Single, Selected Multiple, Active, or All Members) */}
      <Sheet
        open={seekOpen}
        onClose={() => setSeekOpen(false)}
        title="Seek Member Feedback"
        description="Send a unique feedback link to a single member, hand-picked multiple members, or everyone in your gym."
        width={620}
        footer={
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, width: "100%", flexWrap: "wrap" }}>
            <span style={{ fontSize: 12.5, color: "var(--text-secondary)", fontWeight: 600 }}>
              {resolvedTargets.length} recipient{resolvedTargets.length === 1 ? "" : "s"} selected
            </span>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <button
                type="button"
                className="ps-btn ps-btn--secondary"
                onClick={() => setSeekOpen(false)}
              >
                Cancel
              </button>
              {audienceType === "single" &&
                singleSelectedMember &&
                (singleSelectedMember.whatsapp_number || singleSelectedMember.phone) && (
                  <button
                    type="button"
                    className="ps-btn ps-btn--secondary"
                    style={{ color: "var(--green)", borderColor: "var(--green)" }}
                    disabled={sendingRequest}
                    onClick={() => handleSendFeedbackRequest(true)}
                  >
                    <MessageSquare size={15} />
                    <span>Send & Open WhatsApp</span>
                  </button>
                )}
              <button
                type="button"
                className="ps-btn ps-btn--primary"
                disabled={sendingRequest || resolvedTargets.length === 0}
                onClick={() => handleSendFeedbackRequest(false)}
              >
                {sendingRequest ? <RefreshCw size={15} className="ps-spin" /> : <Send size={15} />}
                <span>
                  {sendingRequest
                    ? "Sending..."
                    : resolvedTargets.length > 1
                      ? `Send to ${resolvedTargets.length} Members`
                      : "Send Feedback Request"}
                </span>
              </button>
            </div>
          </div>
        }
      >
        <div style={{ display: "flex", flexDirection: "column", gap: 18 }}>
          {/* Audience Mode */}
          <div>
            <label style={{ display: "block", fontSize: 12.5, fontWeight: 600, color: "var(--text-secondary)", marginBottom: 8 }}>
              Who do you want feedback from?
            </label>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(130px, 1fr))", gap: 8 }}>
              {(
                [
                  { id: "single", label: "Single Member", sub: "1 person", icon: User },
                  { id: "multiple", label: "Select Multiple", sub: `${selectedMemberIds.length} picked`, icon: Users },
                  { id: "active", label: "All Active", sub: `${activeMembers.length} members`, icon: CheckCircle2 },
                  { id: "all", label: "All Members", sub: `${members.length} total`, icon: Users },
                ] as const
              ).map((opt) => {
                const Icon = opt.icon;
                const isActive = audienceType === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setAudienceType(opt.id)}
                    style={{
                      textAlign: "left",
                      padding: "10px 12px",
                      borderRadius: 10,
                      border: isActive ? "1.5px solid var(--accent)" : "1px solid var(--border)",
                      background: isActive ? "var(--accent-dim)" : "var(--surface-2)",
                      color: "var(--text-primary)",
                      cursor: "pointer",
                      display: "flex",
                      flexDirection: "column",
                      gap: 2,
                    }}
                  >
                    <div style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12.5, fontWeight: 700, color: isActive ? "var(--accent)" : "var(--text-primary)" }}>
                      <Icon size={14} />
                      <span>{opt.label}</span>
                    </div>
                    <span style={{ fontSize: 11.5, color: "var(--text-secondary)" }}>{opt.sub}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Single Member Selector */}
          {audienceType === "single" && (
            <div>
              <label htmlFor="seek-single-member" style={{ display: "block", fontSize: 12.5, fontWeight: 600, color: "var(--text-secondary)", marginBottom: 6 }}>
                Select Member
              </label>
              <select
                id="seek-single-member"
                value={singleRecipientId}
                onChange={(e) => setSingleRecipientId(e.target.value)}
                style={{
                  width: "100%",
                  height: 38,
                  padding: "0 12px",
                  borderRadius: 10,
                  border: "1px solid var(--border)",
                  background: "var(--surface-2)",
                  fontSize: 13.5,
                  color: "var(--text-primary)",
                  outline: "none",
                }}
              >
                <option value="">-- Choose a member --</option>
                {members.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.full_name} {m.status === "active" ? "(Active)" : m.status ? `(${m.status})` : ""} — {m.whatsapp_number || m.phone || "No phone"}
                  </option>
                ))}
              </select>
            </div>
          )}

          {/* Multiple Members Multi-Select Checklist */}
          {audienceType === "multiple" && (
            <div
              style={{
                border: "1px solid var(--border)",
                borderRadius: 12,
                background: "var(--surface-2)",
                overflow: "hidden",
              }}
            >
              <div
                style={{
                  padding: "10px 12px",
                  borderBottom: "1px solid var(--border)",
                  display: "flex",
                  gap: 8,
                  alignItems: "center",
                  flexWrap: "wrap",
                }}
              >
                <div style={{ position: "relative", flex: "1 1 180px" }}>
                  <Search
                    size={14}
                    style={{
                      position: "absolute",
                      left: 10,
                      top: "50%",
                      transform: "translateY(-50%)",
                      color: "var(--text-tertiary)",
                    }}
                  />
                  <input
                    type="text"
                    placeholder="Filter members by name or phone..."
                    value={memberPickerQuery}
                    onChange={(e) => setMemberPickerQuery(e.target.value)}
                    style={{
                      width: "100%",
                      height: 32,
                      padding: "0 10px 0 30px",
                      borderRadius: 8,
                      border: "1px solid var(--border)",
                      background: "var(--surface)",
                      color: "var(--text-primary)",
                      fontSize: 12.5,
                      outline: "none",
                      boxSizing: "border-box",
                    }}
                  />
                </div>
                <label style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12, color: "var(--text-secondary)", cursor: "pointer" }}>
                  <input
                    type="checkbox"
                    checked={memberPickerOnlyActive}
                    onChange={(e) => setMemberPickerOnlyActive(e.target.checked)}
                  />
                  <span>Active only</span>
                </label>
                <button
                  type="button"
                  onClick={selectAllFiltered}
                  style={{
                    border: "none",
                    background: "none",
                    color: "var(--accent)",
                    fontSize: 12,
                    fontWeight: 600,
                    cursor: "pointer",
                  }}
                >
                  Select all ({pickerMembers.length})
                </button>
                {selectedMemberIds.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setSelectedMemberIds([])}
                    style={{
                      border: "none",
                      background: "none",
                      color: "var(--text-tertiary)",
                      fontSize: 12,
                      fontWeight: 600,
                      cursor: "pointer",
                    }}
                  >
                    Clear
                  </button>
                )}
              </div>

              <div style={{ maxHeight: 210, overflowY: "auto", padding: 6, display: "flex", flexDirection: "column", gap: 4 }}>
                {pickerMembers.length === 0 ? (
                  <div style={{ padding: 20, textAlign: "center", fontSize: 12.5, color: "var(--text-tertiary)" }}>
                    No members match your filter.
                  </div>
                ) : (
                  pickerMembers.map((m) => {
                    const checked = selectedMemberIds.includes(m.id);
                    return (
                      <label
                        key={m.id}
                        style={{
                          display: "flex",
                          alignItems: "center",
                          gap: 10,
                          padding: "7px 10px",
                          borderRadius: 8,
                          background: checked ? "var(--surface)" : "transparent",
                          cursor: "pointer",
                        }}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleMultiMember(m.id)}
                        />
                        <Avatar name={m.full_name} src={m.photo_url} size={26} />
                        <div style={{ flex: 1, minWidth: 0 }}>
                          <div style={{ fontSize: 13, fontWeight: 600, color: "var(--text-primary)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                            {m.full_name}
                          </div>
                          <div style={{ fontSize: 11.5, color: "var(--text-tertiary)" }}>
                            {m.whatsapp_number || m.phone || "No phone"}
                            {m.status ? ` · ${m.status}` : ""}
                          </div>
                        </div>
                      </label>
                    );
                  })
                )}
              </div>
            </div>
          )}

          {/* Quick Prompt Presets */}
          <div>
            <span style={{ display: "block", fontSize: 12.5, fontWeight: 600, color: "var(--text-secondary)", marginBottom: 6 }}>
              Quick Templates
            </span>
            <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
              {QUICK_PRESETS.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => {
                    setReqTitle(preset.title);
                    setReqCategory(preset.category);
                    setReqMessage(preset.message);
                  }}
                  style={{
                    height: 28,
                    padding: "0 10px",
                    borderRadius: 999,
                    border: "1px solid var(--border)",
                    background: reqTitle === preset.title ? "var(--accent-dim)" : "var(--surface-2)",
                    color: reqTitle === preset.title ? "var(--accent)" : "var(--text-secondary)",
                    fontSize: 12,
                    fontWeight: 600,
                    cursor: "pointer",
                  }}
                >
                  {preset.label}
                </button>
              ))}
            </div>
          </div>

          {/* Request Title & Category */}
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
            <div>
              <label htmlFor="seek-title" style={{ display: "block", fontSize: 12.5, fontWeight: 600, color: "var(--text-secondary)", marginBottom: 6 }}>
                Request Title
              </label>
              <input
                id="seek-title"
                type="text"
                value={reqTitle}
                onChange={(e) => setReqTitle(e.target.value)}
                placeholder="e.g. Monthly Check-in"
                style={{
                  width: "100%",
                  height: 38,
                  padding: "0 12px",
                  borderRadius: 10,
                  border: "1px solid var(--border)",
                  background: "var(--surface-2)",
                  fontSize: 13,
                  color: "var(--text-primary)",
                  outline: "none",
                  boxSizing: "border-box",
                }}
              />
            </div>
            <div>
              <label htmlFor="seek-category" style={{ display: "block", fontSize: 12.5, fontWeight: 600, color: "var(--text-secondary)", marginBottom: 6 }}>
                Default Topic
              </label>
              <select
                id="seek-category"
                value={reqCategory}
                onChange={(e) => setReqCategory(e.target.value as FeedbackCategory)}
                style={{
                  width: "100%",
                  height: 38,
                  padding: "0 12px",
                  borderRadius: 10,
                  border: "1px solid var(--border)",
                  background: "var(--surface-2)",
                  fontSize: 13,
                  color: "var(--text-primary)",
                  outline: "none",
                  boxSizing: "border-box",
                }}
              >
                {Object.entries(FEEDBACK_CATEGORIES).map(([catKey, label]) => (
                  <option key={catKey} value={catKey}>
                    {label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Prompt Message */}
          <div>
            <label htmlFor="seek-message" style={{ display: "block", fontSize: 12.5, fontWeight: 600, color: "var(--text-secondary)", marginBottom: 6 }}>
              Prompt Message
            </label>
            <textarea
              id="seek-message"
              rows={3}
              value={reqMessage}
              onChange={(e) => setReqMessage(e.target.value)}
              placeholder="Write a warm message asking for honest feedback..."
              style={{
                width: "100%",
                padding: "10px 12px",
                borderRadius: 10,
                border: "1px solid var(--border)",
                background: "var(--surface-2)",
                fontSize: 13,
                lineHeight: 1.5,
                color: "var(--text-primary)",
                outline: "none",
                resize: "vertical",
                boxSizing: "border-box",
              }}
            />
            <div style={{ fontSize: 11.5, color: "var(--text-tertiary)", marginTop: 4 }}>
              Supports placeholders <code>{"{first_name}"}</code>, <code>{"{member_name}"}</code>, and <code>{"{gym_name}"}</code>. Each member automatically gets a unique feedback submission link.
            </div>
          </div>

          {/* Delivery Channels */}
          <div
            style={{
              border: "1px solid var(--border)",
              borderRadius: 12,
              padding: "12px 14px",
              background: "var(--surface-2)",
              display: "flex",
              flexDirection: "column",
              gap: 8,
            }}
          >
            <span style={{ fontSize: 12.5, fontWeight: 600, color: "var(--text-primary)" }}>
              Delivery Channels (Shareable links are always generated)
            </span>

            <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13, cursor: "pointer" }}>
              <input type="checkbox" checked={sendChat} onChange={(e) => setSendChat(e.target.checked)} />
              <MessageSquare size={14} style={{ color: "var(--accent)" }} />
              <span>Send message directly in In-Gym Chat threads</span>
            </label>

            <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13, cursor: "pointer" }}>
              <input type="checkbox" checked={sendWhatsappLog} onChange={(e) => setSendWhatsappLog(e.target.checked)} />
              <Send size={14} style={{ color: "var(--green)" }} />
              <span>Queue & log WhatsApp outreach (with 1-click send links)</span>
            </label>

            <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13, cursor: "pointer" }}>
              <input type="checkbox" checked={sendAppAlert} onChange={(e) => setSendAppAlert(e.target.checked)} />
              <Bell size={14} style={{ color: "var(--amber)" }} />
              <span>Publish announcement to In-App Notifications</span>
            </label>
          </div>
        </div>
      </Sheet>

      {/* Sheet: Request Recipients & Links */}
      <Sheet
        open={Boolean(activeRequest)}
        onClose={() => setActiveRequestId(null)}
        title={activeRequest?.title || "Feedback Recipients"}
        description={
          activeRequest
            ? `${activeRequest.recipients.filter((r) => r.status === "submitted").length} of ${activeRequest.recipients.length} responded`
            : undefined
        }
        width={620}
        footer={
          activeRequest ? (
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, width: "100%", flexWrap: "wrap" }}>
              <button
                type="button"
                className="ps-btn ps-btn--secondary"
                onClick={() => handleRemindPendingInChat(activeRequest)}
                disabled={activeRequest.recipients.every((r) => r.status === "submitted")}
              >
                <MessageSquare size={14} />
                <span>Remind Pending via Chat</span>
              </button>
              <button
                type="button"
                className="ps-btn ps-btn--primary"
                onClick={() => setActiveRequestId(null)}
              >
                Done
              </button>
            </div>
          ) : undefined
        }
      >
        {activeRequest && (
          <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
            <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
              <div style={{ position: "relative", flex: "1 1 200px" }}>
                <Search
                  size={14}
                  style={{
                    position: "absolute",
                    left: 10,
                    top: "50%",
                    transform: "translateY(-50%)",
                    color: "var(--text-tertiary)",
                  }}
                />
                <input
                  type="text"
                  placeholder="Search recipients..."
                  value={recipientSearch}
                  onChange={(e) => setRecipientSearch(e.target.value)}
                  style={{
                    width: "100%",
                    height: 34,
                    padding: "0 10px 0 30px",
                    borderRadius: 9,
                    border: "1px solid var(--border)",
                    background: "var(--surface-2)",
                    color: "var(--text-primary)",
                    fontSize: 12.5,
                    outline: "none",
                    boxSizing: "border-box",
                  }}
                />
              </div>

              {(["all", "pending", "submitted"] as const).map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => setRecipientFilter(st)}
                  style={{
                    height: 34,
                    padding: "0 10px",
                    borderRadius: 9,
                    border: "1px solid var(--border)",
                    background: recipientFilter === st ? "var(--accent-dim)" : "var(--surface-2)",
                    color: recipientFilter === st ? "var(--accent)" : "var(--text-secondary)",
                    fontSize: 12,
                    fontWeight: 600,
                    textTransform: "capitalize",
                    cursor: "pointer",
                  }}
                >
                  {st}
                </button>
              ))}
            </div>

            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              {visibleRecipients.length === 0 ? (
                <div style={{ padding: 24, textAlign: "center", fontSize: 13, color: "var(--text-tertiary)" }}>
                  No recipients match this filter.
                </div>
              ) : (
                visibleRecipients.map((rec) => {
                  const url = portalFeedbackUrl(rec.token);
                  const waHref = formatWhatsAppHref(
                    rec.whatsapp_number || rec.phone,
                    buildFeedbackMessage(activeRequest.message, rec.member_name, url, orgName)
                  );
                  return (
                    <div
                      key={rec.member_id}
                      style={{
                        border: "1px solid var(--border)",
                        borderRadius: 10,
                        padding: "10px 12px",
                        background: "var(--surface-2)",
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        gap: 10,
                        flexWrap: "wrap",
                      }}
                    >
                      <div style={{ display: "flex", alignItems: "center", gap: 10, minWidth: 0 }}>
                        <Avatar name={rec.member_name} src={memberPhotoById.get(rec.member_id)} size={30} />
                        <div style={{ minWidth: 0 }}>
                          <div style={{ fontSize: 13.5, fontWeight: 600, color: "var(--text-primary)" }}>
                            {rec.member_name}
                          </div>
                          <div style={{ fontSize: 11.5, color: "var(--text-tertiary)" }}>
                            {rec.status === "submitted" && rec.submitted_at
                              ? `Responded ${new Date(rec.submitted_at).toLocaleDateString("en-IN", { month: "short", day: "numeric" })}${rec.rating ? ` · ${rec.rating}/5★` : ""}`
                              : rec.whatsapp_number || rec.phone || "No phone number"}
                          </div>
                        </div>
                      </div>

                      <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                        <span
                          style={{
                            fontSize: 11,
                            fontWeight: 600,
                            padding: "2px 8px",
                            borderRadius: 6,
                            background: rec.status === "submitted" ? "var(--green-dim)" : "var(--amber-dim)",
                            color: rec.status === "submitted" ? "var(--green)" : "var(--amber)",
                            textTransform: "capitalize",
                          }}
                        >
                          {rec.status}
                        </span>

                        <button
                          type="button"
                          className="ps-btn ps-btn--secondary ps-btn--sm"
                          onClick={() => handleCopyLink(rec.token)}
                          title="Copy unique member link"
                        >
                          {copiedToken === rec.token ? <Check size={12} /> : <Copy size={12} />}
                          <span>{copiedToken === rec.token ? "Copied" : "Link"}</span>
                        </button>

                        <a
                          href={`/portal/feedback?token=${encodeURIComponent(rec.token)}`}
                          target="_blank"
                          rel="noreferrer"
                          className="ps-btn ps-btn--secondary ps-btn--sm"
                          style={{ textDecoration: "none" }}
                          title="Preview member form"
                        >
                          <ExternalLink size={12} />
                        </a>

                        {waHref && rec.status === "pending" && (
                          <a
                            href={waHref}
                            target="_blank"
                            rel="noreferrer"
                            className="ps-btn ps-btn--secondary ps-btn--sm"
                            style={{ textDecoration: "none", color: "var(--green)", borderColor: "var(--green)" }}
                          >
                            <MessageSquare size={12} />
                            <span>WhatsApp</span>
                          </a>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        )}
      </Sheet>

      {/* Sheet: Log Member Feedback */}
      <Sheet
        open={logOpen}
        onClose={() => setLogOpen(false)}
        title="Log Member Feedback"
        description="Manually record in-person or phone feedback shared by a member."
        width={520}
        footer={
          <div style={{ display: "flex", justifyContent: "flex-end", gap: 10, width: "100%" }}>
            <button
              type="button"
              className="ps-btn ps-btn--secondary"
              onClick={() => setLogOpen(false)}
            >
              Cancel
            </button>
            <button
              type="button"
              className="ps-btn ps-btn--primary"
              onClick={handleSaveFeedback}
              disabled={savingLog}
            >
              {savingLog ? <RefreshCw size={14} className="ps-spin" /> : <Check size={14} />}
              <span>{savingLog ? "Saving..." : "Record Feedback"}</span>
            </button>
          </div>
        }
      >
        <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
          <div>
            <label htmlFor="log-member-select" style={{ display: "block", fontSize: 12.5, fontWeight: 600, color: "var(--text-secondary)", marginBottom: 6 }}>
              Select Member
            </label>
            <select
              id="log-member-select"
              value={selectedMemberId}
              onChange={(e) => setSelectedMemberId(e.target.value)}
              style={{
                width: "100%",
                height: 38,
                padding: "0 12px",
                borderRadius: 10,
                border: "1px solid var(--border)",
                background: "var(--surface-2)",
                fontSize: 13,
                color: "var(--text-primary)",
                outline: "none",
              }}
            >
              <option value="">-- Choose member --</option>
              {members.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.full_name} ({m.phone || "No phone"})
                </option>
              ))}
            </select>
          </div>

          <div>
            <span style={{ display: "block", fontSize: 12.5, fontWeight: 600, color: "var(--text-secondary)", marginBottom: 6 }}>
              Rating (1 to 5 Stars)
            </span>
            <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
              {[1, 2, 3, 4, 5].map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => setRating(s)}
                  aria-label={`Set ${s} star rating`}
                  style={{
                    background: "none",
                    border: "none",
                    cursor: "pointer",
                    padding: 4,
                  }}
                >
                  <Star
                    size={26}
                    fill={s <= rating ? "var(--amber-fill)" : "none"}
                    color={s <= rating ? "var(--amber-fill)" : "var(--text-tertiary)"}
                  />
                </button>
              ))}
              <span style={{ fontSize: 13.5, fontWeight: 700, color: "var(--amber)", marginLeft: 8 }}>
                {rating} Star{rating > 1 ? "s" : ""}
              </span>
            </div>
          </div>

          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
            <div>
              <label htmlFor="log-category" style={{ display: "block", fontSize: 12.5, fontWeight: 600, color: "var(--text-secondary)", marginBottom: 6 }}>
                Category
              </label>
              <select
                id="log-category"
                value={category}
                onChange={(e) => setCategory(e.target.value as FeedbackCategory)}
                style={{
                  width: "100%",
                  height: 38,
                  padding: "0 12px",
                  borderRadius: 10,
                  border: "1px solid var(--border)",
                  background: "var(--surface-2)",
                  fontSize: 13,
                  color: "var(--text-primary)",
                  outline: "none",
                }}
              >
                {Object.entries(FEEDBACK_CATEGORIES).map(([catKey, label]) => (
                  <option key={catKey} value={catKey}>
                    {label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="log-status" style={{ display: "block", fontSize: 12.5, fontWeight: 600, color: "var(--text-secondary)", marginBottom: 6 }}>
                Follow-up Status
              </label>
              <select
                id="log-status"
                value={status}
                onChange={(e) => setStatus(e.target.value as FeedbackStatus)}
                style={{
                  width: "100%",
                  height: 38,
                  padding: "0 12px",
                  borderRadius: 10,
                  border: "1px solid var(--border)",
                  background: "var(--surface-2)",
                  fontSize: 13,
                  color: "var(--text-primary)",
                  outline: "none",
                }}
              >
                <option value="open">Open (Needs Attention)</option>
                <option value="under_review">Under Review</option>
                <option value="resolved">Resolved Immediately</option>
              </select>
            </div>
          </div>

          <div>
            <label htmlFor="log-comments" style={{ display: "block", fontSize: 12.5, fontWeight: 600, color: "var(--text-secondary)", marginBottom: 6 }}>
              Feedback Comments / Member Voice
            </label>
            <textarea
              id="log-comments"
              rows={4}
              placeholder="Record member's thoughts, suggestions, or praise..."
              value={comments}
              onChange={(e) => setComments(e.target.value)}
              style={{
                width: "100%",
                padding: "10px 12px",
                borderRadius: 10,
                border: "1px solid var(--border)",
                background: "var(--surface-2)",
                fontSize: 13,
                lineHeight: 1.5,
                color: "var(--text-primary)",
                outline: "none",
                resize: "vertical",
                boxSizing: "border-box",
              }}
            />
          </div>
        </div>
      </Sheet>

      {toast}
    </div>
  );
}
