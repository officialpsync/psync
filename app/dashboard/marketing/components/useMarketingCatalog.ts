"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { createClient } from "@/lib/supabase";
import { useRole } from "../../components/useRole";

type Kind = "products" | "programs";
type Snapshot<T> = { org: string; items: T[]; version: number };
const db = createClient();

async function requestCatalog(org: string, kind: Kind, options: RequestInit = {}) {
  const { data: { session } } = await db.auth.getSession();
  if (!session) throw new Error("Session expired. Log in again.");
  return fetch(`/api/marketing/catalog?kind=${kind}`, {
    ...options,
    cache: "no-store",
    headers: { Authorization: `Bearer ${session.access_token}`, "X-Gym-Id": org, "Content-Type": "application/json" },
  });
}

export function useMarketingCatalog<T extends { id: string; name: string }>(kind: Kind, defaults: T[]) {
  const { org_id: org, permissions } = useRole();
  const [snapshot, setSnapshot] = useState<Snapshot<T> | null>(null);
  const [backend, setBackend] = useState<"postgres" | "redis" | null>(null);
  const [error, setError] = useState("");
  const [legacy, setLegacy] = useState<T[] | null>(null);
  const key = `psync.marketing.${kind}.v1`;
  const current = snapshot?.org === org ? snapshot : null;

  const accept = useCallback((items: T[], version: number) => {
    setSnapshot(old => old?.org === org && old.version > version ? old : { org, items, version });
    setError("");
  }, [org]);

  const refresh = useCallback(async (signal?: AbortSignal) => {
    if (!org || !permissions.leads) return;
    try {
      const response = await requestCatalog(org, kind, { signal });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error);
      if (!signal?.aborted) {
        setBackend(result.backend);
        accept(result.items ?? defaults, result.version);
      }
    } catch (reason) {
      if (!signal?.aborted) setError(reason instanceof Error ? reason.message : `Could not load ${kind}. Please retry.`);
    }
  }, [accept, defaults, kind, org, permissions.leads]);

  useEffect(() => {
    if (!org || !permissions.leads) return;
    const controller = new AbortController();
    const reload = () => { void refresh(controller.signal); };
    reload();
    window.addEventListener("focus", reload);
    return () => {
      controller.abort();
      window.removeEventListener("focus", reload);
    };
  }, [org, permissions.leads, refresh]);

  useEffect(() => {
    if (!org || !permissions.leads || !backend) return;
    const controller = new AbortController();
    const reload = () => { if (!document.hidden) void refresh(controller.signal); };
    const channel = backend === "postgres" ? db.channel(`marketing:${org}:${kind}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "marketing_catalogs", filter: `org_id=eq.${org}` }, event => {
        if ("kind" in event.new && event.new.kind === kind) reload();
      }).subscribe(status => { if (status === "SUBSCRIBED") reload(); }) : null;
    const interval = backend === "redis" ? window.setInterval(reload, 15000) : undefined;
    document.addEventListener("visibilitychange", reload);
    return () => {
      controller.abort();
      document.removeEventListener("visibilitychange", reload);
      window.clearInterval(interval);
      if (channel) void db.removeChannel(channel);
    };
  }, [backend, kind, org, permissions.leads, refresh]);

  useEffect(() => {
    try {
      const raw = localStorage.getItem(key);
      const items = raw && JSON.parse(raw);
      setLegacy(Array.isArray(items) && items.every(item => item && typeof item.id === "string" && typeof item.name === "string")
        && JSON.stringify(items) !== JSON.stringify(defaults) ? items : null);
    } catch { setLegacy(null); }
  }, [defaults, key]);

  const saving = useRef(false);
  const [busy, setBusy] = useState(false);
  async function save(items: T[], version: number) {
    if (!current || !permissions.leads) throw new Error("Wait for the gym catalog to load.");
    if (saving.current) throw new Error("Another change is being saved.");
    saving.current = true;
    setBusy(true);
    try {
      const response = await requestCatalog(org, kind, {
        method: "PUT", body: JSON.stringify({ items, version }),
      });
      const result = await response.json();
      if (!response.ok) {
        if (response.status === 409) await refresh();
        throw new Error(result.error || `Could not save ${kind}. Please retry.`);
      }
      accept(items, result.version);
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }

  async function importLegacy() {
    if (!current || !legacy) return;
    const ids = new Set(current.items.map(item => item.id));
    const items = current.version === 0 ? legacy : [...legacy.filter(item => !ids.has(item.id)), ...current.items];
    if (!window.confirm(`Import this browser’s ${kind} into your current gym? Existing synced items take priority.`)) return;
    await save(items, current.version);
    try { localStorage.removeItem(key); } catch { /* The shared copy has been saved. */ }
    setLegacy(null);
  }

  return { items: current?.items ?? [], version: current?.version ?? 0, ready: !!current, busy, error,
    refresh: () => refresh(), save, hasLegacy: !!legacy, importLegacy };
}
