// app/api/portal/chat/upload/route.ts
// Multipart server-proxy upload to Cloudflare R2 for member chat images.
// Acts as a CORS-proof fallback when direct browser PUT to R2 is blocked.

import { NextRequest, NextResponse } from "next/server";
import { adminClient } from "@/lib/server/auth";
import { resolvePortalMember } from "@/lib/server/portalMember";
import { uploadChatImageBufferToR2 } from "@/lib/server/r2Chat";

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
    const form = await req.formData();
    const memberId = String(form.get("memberId") || form.get("m") || "").trim();
    const phone = String(form.get("phone") || "").trim();
    const file = form.get("file");

    if ((!memberId && !phone) || !(file instanceof Blob)) {
      return NextResponse.json(
        { ok: false, error: "memberId and image file are required." },
        { status: 400, headers: CORS_HEADERS }
      );
    }

    const db = adminClient();
    const member = await resolvePortalMember(db, { memberId: memberId || null, phone: phone || null });
    if (!member) {
      return NextResponse.json(
        { ok: false, error: "Member not found." },
        { status: 404, headers: CORS_HEADERS }
      );
    }

    const buf = new Uint8Array(await file.arrayBuffer());
    const result = await uploadChatImageBufferToR2({
      orgId: member.org_id,
      memberId: member.id,
      contentType: file.type || "image/jpeg",
      body: buf,
    });

    return NextResponse.json({ ok: true, ...result }, { status: 200, headers: CORS_HEADERS });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Failed to upload image to Cloudflare R2";
    const status = message.includes("Only ") || message.includes("too large") || message.includes("empty") ? 400 : 500;
    return NextResponse.json({ ok: false, error: message }, { status, headers: CORS_HEADERS });
  }
}
