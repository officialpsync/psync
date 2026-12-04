// app/api/feedback/route.ts
// Authenticated staff Feedback API for the Psync dashboard.
// Uses getStaffContext() so org_id and user_id are always verified server-side.

import { NextRequest } from "next/server";
import { adminClient, getStaffContext } from "@/lib/server/auth";
import { ensureChatConversation } from "@/lib/server/chat";
import {
  loadOrgFeedback,
  loadOrgFeedbackRequests,
  saveOrgFeedback,
  saveOrgFeedbackRequests,
} from "@/lib/server/feedback";
import { fail, ok, readJson } from "@/lib/server/http";
import {
  buildFeedbackMessage,
  isFeedbackCategory,
  type FeedbackAudienceType,
  type FeedbackChannel,
  type FeedbackEntry,
  type FeedbackRecipient,
  type FeedbackRequest,
  type FeedbackStatus,
} from "@/lib/feedback";

const VALID_STATUSES = new Set<FeedbackStatus>(["open", "under_review", "resolved"]);
const VALID_AUDIENCES = new Set<FeedbackAudienceType>(["single", "multiple", "active", "all"]);

function makeToken(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID().replace(/-/g, "");
  }
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`;
}

async function dispatchChatToRecipients(
  db: ReturnType<typeof adminClient>,
  orgId: string,
  userId: string,
  orgName: string,
  origin: string,
  recipients: FeedbackRecipient[],
  title: string,
  template: string
): Promise<number> {
  if (!recipients.length) return 0;
  let sentCount = 0;

  for (const rec of recipients) {
    try {
      const conv = await ensureChatConversation(db, orgId, rec.member_id);
      if (!conv?.id) continue;
      const link = `${origin}/portal/feedback?token=${encodeURIComponent(rec.token)}`;
      const body = `${title}\n\n${buildFeedbackMessage(template, rec.member_name, link, orgName)}`;
      const { error } = await db.from("chat_messages").insert({
        conversation_id: conv.id,
        org_id: orgId,
        sender_type: "staff",
        sender_id: userId,
        sender_name: orgName,
        body,
      });
      if (!error) sentCount += 1;
    } catch {
      // Best-effort per recipient
    }
  }

  return sentCount;
}

export async function GET(req: NextRequest) {
  const auth = await getStaffContext(req.headers.get("authorization"));
  if (!auth.ok) return fail(auth.status, auth.error);

  const { orgId } = auth.ctx;
  const db = adminClient();

  try {
    const [orgRes, membersRes, feedbackList, requests] = await Promise.all([
      db.from("organizations").select("name").eq("id", orgId).maybeSingle(),
      db
        .from("members")
        .select("id, full_name, phone, status, photo_url")
        .eq("org_id", orgId)
        .order("full_name", { ascending: true }),
      loadOrgFeedback(db, orgId),
      loadOrgFeedbackRequests(db, orgId),
    ]);

    if (membersRes.error) throw membersRes.error;

    const members = (membersRes.data || []).map((m) => ({
      ...m,
      whatsapp_number: m.phone || null,
    }));

    return ok({
      ok: true,
      orgId,
      orgName: orgRes.data?.name || "Our Gym",
      members,
      feedbackList,
      requests,
    });
  } catch (err: unknown) {
    console.error("Dashboard feedback GET error:", err);
    const message =
      err instanceof Error
        ? err.message
        : typeof err === "object" && err !== null && "message" in err
          ? String((err as { message: unknown }).message)
          : "Failed to load feedback data.";
    return fail(500, message);
  }
}

export async function POST(req: NextRequest) {
  const auth = await getStaffContext(req.headers.get("authorization"));
  if (!auth.ok) return fail(auth.status, auth.error);

  const body = await readJson(req, 64 * 1024);
  if (!body) return fail(400, "Invalid JSON payload.");

  const { orgId, userId } = auth.ctx;
  const db = adminClient();
  const action = typeof body.action === "string" ? body.action : "";
  const origin =
    typeof body.origin === "string" && body.origin.trim()
      ? body.origin.trim().replace(/\/+$/, "")
      : new URL(req.url).origin;

  try {
    if (action === "log_feedback") {
      const memberId = typeof body.memberId === "string" ? body.memberId.trim() : "";
      const ratingNum = Number(body.rating);
      const comments = typeof body.comments === "string" ? body.comments.trim() : "";
      const category = isFeedbackCategory(body.category) ? body.category : "general";
      const status: FeedbackStatus =
        typeof body.status === "string" && VALID_STATUSES.has(body.status as FeedbackStatus)
          ? (body.status as FeedbackStatus)
          : "open";

      if (!memberId) return fail(400, "memberId is required.");
      if (!Number.isInteger(ratingNum) || ratingNum < 1 || ratingNum > 5) {
        return fail(400, "Rating must be between 1 and 5.");
      }
      if (!comments) return fail(400, "Feedback comments are required.");

      const { data: member } = await db
        .from("members")
        .select("id, full_name")
        .eq("id", memberId)
        .eq("org_id", orgId)
        .maybeSingle();

      if (!member) return fail(404, "Member not found in this gym.");

      const now = new Date().toISOString();
      const newEntry: FeedbackEntry = {
        id: `fb-${Date.now()}`,
        member_id: member.id,
        member_name: member.full_name || "Member",
        rating: ratingNum,
        category,
        comments: comments.slice(0, 2000),
        status,
        created_at: now,
        ...(status === "resolved" ? { resolved_at: now } : {}),
        source: "staff_log",
      };

      const existing = await loadOrgFeedback(db, orgId);
      const updated = [newEntry, ...existing];
      await saveOrgFeedback(db, orgId, updated, userId);

      return ok({ ok: true, entry: newEntry, feedbackList: updated });
    }

    if (action === "update_status") {
      const id = typeof body.id === "string" ? body.id.trim() : "";
      const nextStatus = typeof body.status === "string" ? body.status.trim() : "";
      const resolutionNote =
        typeof body.resolutionNote === "string" ? body.resolutionNote.trim().slice(0, 1000) : undefined;
      const notifyChat = body.notifyChat === true;

      if (!id) return fail(400, "Feedback id is required.");
      if (!VALID_STATUSES.has(nextStatus as FeedbackStatus)) {
        return fail(400, "Invalid feedback status.");
      }

      const existing = await loadOrgFeedback(db, orgId);
      const targetEntry = existing.find((item) => item.id === id);
      if (!targetEntry) return fail(404, "Feedback entry not found.");

      const statusTyped = nextStatus as FeedbackStatus;
      const updated = existing.map((item) =>
        item.id === id
          ? {
              ...item,
              status: statusTyped,
              resolved_at: statusTyped === "resolved" ? new Date().toISOString() : undefined,
              ...(resolutionNote !== undefined
                ? { resolution_note: resolutionNote || undefined }
                : {}),
            }
          : item
      );

      await saveOrgFeedback(db, orgId, updated, userId);

      if (notifyChat && resolutionNote && targetEntry.member_id) {
        try {
          const [orgRes, conv] = await Promise.all([
            db.from("organizations").select("name").eq("id", orgId).maybeSingle(),
            ensureChatConversation(db, orgId, targetEntry.member_id),
          ]);
          const orgName = orgRes.data?.name || "Our Gym";
          if (conv?.id) {
            await db.from("chat_messages").insert({
              conversation_id: conv.id,
              org_id: orgId,
              sender_type: "staff",
              sender_id: userId,
              sender_name: orgName,
              body: `Feedback update (${statusTyped.replace("_", " ")}): ${resolutionNote}`,
            });
          }
        } catch {
          // Best-effort chat notification
        }
      }

      return ok({ ok: true, feedbackList: updated });
    }

    if (action === "create_request") {
      const title = typeof body.title === "string" ? body.title.trim() : "";
      const message = typeof body.message === "string" ? body.message.trim() : "";
      const category = isFeedbackCategory(body.category) ? body.category : "general";
      const audienceType: FeedbackAudienceType =
        typeof body.audienceType === "string" &&
        VALID_AUDIENCES.has(body.audienceType as FeedbackAudienceType)
          ? (body.audienceType as FeedbackAudienceType)
          : "single";
      const memberIds = Array.isArray(body.memberIds)
        ? body.memberIds.filter((id): id is string => typeof id === "string" && !!id.trim())
        : [];

      const sendChat = body.sendChat !== false;
      const sendWhatsappLog = body.sendWhatsappLog === true;
      const sendAppAlert = body.sendAppAlert === true;

      if (!title) return fail(400, "Request title is required.");
      if (!message) return fail(400, "Request message is required.");
      if (memberIds.length === 0) return fail(400, "At least one recipient is required.");

      const [orgRes, membersRes, existingRequests] = await Promise.all([
        db.from("organizations").select("name").eq("id", orgId).maybeSingle(),
        db
          .from("members")
          .select("id, full_name, phone")
          .eq("org_id", orgId)
          .in("id", memberIds),
        loadOrgFeedbackRequests(db, orgId),
      ]);

      if (membersRes.error) throw membersRes.error;
      const targets = membersRes.data || [];
      if (targets.length === 0) return fail(404, "No matching members found in this gym.");

      const orgName = orgRes.data?.name || "Our Gym";
      const now = new Date().toISOString();
      const channels: FeedbackChannel[] = ["link"];
      if (sendWhatsappLog) channels.push("whatsapp");
      if (sendChat) channels.push("chat");
      if (sendAppAlert) channels.push("app_notification");

      const recipients: FeedbackRecipient[] = targets.map((m) => ({
        member_id: m.id,
        member_name: m.full_name || "Member",
        phone: m.phone || null,
        whatsapp_number: m.phone || null,
        token: makeToken(),
        status: "pending",
        sent_at: now,
      }));

      const newRequest: FeedbackRequest = {
        id: `fbreq-${Date.now()}`,
        title,
        message,
        category,
        audience_type: audienceType,
        channels,
        created_at: now,
        created_by: userId,
        recipients,
      };

      const updatedRequests = [newRequest, ...existingRequests];
      await saveOrgFeedbackRequests(db, orgId, updatedRequests, userId);

      // Record WhatsApp dispatch logs if checked
      if (sendWhatsappLog) {
        const reachable = recipients.filter((r) => !!(r.whatsapp_number || r.phone));
        if (reachable.length > 0) {
          const { data: waPref } = await db
            .from("ps_layout_prefs")
            .select("user_id, value")
            .eq("org_id", orgId)
            .eq("scope", "wa_notification_logs")
            .order("updated_at", { ascending: false })
            .limit(1)
            .maybeSingle();

          const existingLogs = Array.isArray(waPref?.value) ? waPref.value : [];
          const newWaLogs = reachable.map((r) => ({
            id: `wa-fb-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            recipient_name: r.member_name,
            phone: r.whatsapp_number || r.phone || "",
            member_id: r.member_id,
            template_type: "custom",
            message: buildFeedbackMessage(
              newRequest.message,
              r.member_name,
              `${origin}/portal/feedback?token=${encodeURIComponent(r.token)}`,
              orgName
            ),
            status: "sent",
            created_at: now,
          }));

          await db.from("ps_layout_prefs").upsert(
            {
              org_id: orgId,
              user_id: waPref?.user_id || userId,
              scope: "wa_notification_logs",
              value: [...newWaLogs, ...existingLogs],
              updated_at: now,
            },
            { onConflict: "user_id,scope" }
          );
        }
      }

      // Optionally dispatch via In-Gym Chat
      let chatCount = 0;
      if (sendChat) {
        chatCount = await dispatchChatToRecipients(
          db,
          orgId,
          userId,
          orgName,
          origin,
          recipients,
          newRequest.title,
          newRequest.message
        );
      }

      // Optionally publish In-App Alert
      if (sendAppAlert) {
        const { data: appPref } = await db
          .from("ps_layout_prefs")
          .select("user_id, value")
          .eq("org_id", orgId)
          .eq("scope", "app_notifications")
          .order("updated_at", { ascending: false })
          .limit(1)
          .maybeSingle();

        const existingAlerts = Array.isArray(appPref?.value) ? appPref.value : [];
        const appAlert = {
          id: `app-fb-${Date.now()}`,
          title: newRequest.title,
          message: newRequest.message
            .replace(/\{first_name\}|\{member_name\}/g, "there")
            .replace(/\{gym_name\}/g, orgName),
          priority: "info",
          target_audience: audienceType === "active" ? "active" : "all",
          created_at: now,
          author_name: "Staff",
          is_active: true,
        };

        await db.from("ps_layout_prefs").upsert(
          {
            org_id: orgId,
            user_id: appPref?.user_id || userId,
            scope: "app_notifications",
            value: [appAlert, ...existingAlerts],
            updated_at: now,
          },
          { onConflict: "user_id,scope" }
        );
      }

      return ok({ ok: true, request: newRequest, requests: updatedRequests, chatCount });
    }

    if (action === "remind_pending") {
      const requestId = typeof body.requestId === "string" ? body.requestId.trim() : "";
      if (!requestId) return fail(400, "requestId is required.");

      const [orgRes, requests] = await Promise.all([
        db.from("organizations").select("name").eq("id", orgId).maybeSingle(),
        loadOrgFeedbackRequests(db, orgId),
      ]);

      const reqItem = requests.find((r) => r.id === requestId);
      if (!reqItem) return fail(404, "Feedback request not found.");

      const pendingRecipients = reqItem.recipients.filter((r) => r.status === "pending");
      if (pendingRecipients.length === 0) {
        return ok({ ok: true, requests, chatCount: 0 });
      }

      const orgName = orgRes.data?.name || "Our Gym";
      const chatCount = await dispatchChatToRecipients(
        db,
        orgId,
        userId,
        orgName,
        origin,
        pendingRecipients,
        `Reminder: ${reqItem.title}`,
        reqItem.message
      );

      const now = new Date().toISOString();
      const updated = requests.map((item) =>
        item.id === requestId
          ? {
              ...item,
              recipients: item.recipients.map((r) =>
                r.status === "pending" ? { ...r, last_reminded_at: now } : r
              ),
            }
          : item
      );

      await saveOrgFeedbackRequests(db, orgId, updated, userId);
      return ok({ ok: true, requests: updated, chatCount });
    }

    if (action === "delete_request") {
      const requestId = typeof body.requestId === "string" ? body.requestId.trim() : "";
      if (!requestId) return fail(400, "requestId is required.");

      const requests = await loadOrgFeedbackRequests(db, orgId);
      const updated = requests.filter((r) => r.id !== requestId);
      await saveOrgFeedbackRequests(db, orgId, updated, userId);
      return ok({ ok: true, requests: updated });
    }

    return fail(400, "Unknown feedback action.");
  } catch (err: unknown) {
    console.error("Dashboard feedback POST error:", err);
    const message =
      err instanceof Error
        ? err.message
        : typeof err === "object" && err !== null && "message" in err
          ? String((err as { message: unknown }).message)
          : "Failed to save feedback.";
    return fail(500, message);
  }
}
