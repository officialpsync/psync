// lib/server/r2Chat.ts
// Server-side Cloudflare R2 helpers for chat file & image sharing.

import { PutObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { s3 } from "@/lib/s3";
import { normalizeChatAttachmentType } from "@/lib/server/chat";

export const ALLOWED_CHAT_IMAGE_TYPES: Record<string, { ext: string; maxMb: number }> = {
  "image/jpeg": { ext: "jpg", maxMb: 10 },
  "image/jpg": { ext: "jpg", maxMb: 10 },
  "image/png": { ext: "png", maxMb: 10 },
  "image/webp": { ext: "webp", maxMb: 10 },
  "image/gif": { ext: "gif", maxMb: 10 },
  "image/heic": { ext: "heic", maxMb: 10 },
  "image/heif": { ext: "heif", maxMb: 10 },
};

export const ALLOWED_CHAT_FILE_TYPES: Record<string, { ext: string; maxMb: number }> = {
  ...ALLOWED_CHAT_IMAGE_TYPES,
  "video/mp4": { ext: "mp4", maxMb: 50 },
  "video/webm": { ext: "webm", maxMb: 50 },
  "video/quicktime": { ext: "mov", maxMb: 50 },
  "audio/mpeg": { ext: "mp3", maxMb: 25 },
  "audio/mp3": { ext: "mp3", maxMb: 25 },
  "audio/mp4": { ext: "m4a", maxMb: 25 },
  "audio/aac": { ext: "aac", maxMb: 25 },
  "audio/wav": { ext: "wav", maxMb: 25 },
  "audio/ogg": { ext: "ogg", maxMb: 25 },
  "audio/webm": { ext: "weba", maxMb: 25 },
  "application/pdf": { ext: "pdf", maxMb: 25 },
  "text/plain": { ext: "txt", maxMb: 10 },
  "text/csv": { ext: "csv", maxMb: 10 },
  "text/markdown": { ext: "md", maxMb: 10 },
  "application/json": { ext: "json", maxMb: 10 },
  "application/rtf": { ext: "rtf", maxMb: 25 },
  "application/msword": { ext: "doc", maxMb: 25 },
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": { ext: "docx", maxMb: 25 },
  "application/vnd.ms-excel": { ext: "xls", maxMb: 25 },
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": { ext: "xlsx", maxMb: 25 },
  "application/vnd.ms-powerpoint": { ext: "ppt", maxMb: 25 },
  "application/vnd.openxmlformats-officedocument.presentationml.presentation": { ext: "pptx", maxMb: 25 },
  "application/vnd.oasis.opendocument.text": { ext: "odt", maxMb: 25 },
  "application/vnd.oasis.opendocument.spreadsheet": { ext: "ods", maxMb: 25 },
  "application/vnd.oasis.opendocument.presentation": { ext: "odp", maxMb: 25 },
  "application/zip": { ext: "zip", maxMb: 25 },
  "application/x-zip-compressed": { ext: "zip", maxMb: 25 },
};

const EXT_TO_MIME: Record<string, string> = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  gif: "image/gif",
  heic: "image/heic",
  heif: "image/heif",
  mp4: "video/mp4",
  webm: "video/webm",
  mov: "video/quicktime",
  mp3: "audio/mpeg",
  m4a: "audio/mp4",
  aac: "audio/aac",
  wav: "audio/wav",
  ogg: "audio/ogg",
  pdf: "application/pdf",
  txt: "text/plain",
  csv: "text/csv",
  md: "text/markdown",
  json: "application/json",
  rtf: "application/rtf",
  doc: "application/msword",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xls: "application/vnd.ms-excel",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ppt: "application/vnd.ms-powerpoint",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  odt: "application/vnd.oasis.opendocument.text",
  ods: "application/vnd.oasis.opendocument.spreadsheet",
  odp: "application/vnd.oasis.opendocument.presentation",
  zip: "application/zip",
};

const MIME_ALIASES: Record<string, string> = {
  "image/jpg": "image/jpeg",
  "application/x-pdf": "application/pdf",
  "application/acrobat": "application/pdf",
  "applications/vnd.pdf": "application/pdf",
  "text/pdf": "application/pdf",
  "text/comma-separated-values": "text/csv",
  "application/csv": "text/csv",
  "application/x-csv": "text/csv",
  "text/rtf": "application/rtf",
  "application/x-zip": "application/zip",
};

export function normalizeChatImageMime(raw: string | null | undefined, fileName?: string | null): string {
  const clean = String(raw || "").split(";")[0].trim().toLowerCase();
  const aliased = MIME_ALIASES[clean] || clean;
  if (aliased && aliased !== "application/octet-stream") return aliased;
  if (fileName) {
    const ext = String(fileName).split(".").pop()?.trim().toLowerCase() || "";
    if (EXT_TO_MIME[ext]) return EXT_TO_MIME[ext];
  }
  return aliased;
}

export function sanitizeChatFileName(fileName: string | null | undefined, ext: string): string {
  const uuid = crypto.randomUUID();
  if (!fileName) return `${uuid}.${ext}`;
  const rawBase = String(fileName)
    .split(/[\\/]/)
    .pop()
    ?.replace(/\.[^.]+$/, "")
    .replace(/[^a-zA-Z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
  return rawBase ? `${uuid}-${rawBase}.${ext}` : `${uuid}.${ext}`;
}

export function validateChatFile(contentType: string, size: number, fileName?: string | null) {
  const normalized = normalizeChatImageMime(contentType, fileName);
  const rule = ALLOWED_CHAT_FILE_TYPES[normalized];
  if (!rule) {
    throw new Error(
      "Unsupported file type. Allowed: images, videos (MP4/WebM/MOV), audio, PDF, Word, Excel, PowerPoint, TXT, CSV, or ZIP."
    );
  }
  if (!Number.isFinite(size) || size <= 0) {
    throw new Error("File cannot be empty.");
  }
  if (size > rule.maxMb * 1024 * 1024) {
    throw new Error(`File is too large. Max size allowed is ${rule.maxMb} MB.`);
  }
  return {
    contentType: normalized,
    attachmentType: normalizeChatAttachmentType(normalized) || "file",
    rule,
  };
}

export function validateChatImage(contentType: string, size: number) {
  return validateChatFile(contentType, size);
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

export async function createChatFilePresignedUrl({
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
  const { contentType: normalized, attachmentType, rule } = validateChatFile(contentType, size, fileName);
  const { bucket, publicBase } = resolveR2Config();
  const safeName = sanitizeChatFileName(fileName, rule.ext);
  const key = `${orgId}/chat/${memberId}/${safeName}`;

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
  return { uploadUrl, publicUrl, key, contentType: normalized, attachmentType };
}

export async function uploadChatFileBufferToR2({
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
  const { contentType: normalized, attachmentType, rule } = validateChatFile(
    contentType,
    body.byteLength,
    fileName
  );
  const { bucket, publicBase } = resolveR2Config();
  const safeName = sanitizeChatFileName(fileName, rule.ext);
  const key = `${orgId}/chat/${memberId}/${safeName}`;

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
  return { publicUrl, key, contentType: normalized, attachmentType };
}

export const createChatImagePresignedUrl = createChatFilePresignedUrl;
export const uploadChatImageBufferToR2 = uploadChatFileBufferToR2;
