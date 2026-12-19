"use client";

import { staffMappingCode } from "@/lib/staffAttendance";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Check,
  ChevronDown,
  Copy,
  Fingerprint,
  Link2,
  Link2Off,
  RefreshCw,
  Settings2,
  Users,
  Wifi,
  WifiOff,
} from "lucide-react";

type GatewayDevice = {
  id: string;
  serial_number: string;
  device_name: string | null;
  manufacturer: string | null;
  model: string | null;
  firmware_version: string | null;
  status: string;
  timezone: string | null;
  punch_mode: string | null;
  debounce_seconds: number | null;
  last_seen_at: string | null;
  branch_id: string | null;
};

type DeviceUser = {
  id: string;
  device_id: string;
  device_user_id: string;
  enrolled_on_device?: boolean;
  name: string | null;
  raw_name: string | null;
  privilege: string | null;
  card: string | null;
  fingerprint_count: number;
  face_count: number;
  palm_count: number;
  finger_ids?: string[];
  has_password: boolean;
  linked_member_id: string | null;
  linked_member_code: string | null;
  linked_full_name: string | null;
  attendance_count?: number;
  today_attendance_count?: number;
  last_punched_at?: string | null;
  last_punch_state?: string | null;
  last_verify_method?: string | null;
};

export type BiometricGymMember = {
  id: string;
  full_name: string;
  phone?: string | null;
  biometric_pin?: string | null;
  member_code?: string | null;
};

function looksEncrypted(name: string | null, rawName: string | null): boolean {
  const n = String(name || "").trim();
  if (!n || n.length < 16 || n.length % 4 !== 0) return false;
  if (rawName && rawName !== n) return false;
  return /^[A-Za-z0-9+/]+={1,2}$/.test(n) || (n.length >= 24 && /^[A-Za-z0-9+/]+$/.test(n) && /[+/]/.test(n));
}

function cleanName(name: string | null, rawName: string | null): string | null {
  const n = String(name || "").trim();
  if (!n || looksEncrypted(n, rawName)) return null;
  return n;
}

function fmtTimeAgo(iso: string | null): string {
  if (!iso) return "never";
  const s = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 1000));
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
}

function fmtDateTime(iso: string | null): string {
  if (!iso) return "—";
  return new Date(iso).toLocaleString("en-IN", {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  });
}

export function BiometricSyncPanel({
  orgId,
  members,
  compact = false,
  onToast,
  onSynced,
}: {
  orgId: string | null;
  members: BiometricGymMember[];
  compact?: boolean;
  onToast?: (msg: string, tone?: "error" | "ok") => void;
  onSynced?: () => void;
}) {
  const [devices, setDevices] = useState<GatewayDevice[]>([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState<string>("");
  const [users, setUsers] = useState<DeviceUser[]>([]);
  const [unmatchedCount, setUnmatchedCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [gatewayErr, setGatewayErr] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  // Keep the PIN view independent of the attendance panel disclosure.
  const [panelOpen, setPanelOpen] = useState(!compact);
  const [expanded, setExpanded] = useState(true);

  // Per-PIN member binding selection
  const [pinSelections, setPinSelections] = useState<Record<string, string>>({});
  const [memberQuery, setMemberQuery] = useState("");
  const [editingPin, setEditingPin] = useState<string | null>(null);
  const [editingLabel, setEditingLabel] = useState("");

  // Device settings editor
  const [showConfig, setShowConfig] = useState(false);
  const [punchMode, setPunchMode] = useState("toggle");
  const [debounceSeconds, setDebounceSeconds] = useState("120");
  const [timezone, setTimezone] = useState("Asia/Kolkata");

  // Optional claim-by-ID when gym has no assigned device yet
  const [claimDeviceId, setClaimDeviceId] = useState("");

  const notify = useCallback(
    (msg: string, tone?: "error" | "ok") => {
      if (onToast) onToast(msg, tone);
    },
    [onToast]
  );

  const loadDevices = useCallback(async () => {
    setLoading(true);
    setGatewayErr(null);
    try {
      const [devRes, unmRes] = await Promise.all([
        fetch("/api/biometric/devices", { cache: "no-store" }),
        fetch("/api/biometric/attendance/unmatched?limit=200", { cache: "no-store" }),
      ]);
      const devJson = await devRes.json().catch(() => ({}));
      if (!devRes.ok) {
        setGatewayErr(devJson?.error?.message || devJson?.error || "Gateway unavailable.");
        setDevices([]);
        setLoading(false);
        return;
      }
      const list = (devJson.devices || []) as GatewayDevice[];
      setDevices(list);
      setSelectedDeviceId((prev) => {
        if (prev && list.some((d) => d.id === prev)) return prev;
        return list[0]?.id || "";
      });
      if (unmRes.ok) {
        const unmJson = await unmRes.json().catch(() => ({}));
        setUnmatchedCount(Array.isArray(unmJson.attendance) ? unmJson.attendance.length : 0);
      }
    } catch (err) {
      setGatewayErr(err instanceof Error ? err.message : "Could not reach gateway.");
    } finally {
      setLoading(false);
    }
  }, []);

  const selectedDevice = useMemo(
    () => devices.find((d) => d.id === selectedDeviceId) || devices[0] || null,
    [devices, selectedDeviceId]
  );

  const loadDeviceUsers = useCallback(async (devId: string) => {
    if (!devId) {
      setUsers([]);
      return;
    }
    try {
      const res = await fetch(`/api/biometric/devices/${devId}/users`, { cache: "no-store" });
      if (!res.ok) return;
      const json = await res.json().catch(() => ({}));
      setUsers((json.users || []) as DeviceUser[]);
    } catch {
      /* ignore transient poll failure */
    }
  }, []);

  useEffect(() => {
    if (!orgId) return;
    loadDevices();
  }, [orgId, loadDevices]);

  useEffect(() => {
    if (!selectedDevice) return;
    setPunchMode(selectedDevice.punch_mode || "toggle");
    setDebounceSeconds(String(selectedDevice.debounce_seconds ?? 120));
    setTimezone(selectedDevice.timezone || "Asia/Kolkata");
    loadDeviceUsers(selectedDevice.id);
  }, [selectedDevice, loadDeviceUsers]);

  const memberByPin = useMemo(() => {
    const map = new Map<string, BiometricGymMember>();
    for (const m of members) {
      const p = (m.biometric_pin || "").trim();
      if (p && !map.has(p)) map.set(p, m);
    }
    return map;
  }, [members]);

  const filteredMembers = useMemo(() => {
    const q = memberQuery.trim().toLowerCase();
    if (!q) return members.slice(0, 200);
    return members
      .filter(
        (m) =>
          m.full_name.toLowerCase().includes(q) ||
          (m.phone || "").includes(q) ||
          (m.biometric_pin || "").toLowerCase().includes(q) ||
          (m.member_code || "").toLowerCase().includes(q)
      )
      .slice(0, 100);
  }, [members, memberQuery]);

  async function runDeviceAction(action: "sync" | "pull-attendance" | "auto-map") {
    if (!selectedDevice) return;
    setBusyAction(action);
    try {
      const res = await fetch(`/api/biometric/devices/${selectedDevice.id}/${action}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({}),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        notify(json?.error?.message || json?.error || `Failed to run ${action}`, "error");
        return;
      }
      if (action === "auto-map") {
        notify(`Matched ${json.mapped ?? 0} member(s) by PIN. ${json.reconciled ?? 0} punch(es) queued for sync.`);
        await Promise.all([loadDevices(), loadDeviceUsers(selectedDevice.id)]);
        onSynced?.();
        if (Number(json.reconciled || 0) > 0) {
          setTimeout(() => onSynced?.(), 2500);
        }
      } else if (action === "sync") {
        notify("Queued device user & info sync. Users will refresh after the device polls.");
        setTimeout(() => loadDeviceUsers(selectedDevice.id), 5000);
      } else {
        notify("Queued attendance pull from device.");
        setTimeout(() => {
          loadDeviceUsers(selectedDevice.id);
          onSynced?.();
        }, 5000);
      }
    } finally {
      setBusyAction(null);
    }
  }

  async function saveConfig() {
    if (!selectedDevice) return;
    setBusyAction("config");
    try {
      const res = await fetch(`/api/biometric/devices/${selectedDevice.id}/config`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          punch_mode: punchMode,
          debounce_seconds: Math.max(0, Math.min(3600, Number(debounceSeconds) || 0)),
          timezone: timezone.trim() || "Asia/Kolkata",
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        notify(json?.error?.message || json?.error || "Could not update device config.", "error");
        return;
      }
      notify("Device settings saved.");
      setShowConfig(false);
      await loadDevices();
    } finally {
      setBusyAction(null);
    }
  }

  async function bindPin(pin: string, memberId: string) {
    if (!selectedDevice || !memberId) return;
    setBusyAction(`bind:${pin}`);
    try {
      const res = await fetch("/api/biometric/bind-pin", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          device_id: selectedDevice.id,
          biometric_pin: pin,
          member_id: memberId,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        notify(json?.error || "Could not bind PIN to member.", "error");
        return;
      }
      const rec = Number(json.reconciled || 0);
      if (json.warnings?.length || !json.synced_devices) {
        notify("PIN saved, but the device link failed. Retry binding to sync attendance.", "error");
      } else notify(
        rec > 0
          ? `PIN ${pin} bound to ${json.member?.full_name || "member"} (${rec} past punch${rec === 1 ? "" : "es"} queued for sync).`
          : `PIN ${pin} bound to ${json.member?.full_name || "member"}.`
      );
      await Promise.all([loadDevices(), loadDeviceUsers(selectedDevice.id)]);
      onSynced?.();
      if (rec > 0) {
        setTimeout(() => onSynced?.(), 2500);
      }
    } finally {
      setBusyAction(null);
    }
  }

  async function unbindPin(pin: string, memberId: string | null) {
    if (!selectedDevice) return;
    setBusyAction(`unbind:${pin}`);
    try {
      const qs = new URLSearchParams({
        device_id: selectedDevice.id,
        pin,
      });
      if (memberId) qs.set("member_id", memberId);
      const res = await fetch(`/api/biometric/bind-pin?${qs.toString()}`, { method: "DELETE" });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        notify(json?.error || "Could not unbind PIN.", "error");
        return;
      }
      notify(`Unbound PIN ${pin}.`);
      await loadDeviceUsers(selectedDevice.id);
      onSynced?.();
    } finally {
      setBusyAction(null);
    }
  }

  async function saveDeviceLabel(pin: string) {
    if (!selectedDevice) return;
    setBusyAction(`label:${pin}`);
    try {
      const res = await fetch(
        `/api/biometric/devices/${selectedDevice.id}/users/${encodeURIComponent(pin)}`,
        {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ name: editingLabel.trim() || null }),
        }
      );
      if (!res.ok) {
        notify("Could not update device user label.", "error");
        return;
      }
      setEditingPin(null);
      setEditingLabel("");
      await loadDeviceUsers(selectedDevice.id);
    } finally {
      setBusyAction(null);
    }
  }

  async function claimById() {
    const trimmed = claimDeviceId.trim();
    if (!trimmed) return;
    setBusyAction("claim");
    try {
      const res = await fetch("/api/biometric/devices/claim", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ device_id: trimmed }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        notify(json?.error?.message || json?.error || "Could not claim device.", "error");
        return;
      }
      setClaimDeviceId("");
      notify("Biometric device linked to your gym.");
      await loadDevices();
      onSynced?.();
    } finally {
      setBusyAction(null);
    }
  }

  const isOnline = selectedDevice?.status === "ACTIVE" || selectedDevice?.status === "CLAIMED";

  return (
    <section className="ps-card" style={{ marginBottom: 16 }}>
      <div className="ps-card-body" style={{ paddingBottom: panelOpen && expanded ? 14 : undefined }}>
        <div
          className="ps-card-head"
          style={{
            marginBottom: panelOpen && expanded ? 14 : 0,
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            gap: 12,
            flexWrap: "wrap",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap",
            position: "relative", flex: compact ? "1 1 100%" : undefined, paddingRight: compact ? 32 : 0 }}>
            <span
              className={`ps-badge ${selectedDevice ? (isOnline ? "ps-badge--green" : "ps-badge--amber") : ""}`}
            >
              {selectedDevice ? (
                isOnline ? <Wifi size={12} /> : <WifiOff size={12} />
              ) : (
                <Fingerprint size={12} />
              )}
              {loading
                ? "Checking gateway…"
                : selectedDevice
                ? `${selectedDevice.device_name || selectedDevice.serial_number} · ${selectedDevice.status}`
                : "No device assigned"}
            </span>
            <div>
              <h2 className="ps-card-title" style={{ margin: 0 }}>
                {compact ? (
                  <button
                    type="button"
                    aria-expanded={panelOpen}
                    onClick={() => setPanelOpen(open => !open)}
                    style={{ border: 0, background: "none", padding: 0, font: "inherit", color: "inherit", cursor: "pointer" }}
                  >
                    Biometric Gateway Sync
                    <span aria-hidden="true" style={{ position: "absolute", inset: 0, display: "flex",
                      alignItems: "center", justifyContent: "flex-end" }}>
                      <ChevronDown size={18} style={{ transform: panelOpen ? "rotate(180deg)" : undefined }} />
                    </span>
                  </button>
                ) : "Biometric Gateway Sync"}
              </h2>
              <p className="ps-card-sub" style={{ margin: 0 }}>
                {selectedDevice
                  ? `${selectedDevice.manufacturer || "ADMS"} ${selectedDevice.model || ""} · Seen ${fmtTimeAgo(selectedDevice.last_seen_at)}${unmatchedCount > 0 ? ` · ${unmatchedCount} unmapped punch${unmatchedCount === 1 ? "" : "es"}` : ""}`
                  : "Assign a device to this gym in PSync Gateway to stream punches automatically."}
              </p>
            </div>
          </div>

          <div style={{ display: panelOpen ? "flex" : "none", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
            {selectedDevice && (
              <>
                <button
                  type="button"
                  className="ps-btn ps-btn--secondary ps-btn--sm"
                  onClick={() => runDeviceAction("auto-map")}
                  disabled={busyAction !== null}
                >
                  <Link2 size={13} />
                  {busyAction === "auto-map" ? "Matching…" : "Auto-match PINs"}
                </button>
                <button
                  type="button"
                  className="ps-btn ps-btn--secondary ps-btn--sm"
                  onClick={() => runDeviceAction("sync")}
                  disabled={busyAction !== null}
                >
                  <RefreshCw size={13} />
                  {busyAction === "sync" ? "Syncing…" : "Sync device"}
                </button>
              </>
            )}
            {compact && (
              <button
                type="button"
                className="ps-btn ps-btn--secondary ps-btn--sm"
                onClick={() => setExpanded((v) => !v)}
                aria-expanded={expanded}
              >
                <Users size={13} />
                {expanded ? "Hide PIN binding" : `Bind PINs (${users.length})`}
              </button>
            )}
          </div>
        </div>

        {panelOpen && expanded && (
          <>
            {gatewayErr && (
              <div
                className="ps-badge ps-badge--amber"
                style={{ display: "block", padding: "10px 12px", borderRadius: 10, marginBottom: 12 }}
              >
                {gatewayErr}
              </div>
            )}

            {!loading && devices.length === 0 && (
              <div
                style={{
                  border: "1px solid var(--separator)",
                  borderRadius: 12,
                  padding: 14,
                  display: "flex",
                  flexDirection: "column",
                  gap: 10,
                }}
              >
                <div style={{ fontSize: 13.5, fontWeight: 600 }}>
                  Connect a biometric terminal to this gym
                </div>
                <div className="ps-card-sub" style={{ margin: 0 }}>
                  In <strong>PSync Gateway</strong>, open your device and click <strong>Assign to Gym</strong> with your Gym ID:
                </div>
                {orgId && (
                  <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                    <code
                      style={{
                        padding: "6px 10px",
                        borderRadius: 8,
                        background: "var(--surface-2, rgba(128,128,128,0.12))",
                        fontSize: 12.5,
                      }}
                    >
                      {orgId}
                    </code>
                    <button
                      type="button"
                      className="ps-btn ps-btn--secondary ps-btn--sm"
                      onClick={() => {
                        navigator.clipboard?.writeText(orgId);
                        notify("Gym ID copied");
                      }}
                    >
                      <Copy size={13} /> Copy Gym ID
                    </button>
                  </div>
                )}
                <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap", marginTop: 4 }}>
                  <input
                    className="ps-input"
                    style={{ maxWidth: 320 }}
                    value={claimDeviceId}
                    onChange={(e) => setClaimDeviceId(e.target.value)}
                    placeholder="Or paste Gateway Device UUID to claim…"
                  />
                  <button
                    type="button"
                    className="ps-btn ps-btn--primary ps-btn--sm"
                    disabled={busyAction !== null || !claimDeviceId.trim()}
                    onClick={claimById}
                  >
                    {busyAction === "claim" ? "Claiming…" : "Claim device"}
                  </button>
                </div>
              </div>
            )}

            {selectedDevice && (
              <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
                {/* Device selector & controls */}
                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    gap: 10,
                    flexWrap: "wrap",
                  }}
                >
                  <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                    {devices.length > 1 && (
                      <select
                        className="ps-input"
                        style={{ width: "auto" }}
                        value={selectedDevice.id}
                        onChange={(e) => setSelectedDeviceId(e.target.value)}
                      >
                        {devices.map((d) => (
                          <option key={d.id} value={d.id}>
                            {d.device_name ? `${d.device_name} (${d.serial_number})` : d.serial_number}
                          </option>
                        ))}
                      </select>
                    )}
                    <button
                      type="button"
                      className="ps-btn ps-btn--secondary ps-btn--sm"
                      onClick={() => runDeviceAction("pull-attendance")}
                      disabled={busyAction !== null}
                    >
                      {busyAction === "pull-attendance" ? "Pulling…" : "Pull attendance"}
                    </button>
                    <button
                      type="button"
                      className="ps-btn ps-btn--secondary ps-btn--sm"
                      onClick={() => setShowConfig((v) => !v)}
                    >
                      <Settings2 size={13} /> Device settings
                    </button>
                  </div>

                  <input
                    className="ps-input"
                    style={{ maxWidth: 260 }}
                    value={memberQuery}
                    onChange={(e) => setMemberQuery(e.target.value)}
                    placeholder="Filter gym members for binding…"
                  />
                </div>

                {showConfig && (
                  <div
                    style={{
                      border: "1px solid var(--separator)",
                      borderRadius: 12,
                      padding: 12,
                      display: "grid",
                      gridTemplateColumns: "repeat(auto-fit, minmax(170px, 1fr))",
                      gap: 10,
                      alignItems: "end",
                    }}
                  >
                    <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12.5 }}>
                      <span>Punch mode</span>
                      <select className="ps-input" value={punchMode} onChange={(e) => setPunchMode(e.target.value)}>
                        <option value="toggle">Smart Toggle (In / Out)</option>
                        <option value="in_only">Check-In Only</option>
                        <option value="out_only">Check-Out Only</option>
                        <option value="device_state">Device Key State</option>
                      </select>
                    </label>
                    <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12.5 }}>
                      <span>Debounce (sec)</span>
                      <input
                        className="ps-input"
                        type="number"
                        min={0}
                        max={3600}
                        value={debounceSeconds}
                        onChange={(e) => setDebounceSeconds(e.target.value)}
                      />
                    </label>
                    <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12.5 }}>
                      <span>Timezone</span>
                      <input className="ps-input" value={timezone} onChange={(e) => setTimezone(e.target.value)} />
                    </label>
                    <div style={{ display: "flex", gap: 8 }}>
                      <button
                        type="button"
                        className="ps-btn ps-btn--primary ps-btn--sm"
                        disabled={busyAction !== null}
                        onClick={saveConfig}
                      >
                        <Check size={13} /> {busyAction === "config" ? "Saving…" : "Save"}
                      </button>
                      <button
                        type="button"
                        className="ps-btn ps-btn--secondary ps-btn--sm"
                        onClick={() => setShowConfig(false)}
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                )}

                {/* Enrolled device users + PIN binding */}
                <div style={{ borderTop: "1px solid var(--separator)" }}>
                  {users.length === 0 ? (
                    <div className="ps-cell" style={{ padding: "14px 4px", color: "var(--text-tertiary)" }}>
                      No enrolled device users synced yet. Click <strong>Sync device</strong> or punch on the terminal.
                    </div>
                  ) : (
                    users.map((u) => {
                      if (u.linked_member_id && u.linked_member_code === staffMappingCode(u.linked_member_id)) {
                        return <div key={u.id} className="ps-row" style={{ padding: "12px 4px" }}>
                          <span>PIN {u.device_user_id} · Staff · Manage in Staff Attendance</span>
                        </div>;
                      }
                      const devName = cleanName(u.name, u.raw_name);
                      const encrypted = !devName && looksEncrypted(u.raw_name, u.raw_name);
                      const matchedLocal = memberByPin.get(String(u.device_user_id));
                      const boundName = u.linked_full_name || matchedLocal?.full_name || null;
                      const boundMemberId = u.linked_member_id || matchedLocal?.id || null;
                      const selectedMemberId = pinSelections[u.device_user_id] ?? boundMemberId ?? "";
                      const bioBits = [];
                      if (u.fingerprint_count > 0) {
                        bioBits.push(
                          `FP ×${u.fingerprint_count}${u.finger_ids?.length ? ` (#${u.finger_ids.join(",")})` : ""}`
                        );
                      }
                      if (u.face_count > 0) bioBits.push(`Face ×${u.face_count}`);
                      if (u.palm_count > 0) bioBits.push(`Palm ×${u.palm_count}`);
                      if (u.has_password) bioBits.push("PIN/Pwd");

                      return (
                        <div
                          key={u.id}
                          className="ps-row"
                          style={{
                            display: "grid",
                            gridTemplateColumns: "minmax(0, 1.3fr) minmax(0, 1.4fr) auto",
                            gap: 12,
                            alignItems: "center",
                            padding: "10px 4px",
                          }}
                        >
                          <div>
                            <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                              <span className="ps-badge">PIN {u.device_user_id}</span>
                              {editingPin === u.device_user_id ? (
                                <span style={{ display: "inline-flex", gap: 6, alignItems: "center" }}>
                                  <input
                                    className="ps-input"
                                    style={{ height: 30, width: 140 }}
                                    value={editingLabel}
                                    onChange={(e) => setEditingLabel(e.target.value)}
                                    placeholder={`User #${u.device_user_id}`}
                                  />
                                  <button
                                    type="button"
                                    className="ps-btn ps-btn--primary ps-btn--sm"
                                    disabled={busyAction !== null}
                                    onClick={() => saveDeviceLabel(u.device_user_id)}
                                  >
                                    Save
                                  </button>
                                  <button
                                    type="button"
                                    className="ps-btn ps-btn--secondary ps-btn--sm"
                                    onClick={() => setEditingPin(null)}
                                  >
                                    Cancel
                                  </button>
                                </span>
                              ) : (
                                <>
                                  <strong>{devName || `Device User #${u.device_user_id}`}</strong>
                                  {!boundName && (
                                    <button
                                      type="button"
                                      className="ps-btn ps-btn--secondary ps-btn--sm"
                                      style={{ height: 24, padding: "0 8px", fontSize: 11 }}
                                      onClick={() => {
                                        setEditingPin(u.device_user_id);
                                        setEditingLabel(devName || "");
                                      }}
                                    >
                                      {devName ? "Edit" : "Label"}
                                    </button>
                                  )}
                                </>
                              )}
                            </div>
                            <div className="ps-cell-sub" style={{ marginTop: 3 }}>
                              {[
                                encrypted && !devName ? "Name encrypted on device" : null,
                                bioBits.join(" · ") || null,
                                (u.attendance_count || 0) > 0
                                  ? `${u.attendance_count} punch${u.attendance_count === 1 ? "" : "es"} · Last ${fmtDateTime(u.last_punched_at || null)}`
                                  : "No punches yet",
                              ]
                                .filter(Boolean)
                                .join(" · ")}
                            </div>
                          </div>

                          <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                            {boundName && u.linked_member_id ? (
                              <span className="ps-badge ps-badge--green">
                                <Check size={12} /> Bound to {boundName}
                              </span>
                            ) : (
                              <select
                                className="ps-input"
                                style={{ maxWidth: 260, height: 34 }}
                                value={selectedMemberId}
                                onChange={(e) =>
                                  setPinSelections((prev) => ({
                                    ...prev,
                                    [u.device_user_id]: e.target.value,
                                  }))
                                }
                              >
                                <option value="">Assign to gym member…</option>
                                {filteredMembers.map((m) => (
                                  <option key={m.id} value={m.id}>
                                    {m.full_name}
                                    {m.biometric_pin ? ` (PIN ${m.biometric_pin})` : m.phone ? ` · ${m.phone}` : ""}
                                  </option>
                                ))}
                              </select>
                            )}
                          </div>

                          <div style={{ display: "flex", gap: 6, justifyContent: "flex-end" }}>
                            {u.linked_member_id ? (
                              <button
                                type="button"
                                className="ps-btn ps-btn--secondary ps-btn--sm"
                                disabled={busyAction !== null}
                                onClick={() => unbindPin(u.device_user_id, boundMemberId)}
                              >
                                <Link2Off size={13} /> Unbind
                              </button>
                            ) : (
                              <button
                                type="button"
                                className="ps-btn ps-btn--primary ps-btn--sm"
                                disabled={busyAction !== null || !selectedMemberId}
                                onClick={() => bindPin(u.device_user_id, selectedMemberId)}
                              >
                                <Link2 size={13} />
                                {busyAction === `bind:${u.device_user_id}` ? "Binding…" : "Bind PIN"}
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </section>
  );
}
