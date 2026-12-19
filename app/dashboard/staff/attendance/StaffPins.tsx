"use client";

import { useEffect, useState } from "react";
import { staffMappingCode } from "@/lib/staffAttendance";

type User = { device_user_id: string; linked_member_id: string | null; linked_member_code: string | null; attendance_count?: number };
type Device = { id: string; device_name?: string; serial_number: string };

export function StaffPins({ staff, changed }: {
  staff: { id: string; name: string; is_active: boolean }[];
  changed: () => void;
}) {
  const [devices, setDevices] = useState<Device[]>([]);
  const [device, setDevice] = useState("");
  const [users, setUsers] = useState<User[]>([]);
  const [staffId, setStaffId] = useState("");
  const [pin, setPin] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [version, setVersion] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    async function load() {
      const response = await fetch(device ? `/api/biometric/devices/${device}/users` : "/api/biometric/devices", { signal, cache: "no-store" });
      if (!response.ok) throw new Error();
      const data = await response.json();
      if (signal.aborted) return;
      if (device) setUsers(data.users || []);
      else {
        setDevices(data.devices || []);
        if (data.devices?.length) setDevice(data.devices[0].id);
        else setMessage("No biometric device assigned to this gym.");
      }
    }
    load().catch(() => { if (!signal.aborted) setMessage("Couldn’t load biometric PINs."); });
    return () => controller.abort();
  }, [device, version]);

  async function assign(action: "bind" | "unbind", id: string, code: string) {
    setBusy(true);
    try {
      const response = await fetch("/api/staff/attendance/pin", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ action, staffId: id, pin: code, deviceId: device }),
      });
      const data = await response.json();
      if (!response.ok) { setMessage(data.error || "Couldn’t update the PIN."); return; }
      setMessage(action === "unbind" ? "PIN unlinked." : `PIN linked. ${data.queued} previous scans queued for sync.`);
      setStaffId("");
      setPin("");
      setVersion(v => v + 1);
      changed();
    } catch { setMessage("Couldn’t update the PIN."); }
    finally { setBusy(false); }
  }

  const linked = users.filter(u => u.linked_member_id && u.linked_member_code === staffMappingCode(u.linked_member_id));
  const free = users.filter(u => !u.linked_member_id);
  const count = free.find(u => u.device_user_id === pin)?.attendance_count ?? 0;
  return (
    <details className="sa-card" style={{ padding: 16, marginBottom: 18 }}>
      <summary style={{ fontWeight: 600, cursor: "pointer" }}>Staff biometric PINs {device && `· ${linked.length} linked`}</summary>
      {message && <p role="status">{message}</p>}
      {devices.length > 0 && <>
        <div className="sa-filters" style={{ margin: "12px 0", flexWrap: "wrap" }}>
          <select aria-label="Biometric device" disabled={busy} value={device} onChange={e => {
            setDevice(e.target.value); setUsers([]); setPin(""); setStaffId(""); setMessage("");
          }}>
            {devices.map(d => <option key={d.id} value={d.id}>{d.device_name || d.serial_number}</option>)}
          </select>
          <select aria-label="Staff member" disabled={busy} value={staffId} onChange={e => setStaffId(e.target.value)}>
            <option value="">Choose staff</option>
            {staff.filter(s => s.is_active && !linked.some(u => u.linked_member_id === s.id)).map(s =>
              <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
          <select aria-label="Unassigned PIN" disabled={busy} value={pin} onChange={e => setPin(e.target.value)}>
            <option value="">Choose PIN</option>
            {free.map(u => <option key={u.device_user_id} value={u.device_user_id}>PIN {u.device_user_id}</option>)}
          </select>
          <button className="ps-btn ps-btn--primary ps-btn--sm" disabled={!pin || !staffId || busy}
            onClick={() => assign("bind", staffId, pin)}>Link staff PIN</button>
        </div>
        <p className="ps-card-sub">{count ? `This PIN has ${count} previous scans. Linking also assigns its unmatched scans to this staff member.` : "Only unassigned device PINs are available."}</p>
        {linked.map(u => <div key={u.device_user_id} style={{ marginTop: 12 }}>
          {staff.find(s => s.id === u.linked_member_id)?.name ?? "Former staff"} · PIN {u.device_user_id}
          <button className="sa-link-btn" disabled={busy} onClick={() => assign("unbind", u.linked_member_id!, u.device_user_id)}>Unlink</button>
        </div>)}
      </>}
    </details>
  );
}
