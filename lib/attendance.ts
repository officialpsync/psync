export type Visit = {
  id: string;
  member_id: string;
  check_in_at: string;
  check_out_at: string | null;
  method: string | null;
};

export function localDay(date = new Date()) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

export function attendanceDay(day = localDay()) {
  const start = new Date(day + "T00:00:00");
  const until = new Date(start);
  until.setDate(until.getDate() + 1);
  return { start: start.toISOString(), until: until.toISOString() };
}

export function isInGym(visit: Pick<Visit, "check_in_at" | "check_out_at">, today = localDay()) {
  return !visit.check_out_at && localDay(new Date(visit.check_in_at)) === today;
}

export function summarizeAttendance(rows: Visit[], now = new Date()) {
  const today = localDay(now);
  const days = Array.from({ length: 7 }, (_, i) => {
    const date = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 6 + i);
    return { key: localDay(date), label: date.toLocaleDateString("en-IN", { weekday: "short" }), value: 0 };
  });
  const inside = new Set<string>();
  const visitors = new Set<string>();
  let biometricToday = 0;
  for (const visit of rows) {
    const key = localDay(new Date(visit.check_in_at));
    const day = days.find(d => d.key === key);
    if (day) day.value++;
    if (key !== today) continue;
    visitors.add(visit.member_id);
    if (!visit.check_out_at) inside.add(visit.member_id);
    if (visit.method === "biometric" || visit.method?.startsWith("biometric_")) biometricToday++;
  }
  return {
    days, inside, biometricToday, visitorsToday: visitors.size,
    checkinsToday: days[6].value,
    checkinsWeek: days.reduce((total, day) => total + day.value, 0),
  };
}
