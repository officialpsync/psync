// app/api/portal/profile/photo/route.ts
// Persists or removes a member's R2 profile photo URL on members.photo_url.

import { NextRequest, NextResponse } from "next/server";
import { adminClient } from "@/lib/server/auth";
import { resolvePortalMember } from "@/lib/server/portalMember";

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, DELETE, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization",
  "Cache-Control": "no-store",
};

export async function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: CORS_HEADERS });
}

function isValidPhotoUrl(url: string): boolean {
  if (!url || url.length > 2048) return false;
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" || parsed.protocol === "http:";
  } catch {
    return false;
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => null);
    const action = typeof body?.action === "string" ? body.action.trim().toLowerCase() : "set";
    const memberId = body?.memberId || body?.m;
    const phone = body?.phone;

    if (!memberId && !phone) {
      return NextResponse.json(
        { ok: false, error: "memberId or phone is required." },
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

    if (action === "remove") {
      const { data: updated, error } = await db
        .from("members")
        .update({ photo_url: null })
        .eq("id", member.id)
        .select("*, branches(name, address, phone)")
        .single();
      if (error) throw error;
      return NextResponse.json(
        { ok: true, photoUrl: null, member: updated },
        { status: 200, headers: CORS_HEADERS }
      );
    }

    const rawUrl = typeof body?.photoUrl === "string" ? body.photoUrl.trim() : "";
    if (!isValidPhotoUrl(rawUrl)) {
      return NextResponse.json(
        { ok: false, error: "A valid photoUrl is required." },
        { status: 400, headers: CORS_HEADERS }
      );
    }

    const { data: updated, error } = await db
      .from("members")
      .update({ photo_url: rawUrl })
      .eq("id", member.id)
      .select("*, branches(name, address, phone)")
      .single();
    if (error) throw error;

    return NextResponse.json(
      { ok: true, photoUrl: rawUrl, member: updated },
      { status: 200, headers: CORS_HEADERS }
    );
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Failed to update profile photo";
    return NextResponse.json({ ok: false, error: message }, { status: 500, headers: CORS_HEADERS });
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url);
    const memberId = searchParams.get("m") || searchParams.get("memberId");
    const phone = searchParams.get("phone");

    if (!memberId && !phone) {
      return NextResponse.json(
        { ok: false, error: "memberId or phone is required." },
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

    const { data: updated, error } = await db
      .from("members")
      .update({ photo_url: null })
      .eq("id", member.id)
      .select("*, branches(name, address, phone)")
      .single();
    if (error) throw error;

    return NextResponse.json(
      { ok: true, photoUrl: null, member: updated },
      { status: 200, headers: CORS_HEADERS }
    );
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Failed to remove profile photo";
    return NextResponse.json({ ok: false, error: message }, { status: 500, headers: CORS_HEADERS });
  }
}
