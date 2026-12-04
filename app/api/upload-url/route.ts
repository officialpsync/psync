// app/api/upload-url/route.ts
// Issues a short-lived signed URL so the browser can upload a file directly to Cloudflare R2.
// R2 credentials stay on the server; the client only ever sees a one-time URL.

import { NextRequest, NextResponse } from "next/server";
import { S3Client, PutObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { createClient } from "@supabase/supabase-js";

import { marketingImageError } from "@/lib/marketingImages";
import { resolvePermissions } from "@/lib/permissions";
import { normalizeChatAttachmentType } from "@/lib/server/chat";
import {
  ALLOWED_CHAT_FILE_TYPES,
  normalizeChatImageMime,
  sanitizeChatFileName,
} from "@/lib/server/r2Chat";

const r2 = new S3Client({
  region: "auto",
  endpoint: `https://${process.env.R2_ACCOUNT_ID}.r2.cloudflarestorage.com`,
  credentials: {
    accessKeyId: process.env.R2_ACCESS_KEY_ID || process.env.AWS_ACCESS_KEY_ID || "",
    secretAccessKey: process.env.R2_SECRET_ACCESS_KEY || process.env.AWS_SECRET_ACCESS_KEY || "",
  },
});

const ALLOWED: Record<string, { ext: string; maxMb: number }> = {
  ...ALLOWED_CHAT_FILE_TYPES,
  "video/mp4": { ext: "mp4", maxMb: 100 },
  "video/webm": { ext: "webm", maxMb: 100 },
  "video/quicktime": { ext: "mov", maxMb: 100 },
};

const FOLDERS = new Set(["exercises", "support", "tickets", "logos", "members", "products", "programs", "chat"]);

function buildObjectKey(orgId: string, folder: string, ext: string, fileName?: string | null) {
  if (folder === "chat" || folder === "support" || folder === "tickets") {
    return `${orgId}/${folder}/${sanitizeChatFileName(fileName, ext)}`;
  }
  return `${orgId}/${folder}/${crypto.randomUUID()}.${ext}`;
}

const UNSUPPORTED_FILE_MSG =
  "Unsupported file type. Allowed: images, videos (MP4/WebM/MOV), audio, PDF, Word, Excel, PowerPoint, ODT/ODS/ODP, RTF, TXT, CSV, MD, JSON, or ZIP.";

export async function POST(req: NextRequest) {
  if (
    !process.env.R2_BUCKET ||
    !process.env.R2_ACCOUNT_ID ||
    !(process.env.R2_ACCESS_KEY_ID || process.env.AWS_ACCESS_KEY_ID) ||
    !(process.env.R2_SECRET_ACCESS_KEY || process.env.AWS_SECRET_ACCESS_KEY)
  ) {
    return NextResponse.json({ error: "Cloudflare R2 storage is not configured." }, { status: 503 });
  }

  // 1. Who is asking?
  const token = req.headers.get("authorization")?.replace("Bearer ", "");
  if (!token) return NextResponse.json({ error: "Not signed in" }, { status: 401 });

  const supabase = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    { global: { headers: { Authorization: `Bearer ${token}` } } },
  );
  const { data: { user } } = await supabase.auth.getUser(token);
  if (!user) return NextResponse.json({ error: "Not signed in" }, { status: 401 });

  const { data: role } = await supabase.from("user_roles").select("org_id, role, staff_role, permissions").eq("user_id", user.id).single();
  if (!role?.org_id) return NextResponse.json({ error: "No gym found for this account" }, { status: 403 });

  // 2. Multipart server-proxy upload (CORS-safe fallback) vs JSON presigned URL
  const reqType = req.headers.get("content-type") || "";
  if (reqType.includes("multipart/form-data")) {
    const form = await req.formData();
    const file = form.get("file");
    const folder = String(form.get("folder") || "chat").trim();
    const explicitFileName = String(form.get("fileName") || "").trim();
    if (!(file instanceof Blob)) {
      return NextResponse.json({ error: "File is required" }, { status: 400 });
    }
    const blobName = "name" in file && typeof (file as File).name === "string" ? (file as File).name : "";
    const fileName = explicitFileName || blobName || null;
    const contentType = normalizeChatImageMime(file.type, fileName);
    const size = file.size;

    if (folder === "products" || folder === "programs") {
      if (!resolvePermissions(role).permissions.leads) return NextResponse.json({ error: "Marketing access required" }, { status: 403 });
      const error = marketingImageError(contentType, size);
      if (error) return NextResponse.json({ error }, { status: 400 });
      if (!process.env.R2_PUBLIC_URL) return NextResponse.json({ error: "Catalog image public URL is not configured" }, { status: 503 });
    }
    const rule = ALLOWED[contentType];
    if (!rule) {
      return NextResponse.json(
        { error: UNSUPPORTED_FILE_MSG },
        { status: 400 },
      );
    }
    if (!FOLDERS.has(folder)) return NextResponse.json({ error: "Invalid upload folder" }, { status: 400 });
    if (!size || size > rule.maxMb * 1024 * 1024) {
      return NextResponse.json({ error: `File is too large. Max ${rule.maxMb} MB.` }, { status: 400 });
    }

    const key = buildObjectKey(role.org_id, folder, rule.ext, fileName);
    const bodyBuf = new Uint8Array(await file.arrayBuffer());
    await r2.send(
      new PutObjectCommand({
        Bucket: process.env.R2_BUCKET!,
        Key: key,
        ContentType: contentType,
        ContentLength: bodyBuf.byteLength,
        Body: bodyBuf,
      }),
    );

    const publicBase = (process.env.R2_PUBLIC_URL || "").replace(/\/$/, "");
    return NextResponse.json({
      uploadUrl: "",
      publicUrl: publicBase ? `${publicBase}/${key}` : key,
      key,
      contentType,
      attachmentType: normalizeChatAttachmentType(contentType) || "file",
    });
  }

  const { contentType: rawType, size, folder, fileName } = (await req.json()) as {
    contentType: string;
    size: number;
    folder: string;
    fileName?: string;
  };
  const contentType = normalizeChatImageMime(rawType, fileName);
  if (folder === "products" || folder === "programs") {
    if (!resolvePermissions(role).permissions.leads) return NextResponse.json({ error: "Marketing access required" }, { status: 403 });
    const error = marketingImageError(contentType, size);
    if (error) return NextResponse.json({ error }, { status: 400 });
    if (!process.env.R2_PUBLIC_URL) return NextResponse.json({ error: "Catalog image public URL is not configured" }, { status: 503 });
  }
  const rule = ALLOWED[contentType];
  if (!rule) {
    return NextResponse.json(
      { error: UNSUPPORTED_FILE_MSG },
      { status: 400 },
    );
  }
  if (!FOLDERS.has(folder)) return NextResponse.json({ error: "Invalid upload folder" }, { status: 400 });
  if (!size || size > rule.maxMb * 1024 * 1024) {
    return NextResponse.json({ error: `File is too large. Max ${rule.maxMb} MB.` }, { status: 400 });
  }

  // 3. Every file lives under the gym's own folder, so one gym can never overwrite another's files
  const key = buildObjectKey(role.org_id, folder, rule.ext, fileName);

  const uploadUrl = await getSignedUrl(
    r2,
    new PutObjectCommand({ Bucket: process.env.R2_BUCKET!, Key: key, ContentType: contentType, ContentLength: size }),
    { expiresIn: 300 }, // 5 minutes
  );

  const publicBase = (process.env.R2_PUBLIC_URL || "").replace(/\/$/, "");

  return NextResponse.json({
    uploadUrl,
    publicUrl: publicBase ? `${publicBase}/${key}` : key,
    key,
    contentType,
    attachmentType: normalizeChatAttachmentType(contentType) || "file",
  });
}
