// lib/server/r2Member.ts
// Server-side Cloudflare R2 helpers for member profile photo uploads.

import { PutObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { s3 } from "@/lib/s3";
import {
  ALLOWED_CHAT_IMAGE_TYPES,
  normalizeChatImageMime,
} from "@/lib/server/r2Chat";

const MAX_PROFILE_PHOTO_MB = 10;

export function validateMemberPhoto(
  contentType: string,
  size: number,
  fileName?: string | null
) {
  const normalized = normalizeChatImageMime(contentType, fileName);
  const rule = ALLOWED_CHAT_IMAGE_TYPES[normalized];
  if (!rule) {
    throw new Error("Only JPG, PNG, WebP, GIF, or HEIC images are allowed for profile photos.");
  }
  if (!Number.isFinite(size) || size <= 0) {
    throw new Error("Photo file cannot be empty.");
  }
  if (size > MAX_PROFILE_PHOTO_MB * 1024 * 1024) {
    throw new Error(`Profile photo is too large. Max size allowed is ${MAX_PROFILE_PHOTO_MB} MB.`);
  }
  return { contentType: normalized, ext: rule.ext };
}

function resolveMemberR2Config() {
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

export async function createMemberPhotoPresignedUrl({
  orgId,
  memberId,
  contentType,
  size,
  fileName,
}: {
  orgId: string;
  memberId: string;
  contentType: string;
  size: number;
  fileName?: string | null;
}) {
  const { contentType: normalized, ext } = validateMemberPhoto(contentType, size, fileName);
  const { bucket, publicBase } = resolveMemberR2Config();
  const key = `${orgId}/members/${memberId}-${crypto.randomUUID()}.${ext}`;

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

export async function uploadMemberPhotoBufferToR2({
  orgId,
  memberId,
  contentType,
  body,
  fileName,
}: {
  orgId: string;
  memberId: string;
  contentType: string;
  body: Uint8Array;
  fileName?: string | null;
}) {
  const { contentType: normalized, ext } = validateMemberPhoto(
    contentType,
    body.byteLength,
    fileName
  );
  const { bucket, publicBase } = resolveMemberR2Config();
  const key = `${orgId}/members/${memberId}-${crypto.randomUUID()}.${ext}`;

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
