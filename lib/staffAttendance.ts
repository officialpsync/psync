export type Shift = {
  staffId: string;
  date: string;
  clockIn: string | null;
  clockOut: string | null;
  status: "on_duty" | "present" | "absent" | "not_clocked_in";
  version: number;
  biometric: boolean;
};

export type StaffScan = {
  id: string;
  at: number;
  time: string;
  action: "in" | "out" | "toggle";
  debounce: number;
};

export function emptyShift(staffId: string, date: string): Shift {
  return { staffId, date, clockIn: null, clockOut: null, status: "not_clocked_in", version: 0, biometric: false };
}

export function shiftTime(value: unknown) {
  if (typeof value !== "string") return null;
  const match = /^(\d{1,2}):([0-5]\d)\s*(am|pm)?$/i.exec(value.trim());
  if (!match) return null;
  let hour = Number(match[1]);
  if (match[3]) {
    if (hour < 1 || hour > 12) return null;
    hour = hour % 12 + (match[3].toLowerCase() === "pm" ? 12 : 0);
  }
  return hour <= 23 ? String(hour).padStart(2, "0") + ":" + match[2] : null;
}

// Older entries with only an explicit exit have the scan, but no visible times.
export function withPendingExit(row: Shift, scans: StaffScan[]): Shift {
  if (row.status !== "not_clocked_in" || row.clockIn || row.clockOut) return row;
  const exit = scans.filter(scan => scan.action === "out").sort((a, b) => b.at - a.at)[0];
  return exit ? { ...row, clockOut: exit.time, biometric: true } : row;
}

export function manualShift(previous: Shift, action: string, input: unknown): Shift | null {
  const time = shiftTime(input);
  const next = { ...previous, version: previous.version + 1 };
  if (action === "absent") return { ...next, clockIn: null, clockOut: null, status: "absent" };
  if (!time) return null;
  if (action === "in" && !previous.clockIn && previous.clockOut) {
    return time < previous.clockOut ? { ...next, clockIn: time, status: "present" } : null;
  }
  if (action === "in" && previous.status !== "on_duty" && (!previous.clockOut || time >= previous.clockOut)) {
    return { ...next, clockIn: previous.clockIn ?? time, clockOut: null, status: "on_duty" };
  }
  if (action === "out" && previous.status === "on_duty" && previous.clockIn && time >= previous.clockIn) {
    return { ...next, clockOut: time, status: "present" };
  }
  return null;
}

export function manualTimes(row: Shift, action: string, input: unknown, clockOut?: unknown) {
  const updated = manualShift(row, action, input);
  if (clockOut == null) return updated;
  if (action !== "in" || row.clockIn || row.clockOut || !updated) return null;
  return manualShift(updated, "out", clockOut);
}

// One roster row per local day. Rebuild after delayed/offline batches so
// delivery order never determines which scan started or ended the shift.
export function scanShift(base: Shift, scans: StaffScan[]): Shift {
  let row = { ...base };
  let last = -Infinity;
  const seen = new Set<string>();
  for (const scan of [...scans].sort((a, b) => a.at - b.at)) {
    if (seen.has(scan.id)) continue;
    seen.add(scan.id);
    if (scan.at - last < scan.debounce * 1000) continue;
    last = scan.at;
    const action = scan.action === "toggle" ? (row.status === "on_duty" ? "out" : "in") : scan.action;
    const updated = manualShift(row, action, scan.time);
    if (updated) row = { ...updated, biometric: true };
  }
  return row;
}

export function scanAction(mode: string, state: string | null): StaffScan["action"] {
  if (mode === "in_only") return "in";
  if (mode === "out_only") return "out";
  if (mode === "device_state" && state) {
    if (["check_in", "break_in", "overtime_in"].includes(state)) return "in";
    if (["check_out", "break_out", "overtime_out"].includes(state)) return "out";
  }
  return "toggle";
}

export function staffMappingCode(staffId: string) {
  return "psync-staff:" + staffId;
}
