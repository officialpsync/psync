"use client";

import { useState } from "react";
import { localDay, localTime, punchInstant } from "@/lib/attendance";
import { Sheet } from "./Sheet";

type Props = {
  name: string;
  date: string;
  clockIn?: string | null;
  clockOut?: string | null;
  reopen?: boolean;
  changed?: boolean;
  onClose: () => void;
  onSave: (time: string, end?: string) => Promise<void>;
};

export function ManualAttendance({ name, date, clockIn, clockOut, reopen, changed, onClose, onSave }: Props) {
  const [time, setTime] = useState(() => !clockOut && date === localDay() ? localTime() : "");
  const [end, setEnd] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const action = clockIn ? "Check out" : reopen ? "Reopen shift" : "Check in";
  const canAddEnd = !clockIn && !clockOut && !reopen;

  async function submit() {
    if (saving || changed) return;
    if (!punchInstant(date, time) || (end && !punchInstant(date, end))) {
      setError("Enter a valid time up to now.");
      return;
    }
    if ((clockIn && time < clockIn) || (clockOut && time >= clockOut) || (end && time >= end)) {
      setError("Check-out must be after check-in.");
      return;
    }
    setSaving(true);
    try {
      await onSave(time, end || undefined);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn’t save attendance. Please retry.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Sheet open title={reopen ? action : clockIn ? "Manual check-out" : "Manual check-in"}
      description={name + " · " + date} width={420} onClose={() => { if (!saving) onClose(); }}
      footer={<>
        <button type="button" className="ps-btn ps-btn--secondary" onClick={onClose} disabled={saving}>Cancel</button>
        <button type="button" className="ps-btn ps-btn--primary" onClick={submit} disabled={saving || !time || changed}>
          {saving ? "Saving…" : end ? "Save both times" : action}
        </button>
      </>}>
      <div style={{ display: "grid", gap: 14 }}>
        {clockIn && <div className="ps-label">Checked in at {clockIn}</div>}
        {clockOut && <div className="ps-label">Checked out at {clockOut}</div>}
        {reopen && <div className="ps-label">This keeps the first check-in and removes the previous check-out.</div>}
        <label className="ps-label">{clockIn ? "Check-out time" : "Check-in time"}
          <input type="time" className="ps-input" value={time} disabled={saving} required
            onChange={e => { setTime(e.target.value); setError(""); }} />
        </label>
        {canAddEnd && <label className="ps-label">Check-out time (optional)
          <input type="time" className="ps-input" value={end} disabled={saving}
            onChange={e => { setEnd(e.target.value); setError(""); }} />
        </label>}
        {(changed || error) && <div role="alert" style={{ color: "var(--red)", fontSize: 14 }}>
          {changed ? "Attendance changed. Close this form and review the latest times." : error}
        </div>}
      </div>
    </Sheet>
  );
}
