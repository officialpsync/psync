// app/api/portal/feedback/route.ts
// Member-facing Feedback API for both token-based web portal links AND the Psync mobile app.
// Uses adminClient so member submissions always sync cleanly into the dashboard's canonical org record.

import { NextRequest, NextResponse } from "next/server";
import { adminClient } from "@/lib/server/auth";
import {
  findFeedbackRequestByToken,
  getMemberFeedbackBundle,
  submitMemberFeedbackEntry,
} from "@/lib/server/feedback";
import { resolvePortalMember } from "@/lib/server/portalMember";
import { FEEDBACK_CATEGORIES, isFeedbackCategory } from "@/lib/feedback";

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
  const token = searchParams.get("token")?.trim();
  const memberId = searchParams.get("m") || searchParams.get("memberId");
  const phone = searchParams.get("phone");

  if (!token && !memberId && !phone) {
    return NextResponse.json(
      { ok: false, error: "Provide token (?token=), memberId (?m=), or phone (?phone=)." },
      { status: 400, headers: CORS_HEADERS }
    );
  }

  try {
    const db = adminClient();

    // 1. Mobile app / member portal bundle mode (?m=... or ?phone=...)
    if (!token && (memberId || phone)) {
      const member = await resolvePortalMember(db, { memberId, phone });
      if (!member) {
        return NextResponse.json(
          { ok: false, error: "Member not found." },
          { status: 404, headers: CORS_HEADERS }
        );
      }

      const bundle = await getMemberFeedbackBundle(db, member.org_id, member.id);
      return NextResponse.json(
        {
          ok: true,
          orgName: bundle.orgName,
          member: {
            id: member.id,
            full_name: member.full_name || "Member",
          },
          entries: bundle.entries,
          pendingRequests: bundle.pendingRequests,
          categories: bundle.categories,
        },
        { headers: CORS_HEADERS }
      );
    }

    // 2. Web portal token link mode (?token=...)
    const match = await findFeedbackRequestByToken(db, token!);
    if (!match) {
      return NextResponse.json(
        { ok: false, error: "This feedback link is invalid or no longer active." },
        { status: 404, headers: CORS_HEADERS }
      );
    }

    const requestItem = match.requests[match.requestIndex];
    const recipient = requestItem.recipients[match.recipientIndex];

    const { data: orgData } = await db
      .from("organizations")
      .select("name")
      .eq("id", match.prefRow.org_id)
      .maybeSingle();

    return NextResponse.json(
      {
        ok: true,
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
      { ok: false, error: "Could not load feedback." },
      { status: 500, headers: CORS_HEADERS }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const token = typeof body?.token === "string" ? body.token.trim() : "";
    const memberId = typeof (body?.memberId ?? body?.m) === "string" ? String(body.memberId ?? body.m).trim() : "";
    const phone = typeof body?.phone === "string" ? body.phone.trim() : "";
    const ratingNum = Number(body?.rating);
    const comments = typeof body?.comments === "string" ? body.comments.trim() : "";

    if (!token && !memberId && !phone) {
      return NextResponse.json(
        { ok: false, error: "Feedback token or memberId is required." },
        { status: 400, headers: CORS_HEADERS }
      );
    }

    if (!Number.isInteger(ratingNum) || ratingNum < 1 || ratingNum > 5) {
      return NextResponse.json(
        { ok: false, error: "Please select a rating between 1 and 5 stars." },
        { status: 400, headers: CORS_HEADERS }
      );
    }

    if (!comments) {
      return NextResponse.json(
        { ok: false, error: "Please share a few words about your experience." },
        { status: 400, headers: CORS_HEADERS }
      );
    }

    if (comments.length > 2000) {
      return NextResponse.json(
        { ok: false, error: "Feedback is too long (max 2000 characters)." },
        { status: 400, headers: CORS_HEADERS }
      );
    }

    const db = adminClient();

    // 1. Direct mobile app submission (with optional request token)
    if (memberId || phone) {
      const member = await resolvePortalMember(db, { memberId, phone });
      if (!member) {
        return NextResponse.json(
          { ok: false, error: "Member not found." },
          { status: 404, headers: CORS_HEADERS }
        );
      }

      const { entry } = await submitMemberFeedbackEntry(db, {
        orgId: member.org_id,
        memberId: member.id,
        memberName: member.full_name || "Member",
        rating: ratingNum,
        category: body?.category,
        comments,
        token: token || null,
      });

      return NextResponse.json(
        { ok: true, success: true, entry },
        { headers: CORS_HEADERS }
      );
    }

    // 2. Web portal token-only submission
    const match = await findFeedbackRequestByToken(db, token);
    if (!match) {
      return NextResponse.json(
        { ok: false, error: "This feedback link is invalid or expired." },
        { status: 404, headers: CORS_HEADERS }
      );
    }

    const requestItem = match.requests[match.requestIndex];
    const recipient = requestItem.recipients[match.recipientIndex];

    if (recipient.status === "submitted") {
      return NextResponse.json(
        { ok: false, error: "Feedback has already been submitted for this link. Thank you!" },
        { status: 409, headers: CORS_HEADERS }
      );
    }

    const { entry } = await submitMemberFeedbackEntry(db, {
      orgId: match.prefRow.org_id,
      memberId: recipient.member_id,
      memberName: recipient.member_name,
      rating: ratingNum,
      category: body?.category,
      comments,
      token,
      preferredUserId: match.prefRow.user_id,
    });

    return NextResponse.json({ ok: true, success: true, entry }, { headers: CORS_HEADERS });
  } catch (err: unknown) {
    console.error("Error submitting portal feedback:", err);
    const status =
      typeof err === "object" && err !== null && "status" in err && typeof (err as { status?: number }).status === "number"
        ? (err as { status: number }).status
        : 500;
    const message = err instanceof Error ? err.message : "Failed to save your feedback. Please try again.";
    return NextResponse.json(
      { ok: false, error: message },
      { status, headers: CORS_HEADERS }
    );
  }
}
