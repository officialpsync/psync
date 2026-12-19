"use client";

import { useEffect, useState } from "react";
import { localDay } from "@/lib/attendance";
import type { Shift } from "@/lib/staffAttendance";
import type { DateBounds } from "@/lib/reportDateRange";

export function useStaffAttendance(org: string, range: string | DateBounds = "") {
  const [today, setToday] = useState("");
  const date = typeof range === "string" ? range || today : "";
  const url = typeof range === "string"
    ? date && `/api/staff/attendance?start=${date}&end=${date}`
    : range ? `/api/staff/attendance?start=${range.start}&end=${new Date(Date.parse(range.until) - 86400000).toISOString().slice(0, 10)}`
    : "/api/staff/attendance";
  const [result, setResult] = useState<{ org: string; url: string; rows: Shift[]; error: boolean }>();
  useEffect(() => {
    if (!org) return;
    let current: AbortController | undefined;
    function load() {
      if (document.hidden) return;
      setToday(localDay());
      if (!url) return;
      current?.abort();
      const controller = new AbortController();
      current = controller;
      fetch(url, { cache: "no-store", signal: controller.signal }).then(async response => {
        if (!response.ok) throw new Error();
        const data = await response.json();
        if (!Array.isArray(data.shifts)) throw new Error();
        if (!controller.signal.aborted) setResult({ org, url, rows: data.shifts, error: false });
      }).catch(() => {
        if (!controller.signal.aborted) setResult(prev => ({
          org, url, rows: prev?.org === org && prev.url === url ? prev.rows : [], error: true,
        }));
      });
    }
    load();
    const timer = window.setInterval(load, date ? 15000 : 60000);
    window.addEventListener("focus", load);
    document.addEventListener("visibilitychange", load);
    const channel = typeof BroadcastChannel !== "undefined" ? new BroadcastChannel("psync.staff." + org) : null;
    if (channel) channel.onmessage = load;
    return () => {
      current?.abort();
      window.clearInterval(timer);
      window.removeEventListener("focus", load);
      document.removeEventListener("visibilitychange", load);
      channel?.close();
    };
  }, [org, url, date]);
  const loaded = result?.org === org && result.url === url ? result : null;
  function refresh() {
    if (typeof BroadcastChannel !== "undefined") {
      const channel = new BroadcastChannel("psync.staff." + org);
      channel.postMessage("refresh");
      channel.close();
    } else window.dispatchEvent(new Event("focus"));
  }
  return { date, today, rows: loaded?.rows, error: loaded?.error, refresh };
}
