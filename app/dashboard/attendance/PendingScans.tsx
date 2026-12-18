"use client";

import { useEffect, useState } from "react";
import { attendanceDay, localDay } from "@/lib/attendance";
import { refreshAttendance } from "../components/useAttendance";

type Scan = { memberId: string; at: string; state: string | null };

export function PendingScans({ orgId, day, members, revision }: {
  orgId: string; day: string; members: Map<string, { full_name: string }>; revision: number;
}) {
  const [pending, setPending] = useState<Scan[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [unavailable, setUnavailable] = useState(false);
  const [retry, setRetry] = useState(0);
  const url = `/api/biometric/attendance/recovery?${new URLSearchParams(attendanceDay(day))}`;

  useEffect(() => {
    if (busy) return;
    const controller = new AbortController();
    const { signal } = controller;
    async function load() {
      if (document.hidden) return;
      try {
        const res = await fetch(url, { signal, cache: "no-store" });
        if (!res.ok) throw new Error();
        const data = await res.json();
        if (!signal.aborted) {
          setPending(data.pending ?? []);
          setUnavailable(false);
          if (!data.pending?.length) setError("");
        }
      } catch {
        if (!signal.aborted) setUnavailable(true);
      }
    }
    void load();
    const timer = day === localDay() ? window.setInterval(load, 60_000) : undefined;
    document.addEventListener("visibilitychange", load);
    return () => {
      controller.abort();
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", load);
    };
  }, [url, day, revision, busy, retry]);

  async function recover() {
    setBusy(true);
    setError("");
    try {
      const res = await fetch(url, { method: "POST" });
      if (!res.ok) throw new Error();
    } catch {
      setError("Couldn’t import all scans. Review the remaining scans and retry.");
    } finally {
      refreshAttendance(orgId);
      setBusy(false);
    }
  }

  if (!pending.length && !error && !unavailable) return null;
  const latest = new Map(pending.map(scan => [scan.memberId, scan]));
  return (
    <section className="ps-card ps-card-body" style={{ marginBottom: 14 }} aria-live="polite">
      {(error || unavailable) && <p role="alert">{error || "Couldn’t check for missing device scans."} <button type="button" className="ps-btn ps-btn--secondary ps-btn--sm"
        onClick={() => { setError(""); setRetry(n => n + 1); }}>Refresh</button></p>}
      {pending.length > 0 && (
        <>
          <h3 className="ps-card-title">Device scans awaiting sync ({pending.length})</h3>
          <p className="ps-card-sub">Latest scan per member. Repeat scans may count as one visit.</p>
          {[...latest.values()].map(scan => (
            <p key={scan.memberId} className="ps-cell" style={{ margin: "10px 0" }}>
              <strong>{members.get(scan.memberId)?.full_name || "Member"}</strong>
              {" · "}{scan.state?.replaceAll("_", " ") || "Scan"}
              {" · "}{new Date(scan.at).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" })}
            </p>
          ))}
          <button type="button" disabled={busy} onClick={recover} className="ps-btn ps-btn--secondary ps-btn--sm">
            {busy ? "Syncing…" : pending.length > 25 ? "Sync next 25 scans" : "Sync scans"}
          </button>
        </>
      )}
    </section>
  );
}
