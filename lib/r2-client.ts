// lib/r2-client.ts
// Direct client-side uploader to Cloudflare R2 via short-lived presigned URLs.
// Used for logos, member photos, exercise images, support ticket attachments, chat files, etc.

import { createClient } from "@/lib/supabase";

export type R2Folder = "logos" | "members" | "exercises" | "support" | "tickets" | "products" | "programs" | "chat";

/**
 * Uploads an image/media/document file directly to Cloudflare R2 storage.
 * Returns the permanent Cloudflare R2 public URL.
 */
export async function uploadToCloudflareR2(
  file: File,
  folder: R2Folder = "logos"
): Promise<string> {
  const supabase = createClient();
  const { data: { session } } = await supabase.auth.getSession();
  if (!session?.access_token) {
    throw new Error("You must be logged in to upload files to Cloudflare R2.");
  }

  // 1. Get short-lived signed R2 upload URL
  const res = await fetch("/api/upload-url", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${session.access_token}`,
    },
    body: JSON.stringify({
      contentType: file.type,
      fileName: file.name,
      size: file.size,
      folder,
    }),
  });

  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || "Failed to generate Cloudflare R2 upload URL.");
  }

  const { uploadUrl, publicUrl, contentType: signedContentType } = (await res.json()) as {
    uploadUrl: string;
    publicUrl: string;
    contentType?: string;
  };

  // 2. Try uploading directly to Cloudflare R2 bucket via presigned PUT URL
  try {
    const putRes = await fetch(uploadUrl, {
      method: "PUT",
      headers: {
        "Content-Type": signedContentType || file.type || "application/octet-stream",
      },
      body: file,
    });
    if (putRes.ok) {
      return publicUrl;
    }
  } catch {
    // Direct PUT can fail if bucket CORS is not configured for this origin — fall back to server upload
  }

  // 3. CORS-safe server-proxy fallback through /api/upload-url (multipart/form-data)
  const form = new FormData();
  form.append("folder", folder);
  form.append("fileName", file.name || `upload-${Date.now()}`);
  form.append("file", file, file.name || `upload-${Date.now()}`);

  const proxyRes = await fetch("/api/upload-url", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${session.access_token}`,
    },
    body: form,
  });

  if (!proxyRes.ok) {
    const err = await proxyRes.json().catch(() => ({}));
    throw new Error(err.error || `Failed to upload to Cloudflare R2 (status: ${proxyRes.status}).`);
  }

  const proxyData = (await proxyRes.json()) as { publicUrl?: string };
  if (!proxyData.publicUrl) {
    throw new Error("Cloudflare R2 upload did not return a public URL.");
  }

  return proxyData.publicUrl;
}
