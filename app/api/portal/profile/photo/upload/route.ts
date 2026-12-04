// app/api/portal/profile/photo/upload/route.ts
// Multipart server-proxy upload to Cloudflare R2 for member profile photos.
// Also updates members.photo_url by default so mobile & dashboard stay synced immediately.

import { NextRequest, NextResponse } from "next/server";
import { adminClient } from "@/lib/server/auth";
import { resolvePortalMember } from "@/lib/server/portalMember";
import { uploadMemberPhotoBufferToR2 } from "@/lib/server/r2Member";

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
    const explicitFileName = String(form.get("fileName") || "").trim();
    const autoSave = String(form.get("autoSave") || "true").trim().toLowerCase() !== "false";

    if ((!memberId && !phone) || !(file instanceof Blob)) {
      return NextResponse.json(
        { ok: false, error: "memberId and file are required." },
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

    const blobName = "name" in file && typeof (file as File).name === "string" ? (file as File).name : "";
    const fileName = explicitFileName || blobName || null;

    const buf = new Uint8Array(await file.arrayBuffer());
    const result = await uploadMemberPhotoBufferToR2({
      orgId: member.org_id,
      memberId: member.id,
      contentType: file.type || "",
      body: buf,
      fileName,
    });

    const photoUrl = `${result.publicUrl}?v=${Date.now()}`;
    let updatedMember: Record<string, unknown> | null = null;

    if (autoSave) {
      const { data: saved, error: dbErr } = await db
        .from("members")
        .update({ photo_url: photoUrl })
        .eq("id", member.id)
        .select("*, branches(name, address, phone)")
        .single();
      if (dbErr) throw dbErr;
      updatedMember = saved;
    }

    return NextResponse.json(
      {
        ok: true,
        ...result,
        photoUrl,
        ...(updatedMember ? { member: updatedMember } : {}),
      },
      { status: 200, headers: CORS_HEADERS }
    );
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Failed to upload photo to Cloudflare R2";
    const status =
      message.includes("Only ") ||
      message.includes("too large") ||
      message.includes("empty")
        ? 400
        : 500;
    return NextResponse.json({ ok: false, error: message }, { status, headers: CORS_HEADERS });
  }
}
