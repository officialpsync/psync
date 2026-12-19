"use client";

import { useCallback, useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";
import { reportRows, withDateBounds, type DateBounds } from "@/lib/reportDateRange";
import { attendanceDay, localDay, isInGym, type Visit } from "@/lib/attendance";

// Share one change stream between the top bar and the page. A burst of device
// punches should trigger one refresh, even when several panels are mounted.
type Listener = () => void;
const streams = new Map<string, ReturnType<typeof createStream>>();

function createStream(orgId: string) {
  const listeners = new Set<Listener>();
  let timer: number | undefined;
  let day = localDay();
  let connected = false;
  function refresh() {
    if (timer !== undefined || document.hidden) return;
    timer = window.setTimeout(() => {
      timer = undefined;
      listeners.forEach(load => load());
    }, 150);
  }
  const channel = supabase.channel(`attendance-live-${orgId}`)
    .on("postgres_changes", {
      event: "*", schema: "public", table: "attendance_logs", filter: `org_id=eq.${orgId}`,
    }, refresh)
    .subscribe(status => {
      connected = status === "SUBSCRIBED";
      if (connected) refresh(); // Close the gap between the initial read and subscription.
    });
  window.addEventListener("focus", refresh);
  document.addEventListener("visibilitychange", refresh);
  const interval = window.setInterval(() => {
    const today = localDay();
    if (!connected || day !== today) refresh();
    day = today;
  }, 30_000);
  return {
    listeners, refresh,
    dispose() {
      window.clearTimeout(timer);
      window.clearInterval(interval);
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
      void supabase.removeChannel(channel);
    },
  };
}

export function refreshAttendance(orgId: string) {
  streams.get(orgId)?.refresh();
}

type Read<T> = (orgId: string, signal: AbortSignal) => Promise<T>;

export function useAttendance<T>(orgId: string | null | undefined, read: Read<T>) {
  const [result, setResult] = useState<{ orgId: string; read: Read<T>; data?: T; failed: boolean }>();
  useEffect(() => {
    if (!orgId) return;
    const stream = streams.get(orgId) ?? createStream(orgId);
    streams.set(orgId, stream);
    const controller = new AbortController();
    const { signal } = controller;
    let running = false;
    let queued = false;
    async function load() {
      if (!orgId || signal.aborted) return;
      if (running) { queued = true; return; }
      running = true;
      do {
        queued = false;
        try {
          const data = await read(orgId, signal);
          if (!signal.aborted) setResult({ orgId, read, data, failed: false });
        } catch (error) {
          if (signal.aborted) return;
          console.error("Attendance refresh failed", error);
          setResult(prev => ({
            orgId, read, failed: true,
            data: prev?.orgId === orgId && prev.read === read ? prev.data : undefined,
          }));
        }
      } while (queued && !signal.aborted);
      running = false;
    }
    stream.listeners.add(load);
    void load();
    return () => {
      controller.abort();
      stream.listeners.delete(load);
      if (!stream.listeners.size) {
        streams.delete(orgId);
        stream.dispose();
      }
    };
  }, [orgId, read]);
  return result && result.orgId === orgId && result.read === read ? result : undefined;
}

export async function readVisits(orgId: string, start: string, until: string, signal: AbortSignal): Promise<Visit[]> {
  const result = await reportRows(() => supabase.from("attendance_logs")
    .select("id, member_id, check_in_at, check_out_at, method")
    .eq("org_id", orgId).gte("check_in_at", start).lt("check_in_at", until)
    .order("check_in_at", { ascending: false }).abortSignal(signal), signal);
  return result.data;
}

export async function recordVisit(orgId: string, memberId: string, openId?: string) {
  const now = new Date().toISOString();
  const logs = supabase.from("attendance_logs");
  try {
    if (openId) {
      const { data, error } = await logs.update({ check_out_at: now })
        .eq("org_id", orgId).eq("member_id", memberId).eq("id", openId)
        .is("check_out_at", null).select("id").single();
      return !error && !!data;
    }
    // Recheck after a stale tab or a simultaneous gateway punch.
    const { start, until } = attendanceDay(localDay(new Date(now)));
    const { data, error } = await logs.select("id").eq("org_id", orgId).eq("member_id", memberId)
      .gte("check_in_at", start).lt("check_in_at", until).is("check_out_at", null).limit(1);
    if (error || data?.length) return false;
    const visit = { org_id: orgId, member_id: memberId, method: "manual", check_in_at: now };
    const insert = await logs.insert(visit);
    if (!insert.error) return true;
    if (insert.error.code !== "23502" || !insert.error.message.includes("branch_id")) return false;
    // Some gyms require a branch for manual visits too. Use the member's
    // actual branch, or the only branch when their profile has none.
    const member = await supabase.from("members").select("branch_id")
      .eq("org_id", orgId).eq("id", memberId).single();
    if (!member.data) return false;
    let branchId = member.data.branch_id;
    if (!branchId) {
      const branches = await supabase.from("branches").select("id").eq("org_id", orgId).limit(2);
      if (branches.data?.length !== 1) return false;
      branchId = branches.data[0].id;
    }
    const retry = await supabase.from("attendance_logs").insert({ ...visit, branch_id: branchId });
    return !retry.error;
  } catch {
    return false;
  } finally {
    refreshAttendance(orgId);
  }
}

type ActivityVisit = Visit & { members: { full_name: string } | null };

// The top bar shows recent arrivals. The full activity page follows its UTC report range.
export function useCheckInActivity(orgId: string | null, bounds?: DateBounds) {
  const read = useCallback(async (oid: string, signal: AbortSignal) => {
    const query = () => withDateBounds(supabase.from("attendance_logs")
      .select("id, check_in_at, check_out_at, method, member_id, members(full_name)")
      .eq("org_id", oid).order("check_in_at", { ascending: false }), "check_in_at", bounds ?? null)
      .abortSignal(signal);
    const result = bounds === undefined ? await query().limit(20) : await reportRows(query, signal);
    if (result.error) throw result.error;
    return (result.data as unknown as ActivityVisit[]).map(visit => {
      const name = visit.members?.full_name || "Member";
      const live = isInGym(visit);
      const status = live ? "In gym" : visit.check_out_at ? "Checked out" : "No checkout";
      return {
        id: `att-${visit.id}`, category: "check_in" as const,
        title: `${name} checked in`,
        desc: `${visit.method?.replaceAll("_", " ") || "Check-in"} · ${status}`,
        memberName: name, memberId: visit.member_id, timestamp: visit.check_in_at,
        metaBadge: status, isLive: live,
      };
    });
  }, [bounds]);
  return useAttendance(orgId, read);
}
