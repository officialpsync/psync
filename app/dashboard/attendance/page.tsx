"use client";

import { useEffect, useState, useCallback, useMemo } from "react";
import { supabase } from "@/lib/supabase";
import { attendanceDay, isInGym, localDay, summarizeAttendance, type Visit } from "@/lib/attendance";
import { reportRows } from "@/lib/reportDateRange";
import { useRole } from "../components/useRole";
import { readVisits, recordVisit, refreshAttendance, useAttendance } from "../components/useAttendance";
import { Search, LogIn, LogOut, UserCheck } from "lucide-react";
import { Avatar, cols, Skeleton, useToast } from "../components/ui";
import { PendingScans } from "./PendingScans";
import { BiometricSyncPanel } from "../components/BiometricSyncPanel";

type Member = {
  id: string; full_name: string; phone: string | null; photo_url?: string | null;
  biometric_pin?: string | null; member_code?: string | null;
};

async function readDay(orgId: string, day: string, signal: AbortSignal): Promise<Visit[]> {
  const { start, until } = attendanceDay(day);
  return readVisits(orgId, start, until, signal);
}

async function readMembers(orgId: string, signal: AbortSignal) {
  const columns = ["id", "full_name", "phone", "photo_url", "biometric_pin", "member_code"];
  while (true) {
    try {
      const result = await reportRows(() => supabase.from("members")
        .select(columns.join(",")).eq("org_id", orgId).order("full_name").abortSignal(signal), signal);
      return result.data as unknown as Member[];
    } catch (error) {
      // Older installations may lack optional member fields.
      const message = (error as { message?: string }).message ?? "";
      const index = columns.findIndex((column, i) => i >= 3 && message.includes(column));
      if (index < 0) throw error;
      columns.splice(index, 1);
    }
  }
}

const LOG_ROW = cols("minmax(0,2fr) minmax(0,1fr) minmax(0,1fr) minmax(0,1fr) 120px", "minmax(0,1fr) auto");
const PICK_ROW = cols("minmax(0,1fr) auto", "minmax(0,1fr) auto");

function formatMethodLabel(method: string | null): string | null {
  if (!method) return null;
  if (method.startsWith("biometric_")) {
    const kind = method.slice("biometric_".length).replace(/_/g, " ");
    return "Biometric · " + kind;
  }
  return method.charAt(0).toUpperCase() + method.slice(1);
}

function formatTime(iso: string) {
  return new Date(iso).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", hour12: true });
}

function duration(inTime: string, outTime: string | null) {
  if (!outTime) return null;
  const mins = Math.round((new Date(outTime).getTime() - new Date(inTime).getTime()) / 60000);
  if (mins < 60) return `${mins}m`;
  return `${Math.floor(mins / 60)}h ${mins % 60}m`;
}

// Shows whether this member is bound to a biometric PIN on the gateway.
function BindingBadge({ pin }: { pin?: string | null }) {
  return (
    <span
      className={`ps-badge${pin ? " ps-badge--green" : ""}`}
      style={{ fontSize: 11 }}
      title={pin ? `Bound to PIN ${pin}` : "Not bound to a biometric PIN yet"}
    >
      {pin ? `PIN ${pin}` : "No PIN"}
    </span>
  );
}

export default function AttendancePage() {
  const { org_id: orgId, loading: roleLoading, permissions } = useRole();
  const [historyDay, setHistoryDay] = useState("");
  const [directory, setDirectory] = useState<{ orgId: string; members: Member[] }>();
  const members = directory?.orgId === orgId ? directory.members : [];
  const [memberError, setMemberError] = useState(false);
  const [revision, setRevision] = useState(0);
  const [search, setSearch] = useState("");
  const [memberSearch, setMemberSearch] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);
  const { toast, show } = useToast();

  const read = useCallback(async (oid: string, signal: AbortSignal) => {
    const today = localDay();
    const day = historyDay || today;
    const current = readDay(oid, today, signal);
    const [todayLogs, logs] = await Promise.all([current, day === today ? current : readDay(oid, day, signal)]);
    return { today, logs, todayLogs, insideIds: summarizeAttendance(todayLogs).inside };
  }, [historyDay]);
  const result = useAttendance(orgId, read);
  const loading = roleLoading || (!!orgId && !result);
  const failed = (!roleLoading && !orgId) || result?.failed;
  const { today, logs, todayLogs } = result?.data ?? { today: "", logs: [], todayLogs: [] };
  const insideIds = result?.data?.insideIds ?? new Set<string>();

  useEffect(() => {
    if (!orgId) return;
    const controller = new AbortController();
    readMembers(orgId, controller.signal).then(rows => {
      if (controller.signal.aborted) return;
      setDirectory({ orgId, members: rows });
      setMemberError(false);
    }).catch(() => {
      if (!controller.signal.aborted) setMemberError(true);
    });
    return () => controller.abort();
  }, [orgId, revision]);
  const byId = useMemo(() => new Map(directory?.orgId === orgId ? directory.members.map(m => [m.id, m]) : []), [orgId, directory]);

  function reload() {
    refreshAttendance(orgId);
    setRevision(n => n + 1);
  }

  async function saveVisit(memberId: string, name: string, openId?: string) {
    if (!orgId || busyId) return;
    setBusyId(openId || memberId);
    const saved = await recordVisit(orgId, memberId, openId);
    setBusyId(null);
    if (!saved) {
      show(`Couldn't check ${openId ? "out" : "in"}. Review the log and try again.`, "error");
      return;
    }
    if (!openId) {
      setMemberSearch("");
      setSearch("");
      setHistoryDay("");
    }
    show(`${name.split(" ")[0]} checked ${openId ? "out" : "in"}`);
  }

  const mq = memberSearch.trim().toLowerCase();
  const matches = mq.length > 0
    ? members
        .filter(
          (m) =>
            m.full_name.toLowerCase().includes(mq) ||
            (m.phone || "").includes(mq) ||
            (m.biometric_pin || "").toLowerCase() === mq ||
            (m.member_code || "").toLowerCase().includes(mq)
        )
        .slice(0, 6)
    : [];

  const query = search.trim().toLowerCase();
  const filteredLogs = logs.filter(log => {
    const m = byId.get(log.member_id);
    return !query || [m?.full_name, m?.phone, m?.member_code, m?.biometric_pin, log.method]
      .some(value => value?.toLowerCase().includes(query));
  });
  const insideCount = insideIds.size;

  return (
    <div className="ps-page">
      <header className="ps-header">
        <div className="ps-header-text">
          <h1 className="ps-title">Attendance</h1>
          <p className="ps-subtitle" aria-live="polite">
            {!result?.data ? "\u00a0" : `${todayLogs.length} check-in${todayLogs.length === 1 ? "" : "s"} today, ${insideCount} in the gym now`}
          </p>
        </div>
      </header>

      {(failed || memberError) && (
        <div role="alert">
          {failed ? "Couldn’t refresh attendance." : "Couldn’t refresh member details."}{" "}
          <button type="button" className="ps-btn ps-btn--secondary ps-btn--sm" onClick={reload}>Retry</button>
        </div>
      )}

      {/* Check-in */}
      <section className="ps-card">
        <div className="ps-card-body" style={{ paddingBottom: matches.length || mq.length > 0 ? 12 : undefined }}>
          <div className="ps-card-head" style={{ marginBottom: 14 }}>
            <div>
              <h2 className="ps-card-title">Check someone in</h2>
              <p className="ps-card-sub">Search by name, phone, member code, or biometric PIN.</p>
            </div>
          </div>
          <div className="ps-input-wrap">
            <span className="ps-input-icon"><Search size={16} /></span>
            <input
              className="ps-input ps-input--icon"
              type="search"
              enterKeyHint="search"
              value={memberSearch}
              onChange={(e) => setMemberSearch(e.target.value)}
              placeholder="Start typing a name or PIN"
              aria-label="Find member to check in"
            />
          </div>
        </div>

        {mq.length > 0 && (
          <div style={{ borderTop: "1px solid var(--separator)" }}>
            {directory?.orgId !== orgId && !memberError ? (
              <div className="ps-cell" style={{ padding: "16px 24px" }}>Loading members…</div>
            ) : matches.length === 0 ? (
              <div className="ps-cell" style={{ padding: "16px 24px", color: "var(--text-tertiary)" }}>
                No members match “{memberSearch.trim()}”.
              </div>
            ) : (
              matches.map((m) => {
                const inside = insideIds.has(m.id);
                return (
                  <div key={m.id} className="ps-row" style={{ ...PICK_ROW, "--inset": "68px", "--inset-sm": "64px" } as React.CSSProperties}>
                    <div className="ps-person">
                      <Avatar name={m.full_name} src={m.photo_url} />
                      <div>
                        <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                          <span className="ps-cell-title">{m.full_name}</span>
                          <BindingBadge pin={m.biometric_pin} />
                        </div>
                        <div className="ps-cell-sub">
                          {m.phone || "No phone"}
                          {m.member_code ? ` · ${m.member_code}` : ""}
                        </div>
                      </div>
                    </div>
                    {inside ? (
                      <span className="ps-badge ps-badge--green"><span className="ps-dot" />In gym</span>
                    ) : (
                      <button
                        type="button"
                        className="ps-btn ps-btn--success ps-btn--sm"
                        onClick={() => saveVisit(m.id, m.full_name)}
                        disabled={!!busyId || !result?.data || failed}
                      >
                        <LogIn size={14} strokeWidth={2.4} /> {busyId === m.id ? "Checking in…" : "Check in"}
                      </button>
                    )}
                  </div>
                );
              })
            )}
          </div>
        )}
      </section>

      <section className="ps-section" style={{ marginBottom: 24 }}>
        <div className="ps-section-head" style={{ alignItems: "center", flexWrap: "wrap", gap: 10 }}>
          <h2 className="ps-section-title">{historyDay ? "Check-ins" : "Today’s check-ins"}{result?.data && ` (${logs.length})`}</h2>
          <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
            {historyDay && <button type="button" className="ps-btn ps-btn--secondary ps-btn--sm" onClick={() => setHistoryDay("")}>Today</button>}
            <input className="ps-input" type="date" aria-label="Check-in date" max={today || undefined}
              style={{ height: 36, width: 158 }} value={historyDay || today}
              onChange={e => {
                const value = e.target.value;
                if (value <= today) setHistoryDay(value === today ? "" : value);
              }} />
          </div>
          <div className="ps-input-wrap" style={{ width: 220, maxWidth: "100%" }}>
            <span className="ps-input-icon"><Search size={14} /></span>
            <input
              className="ps-input ps-input--icon"
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter check-ins"
              aria-label="Filter check-ins"
              style={{ height: 36 }}
            />
          </div>
        </div>

        {orgId && permissions.attendance && (historyDay || today) && (
          <PendingScans key={`${orgId}-${historyDay || today}`} day={historyDay || today}
            orgId={orgId} members={byId} revision={revision} />
        )}

        <div className="ps-list" style={{ maxHeight: "65vh", overflowY: "auto" }}>
          <div className="ps-list-head" style={{ ...LOG_ROW, position: "sticky", top: 0, background: "var(--surface)", zIndex: 1 }}>
            <span>Member</span><span>Checked in</span><span>Checked out</span><span>Duration</span><span />
          </div>

          {loading ? (
            Array.from({ length: 3 }).map((_, i) => (
              <div key={i} className="ps-row" style={{ ...LOG_ROW, "--inset": "68px", "--inset-sm": "64px" } as React.CSSProperties}>
                <div className="ps-person">
                  <Skeleton w={36} h={36} r={18} />
                  <Skeleton w={120} h={13} />
                </div>
                <span className="ps-hide-sm"><Skeleton w={60} h={12} /></span>
                <span className="ps-hide-sm"><Skeleton w={60} h={12} /></span>
                <span className="ps-hide-sm"><Skeleton w={40} h={12} /></span>
                <Skeleton w={80} h={28} r={14} />
              </div>
            ))
          ) : !result?.data ? null : filteredLogs.length === 0 ? (
            <div className="ps-empty">
              <div className="ps-empty-icon"><UserCheck size={22} /></div>
              <div className="ps-empty-title">{logs.length ? "No matches" : historyDay ? "No check-ins on this date" : "No check-ins yet today"}</div>
              <div className="ps-empty-text">
                {logs.length ? "Try a different search." : historyDay ? "Try another date." : "Search for a member above to check them in."}
              </div>
            </div>
          ) : (
            filteredLogs.map((log) => {
              const isOpen = isInGym(log, today);
              const member = byId.get(log.member_id);
              const dur = duration(log.check_in_at, log.check_out_at);
              const name = member?.full_name || (directory?.orgId === orgId || memberError ? "Unknown member" : "Loading member…");
              const methodLabel = formatMethodLabel(log.method);
              return (
                <div
                  key={log.id}
                  className={`ps-row${isOpen ? " ps-row--live" : ""}`}
                  style={{ ...LOG_ROW, "--inset": "68px", "--inset-sm": "64px" } as React.CSSProperties}
                >
                  <div className="ps-person">
                    <Avatar name={name} src={member?.photo_url} />
                    <div>
                      <div className="ps-cell-title">{name}</div>
                      <div style={{ display: "flex", gap: 5, flexWrap: "wrap", marginTop: 4 }}>
                        {methodLabel && <span className="ps-badge" style={{ fontSize: 11 }}>{methodLabel}</span>}
                        {member?.biometric_pin && <BindingBadge pin={member.biometric_pin} />}
                      </div>
                      <div className="ps-cell-sub ps-show-sm">
                        {log.check_out_at
                          ? `${formatTime(log.check_in_at)} to ${formatTime(log.check_out_at)}`
                          : isOpen ? `In since ${formatTime(log.check_in_at)}` : `${formatTime(log.check_in_at)} · No checkout`}
                      </div>
                    </div>
                  </div>
                  <div className="ps-cell ps-hide-sm ps-num" style={{ color: "var(--text-primary)" }}>{formatTime(log.check_in_at)}</div>
                  <div className="ps-cell ps-hide-sm ps-num">
                    {log.check_out_at ? formatTime(log.check_out_at) : !isOpen ? "No checkout" : (
                      <span className="ps-badge ps-badge--green"><span className="ps-dot" />In gym</span>
                    )}
                  </div>
                  <div className="ps-cell ps-hide-sm ps-num">{dur || "—"}</div>
                  <div className="ps-cell-end">
                    {isOpen ? (
                      <button
                        type="button"
                        className="ps-btn ps-btn--secondary ps-btn--sm"
                        onClick={() => saveVisit(log.member_id, name, log.id)}
                        disabled={!!busyId || failed}
                      >
                        <LogOut size={13} strokeWidth={2.4} /> Check out
                      </button>
                    ) : (
                      <span className="ps-show-sm-inline ps-cell ps-num">{dur}</span>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>
      </section>

      <BiometricSyncPanel
        orgId={orgId || null}
        members={members}
        compact
        onToast={(msg, tone) => show(msg, tone === "error" ? "error" : undefined)}
        onSynced={reload}
      />

      {toast}
    </div>
  );
}
