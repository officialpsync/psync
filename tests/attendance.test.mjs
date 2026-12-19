import assert from "node:assert/strict";
import test from "node:test";
import { attendanceDay, isInGym, localDay, missingCheckIn, punchInstant, summarizeAttendance, visitConflict } from "../lib/attendance.ts";

process.env.TZ = "Asia/Kolkata";
const now = new Date("2026-12-01T04:00:00Z");
const visit = (member_id, check_in_at, check_out_at = null, method = "manual") =>
  ({ id: member_id + check_in_at, member_id, check_in_at, check_out_at, method });

test("manual punches use the selected local day and reject invalid or future times", () => {
  const current = new Date("2026-12-01T04:00:56Z");
  assert.equal(punchInstant("2026-12-01", "09:30", current), current.toISOString());
  assert.equal(punchInstant("2026-12-01", "00:01", current), "2026-11-30T18:31:00.000Z");
  assert.equal(punchInstant("2026-11-30", "22:30", current), "2026-11-30T17:00:00.000Z");
  assert.equal(punchInstant("2026-12-01", "09:31", current), null);
  assert.equal(punchInstant("2026-11-31", "01:00", current), null);
  assert.equal(punchInstant("2026-11-30", "25:00", current), null);
});

test("manual visits cannot overlap a device visit or create a second open check-in", () => {
  const at = time => Date.parse("2026-12-01T" + time + ":00Z");
  const row = visit("a", "2026-12-01T03:00:00Z", null, "biometric_face");
  assert.equal(visitConflict([row], at("04:00"), Infinity), true);
  assert.equal(visitConflict([row], at("03:00"), at("04:00"), row.id), false);
  assert.equal(visitConflict([row], at("01:00"), at("02:59")), false);
  row.check_out_at = "2026-12-01T05:00:00Z";
  assert.equal(visitConflict([row], at("04:00"), at("06:00")), true);
  assert.equal(visitConflict([row], at("05:01"), Infinity), false);
  assert.equal(missingCheckIn(row), false);
  row.check_in_at = row.check_out_at;
  assert.equal(missingCheckIn(row), true);
  assert.equal(missingCheckIn({ ...row, method: "manual" }), false);
});

test("attendance uses local calendar days across a UTC month boundary", () => {
  assert.deepEqual(attendanceDay(localDay(now)), {
    start: "2026-11-30T18:30:00.000Z", until: "2026-12-01T18:30:00.000Z",
  });
  const today = localDay(now);
  assert.equal(isInGym(visit("a", "2026-11-30T18:29:59Z"), today), false);
  assert.equal(isInGym(visit("a", "2026-11-30T18:30:00Z"), today), true);
  assert.equal(isInGym(visit("b", "2026-12-01T18:30:00Z"), today), false);
  assert.equal(isInGym(visit("a", "2026-11-30T19:30:00Z", "2026-12-01T00:00:00Z"), today), false);
});

test("count visits, unique visitors and open members separately", () => {
  const result = summarizeAttendance([
    visit("a", "2026-11-30T20:00:00Z", "2026-11-30T21:00:00Z"),
    visit("a", "2026-12-01T01:00:00Z", null, "biometric_face"),
    visit("a", "2026-12-01T01:00:12Z"),
    visit("b", "2026-12-01T00:00:00Z", "2026-12-01T00:30:00Z", "biometric"),
    visit("c", "2026-11-30T17:30:00Z"),
    visit("d", "2026-11-25T00:30:00Z"),
    visit("e", "2026-11-24T00:30:00Z"),
  ], now);
  assert.equal(result.checkinsToday, 4);
  assert.equal(result.visitorsToday, 2);
  assert.deepEqual([...result.inside], ["a"]);
  assert.equal(result.biometricToday, 2);
  assert.equal(result.checkinsWeek, 6);
  assert.deepEqual(result.days.map(d => d.value), [1, 0, 0, 0, 0, 1, 4]);
});
