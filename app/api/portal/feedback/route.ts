import { NextRequest, NextResponse } from "next/server";
import { adminClient } from "@/lib/server/auth";
import {
  FEEDBACK_CATEGORIES,
  isFeedbackCategory,
  type FeedbackEntry,
  type FeedbackRequest,
} from "@/lib/feedback";

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
};

export async function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: CORS_HEADERS });
}

type PrefRow = {
  org_id: string;
  user_id: string;
  value: unknown;
  updated_at?: string;
};

async function findRequestByToken(token: string): Promise<{
  prefRow: PrefRow;
  requests: FeedbackRequest[];
  requestIndex: number;
  recipientIndex: number;
} | null> {
  const db = adminClient();
  const { data: prefRows, error } = await db
    .from("ps_layout_prefs")
    .select("org_id, user_id, value, updated_at")
    .eq("scope", "feedback_requests")
    .order("updated_at", { ascending: false });

  if (error || !prefRows) return null;

  for (const row of prefRows as PrefRow[]) {
    if (!Array.isArray(row.value)) continue;
    const requests = row.value as FeedbackRequest[];
    for (let ri = 0; ri < requests.length; ri++) {
      const recipients = requests[ri]?.recipients;
      if (!Array.isArray(recipients)) continue;
      const recIndex = recipients.findIndex((rec) => rec?.token === token);
      if (recIndex !== -1) {
        return {
          prefRow: row,
          requests,
          requestIndex: ri,
          recipientIndex: recIndex,
        };
      }
    }
  }

  return null;
}

export async function GET(req: NextRequest) {
  const token = new URL(req.url).searchParams.get("token")?.trim();
  if (!token) {
    return NextResponse.json(
      { error: "Feedback link token is missing." },
      { status: 400, headers: CORS_HEADERS }
    );
  }

  try {
    const match = await findRequestByToken(token);
    if (!match) {
      return NextResponse.json(
        { error: "This feedback link is invalid or no longer active." },
        { status: 404, headers: CORS_HEADERS }
      );
    }

    const db = adminClient();
    const requestItem = match.requests[match.requestIndex];
    const recipient = requestItem.recipients[match.recipientIndex];

    const { data: orgData } = await db
      .from("organizations")
      .select("name")
      .eq("id", match.prefRow.org_id)
      .maybeSingle();

    return NextResponse.json(
      {
        orgName: orgData?.name || "Your Gym",
        memberName: recipient.member_name,
        request: {
          id: requestItem.id,
          title: requestItem.title,
          message: requestItem.message,
          category: isFeedbackCategory(requestItem.category) ? requestItem.category : "general",
          created_at: requestItem.created_at,
        },
        recipient: {
          member_id: recipient.member_id,
          status: recipient.status,
          submitted_at: recipient.submitted_at || null,
          rating: recipient.rating || null,
        },
        categories: FEEDBACK_CATEGORIES,
      },
      { headers: CORS_HEADERS }
    );
  } catch (err) {
    console.error("Error loading portal feedback request:", err);
    return NextResponse.json(
      { error: "Could not load feedback request." },
      { status: 500, headers: CORS_HEADERS }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const token = typeof body?.token === "string" ? body.token.trim() : "";
    const ratingNum = Number(body?.rating);
    const comments = typeof body?.comments === "string" ? body.comments.trim() : "";

    if (!token) {
      return NextResponse.json(
        { error: "Feedback token is required." },
        { status: 400, headers: CORS_HEADERS }
      );
    }

    if (!Number.isInteger(ratingNum) || ratingNum < 1 || ratingNum > 5) {
      return NextResponse.json(
        { error: "Please select a rating between 1 and 5 stars." },
        { status: 400, headers: CORS_HEADERS }
      );
    }

    if (!comments) {
      return NextResponse.json(
        { error: "Please share a few words about your experience." },
        { status: 400, headers: CORS_HEADERS }
      );
    }

    const match = await findRequestByToken(token);
    if (!match) {
      return NextResponse.json(
        { error: "This feedback link is invalid or expired." },
        { status: 404, headers: CORS_HEADERS }
      );
    }

    const requestItem = match.requests[match.requestIndex];
    const recipient = requestItem.recipients[match.recipientIndex];

    if (recipient.status === "submitted") {
      return NextResponse.json(
        { error: "Feedback has already been submitted for this link. Thank you!" },
        { status: 409, headers: CORS_HEADERS }
      );
    }

    const category = isFeedbackCategory(body?.category)
      ? body.category
      : isFeedbackCategory(requestItem.category)
        ? requestItem.category
        : "general";

    const db = adminClient();
    const now = new Date().toISOString();
    const feedbackId = `fb-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

    const newEntry: FeedbackEntry = {
      id: feedbackId,
      member_id: recipient.member_id,
      member_name: recipient.member_name,
      rating: ratingNum,
      category,
      comments,
      status: "open",
      created_at: now,
      source: "member_request",
      request_id: requestItem.id,
    };

    const { data: existingFeedbackPref } = await db
      .from("ps_layout_prefs")
      .select("user_id, value")
      .eq("org_id", match.prefRow.org_id)
      .eq("scope", "member_feedback")
      .order("updated_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    const currentFeedback: FeedbackEntry[] = Array.isArray(existingFeedbackPref?.value)
      ? (existingFeedbackPref.value as FeedbackEntry[])
      : [];

    const feedbackOwnerUserId = existingFeedbackPref?.user_id || match.prefRow.user_id;

    const { error: feedbackSaveError } = await db.from("ps_layout_prefs").upsert(
      {
        org_id: match.prefRow.org_id,
        user_id: feedbackOwnerUserId,
        scope: "member_feedback",
        value: [newEntry, ...currentFeedback],
        updated_at: now,
      },
      { onConflict: "user_id,scope" }
    );

    if (feedbackSaveError) {
      throw feedbackSaveError;
    }

    const updatedRequests = match.requests.map((r, ri) => {
      if (ri !== match.requestIndex) return r;
      return {
        ...r,
        recipients: r.recipients.map((rec, recIdx) =>
          recIdx === match.recipientIndex
            ? {
                ...rec,
                status: "submitted" as const,
                submitted_at: now,
                feedback_id: feedbackId,
                rating: ratingNum,
              }
            : rec
        ),
      };
    });

    const { error: reqUpdateError } = await db.from("ps_layout_prefs").upsert(
      {
        org_id: match.prefRow.org_id,
        user_id: match.prefRow.user_id,
        scope: "feedback_requests",
        value: updatedRequests,
        updated_at: now,
      },
      { onConflict: "user_id,scope" }
    );

    if (reqUpdateError) {
      throw reqUpdateError;
    }

    return NextResponse.json({ success: true, entry: newEntry }, { headers: CORS_HEADERS });
  } catch (err) {
    console.error("Error submitting portal feedback:", err);
    return NextResponse.json(
      { error: "Failed to save your feedback. Please try again." },
      { status: 500, headers: CORS_HEADERS }
    );
  }
}
