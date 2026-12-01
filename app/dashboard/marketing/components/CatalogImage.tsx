"use client";

import { useEffect, useId, useRef, useState } from "react";
import { marketingImageError, marketingImageTypes } from "@/lib/marketingImages";
import { uploadToCloudflareR2 } from "@/lib/r2-client";
import "./catalog-image.css";

export function useCatalogImage(folder: "products" | "programs") {
  const [file, setFile] = useState<File | null>(null);
  const [url, setUrl] = useState("");
  const uploaded = useRef<{ file: File; url: string } | null>(null);

  function reset(existing = "") {
    setUrl(existing);
    setFile(null);
    uploaded.current = null;
  }

  async function persist() {
    if (!file) return url || undefined;
    if (uploaded.current?.file === file) return uploaded.current.url;
    const publicUrl = await uploadToCloudflareR2(file, folder);
    uploaded.current = { file, url: publicUrl };
    return publicUrl;
  }
  return { file, url, setFile, reset, persist };
}

export function CatalogImageField({ label, draft }: { label: string; draft: ReturnType<typeof useCatalogImage> }) {
  const id = useId();
  const [preview, setPreview] = useState("");
  const [error, setError] = useState("");
  useEffect(() => {
    if (!draft.file) { setPreview(""); return; }
    const src = URL.createObjectURL(draft.file);
    setPreview(src);
    return () => URL.revokeObjectURL(src);
  }, [draft.file]);
  const src = draft.file ? preview : draft.url;
  return (
    <div className="catalog-image-field">
      <label htmlFor={id}>{label} image <small>(optional)</small></label>
      {src && <img className="catalog-image-preview" src={src} alt={`${label} preview`} />}
      <input id={id} type="file" accept={marketingImageTypes.join(",")} aria-describedby={id + "-help"}
        onChange={event => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (!file) return;
          const message = marketingImageError(file.type, file.size);
          setError(message ?? "");
          if (!message) draft.setFile(file);
        }} />
      <small id={id + "-help"}>JPG, PNG, WebP or GIF · Up to 10 MB</small>
      {(draft.file || draft.url) && <button type="button" className="ps-btn ps-btn--secondary ps-btn--sm"
        onClick={() => { draft.reset(); setError(""); }}>Remove image</button>}
      {error && <span role="alert">{error}</span>}
    </div>
  );
}
