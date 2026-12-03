// app/api/portal/chat/upload-url/route.ts
// Issues a short-lived Cloudflare R2 presigned PUT URL for member chat file & image uploads.

import { NextRequest, NextResponse } from "next/server";
import { adminClient } from "@/lib/server/auth";
import { resolvePortalMember } from "@/lib/server/portalMember";
import { createChatFilePresignedUrl } from "@/lib/server/r2Chat";

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization",
  "Cache-Control": "no-store",
};

export async function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: CORS_HEADERS });
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => null);
    const memberId = body?.memberId || body?.m;
    const phone = body?.phone;
    const contentType = typeof body?.contentType === "string" ? body.contentType : "";
    const fileName = typeof body?.fileName === "string" ? body.fileName : null;
    const size = Number(body?.size || 0);

    if ((!memberId && !phone) || (!contentType && !fileName) || !size) {
      return NextResponse.json(
        { ok: false, error: "memberId, contentType (or fileName), and size are required." },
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

    const result = await createChatFilePresignedUrl({
      orgId: member.org_id,
      memberId: member.id,
      contentType,
      size,
      fileName,
    });

    return NextResponse.json({ ok: true, ...result }, { status: 200, headers: CORS_HEADERS });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Failed to prepare R2 upload URL";
    const status =
      message.includes("Only ") ||
      message.includes("Unsupported") ||
      message.includes("too large") ||
      message.includes("empty")
        ? 400
        : 500;
    return NextResponse.json({ ok: false, error: message }, { status, headers: CORS_HEADERS });
  }
}
