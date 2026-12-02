// lib/server/r2Chat.ts
// Server-side Cloudflare R2 helpers for chat image sharing.

import { PutObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { s3 } from "@/lib/s3";

export const ALLOWED_CHAT_IMAGE_TYPES: Record<string, { ext: string; maxMb: number }> = {
  "image/jpeg": { ext: "jpg", maxMb: 10 },
  "image/jpg": { ext: "jpg", maxMb: 10 },
  "image/png": { ext: "png", maxMb: 10 },
  "image/webp": { ext: "webp", maxMb: 10 },
  "image/gif": { ext: "gif", maxMb: 10 },
  "image/heic": { ext: "heic", maxMb: 10 },
  "image/heif": { ext: "heif", maxMb: 10 },
};

export function normalizeChatImageMime(raw: string | null | undefined): string {
  const clean = String(raw || "").split(";")[0].trim().toLowerCase();
  if (clean === "image/jpg") return "image/jpeg";
  return clean;
}

export function validateChatImage(contentType: string, size: number) {
  const normalized = normalizeChatImageMime(contentType);
  const rule = ALLOWED_CHAT_IMAGE_TYPES[normalized];
  if (!rule) {
    throw new Error("Only JPG, PNG, WebP, GIF, or HEIC images are allowed in chat.");
  }
  if (!Number.isFinite(size) || size <= 0) {
    throw new Error("Image file cannot be empty.");
  }
  if (size > rule.maxMb * 1024 * 1024) {
    throw new Error(`Image is too large. Max size allowed is ${rule.maxMb} MB.`);
  }
  return { contentType: normalized, rule };
}

function resolveR2Config() {
  const bucket = process.env.R2_BUCKET;
  const accountId = process.env.R2_ACCOUNT_ID;
  const accessKeyId = process.env.R2_ACCESS_KEY_ID || process.env.AWS_ACCESS_KEY_ID;
  const secretAccessKey = process.env.R2_SECRET_ACCESS_KEY || process.env.AWS_SECRET_ACCESS_KEY;

  if (!bucket || !accountId || !accessKeyId || !secretAccessKey) {
    throw new Error("Cloudflare R2 storage is not configured.");
  }

  const publicBase = (process.env.R2_PUBLIC_URL || "").replace(/\/$/, "");
  return { bucket, publicBase };
}

export async function createChatImagePresignedUrl({
  orgId,
  memberId,
  contentType,
  size,
}: {
  orgId: string;
  memberId: string;
  contentType: string;
  size: number;
}) {
  const { contentType: normalized, rule } = validateChatImage(contentType, size);
  const { bucket, publicBase } = resolveR2Config();
  const key = `${orgId}/chat/${memberId}/${crypto.randomUUID()}.${rule.ext}`;

  const uploadUrl = await getSignedUrl(
    s3,
    new PutObjectCommand({
      Bucket: bucket,
      Key: key,
      ContentType: normalized,
      ContentLength: size,
    }),
    { expiresIn: 600 }
  );

  const publicUrl = publicBase ? `${publicBase}/${key}` : key;
  return { uploadUrl, publicUrl, key, contentType: normalized };
}

export async function uploadChatImageBufferToR2({
  orgId,
  memberId,
  contentType,
  body,
}: {
  orgId: string;
  memberId: string;
  contentType: string;
  body: Uint8Array;
}) {
  const { contentType: normalized, rule } = validateChatImage(contentType, body.byteLength);
  const { bucket, publicBase } = resolveR2Config();
  const key = `${orgId}/chat/${memberId}/${crypto.randomUUID()}.${rule.ext}`;

  await s3.send(
    new PutObjectCommand({
      Bucket: bucket,
      Key: key,
      ContentType: normalized,
      ContentLength: body.byteLength,
      Body: body,
    })
  );

  const publicUrl = publicBase ? `${publicBase}/${key}` : key;
  return { publicUrl, key, contentType: normalized };
}
