import test from "node:test";
import assert from "node:assert/strict";
import { emptyShift, manualShift, manualTimes, scanShift, scanAction, shiftTime, staffMappingCode, withPendingExit } from "../lib/staffAttendance.ts";

const base = emptyShift("staff-id", "2026-12-18");

test("two missed staff punches save together, including after a mistaken absence", () => {
  for (const row of [base, manualShift(base, "absent")]) {
    const done = manualTimes(row, "in", "08:01", "16:30");
    assert.equal(done.clockIn, "08:01");
    assert.equal(done.clockOut, "16:30");
    assert.equal(done.status, "present");
    assert.equal(manualTimes(row, "in", "08:01", "07:59"), null);
    assert.equal(manualTimes(done, "in", "17:00", "19:00"), null);
  }
});

test("either missed staff punch can be supplied without changing the biometric time", () => {
  const scans = [scan("exit", "17:00", "out")];
  const missing = withPendingExit(scanShift(base, scans), scans);
  assert.equal(missing.clockOut, "17:00");
  assert.equal(manualTimes(missing, "in", "18:00"), null);
  assert.equal(manualTimes(missing, "in", "08:00", "18:00"), null);
  const filled = manualTimes(missing, "in", "08:00");
  const arrival = scanShift(base, [scan("start", "08:00", "in")]);
  for (const row of [filled, manualTimes(arrival, "out", "17:00")]) {
    assert.equal(row.clockIn, "08:00");
    assert.equal(row.clockOut, "17:00");
    assert.equal(row.status, "present");
    assert.equal(row.biometric, true);
  }
});
const scan = (id, time, action = "toggle") => ({
  id, time, action, debounce: 120, at: Date.parse(base.date + "T" + time + ":00Z"),
});

test("clock times from the old browser log and time inputs agree", () => {
  assert.equal(shiftTime("12:01 am"), "00:01");
  assert.equal(shiftTime("09:15 PM"), "21:15");
  assert.equal(shiftTime("12:01 PM"), "12:01");
  assert.equal(shiftTime("19:15"), "19:15");
  for (const value of ["25:00", "12:60", "14:00 am", "noon", null]) assert.equal(shiftTime(value), null);
});

test("clock-in, clock-out, absence and reopening preserve valid shift times", () => {
  assert.equal(manualShift(base, "out", "09:00"), null);
  const start = manualShift(base, "in", "09:00");
  assert.equal(start.status, "on_duty");
  assert.equal(manualShift(start, "out", "08:59"), null);
  const done = manualShift(start, "out", "17:00");
  assert.equal(done.status, "present");
  const reopened = manualShift(done, "in", "18:00");
  assert.equal(reopened.clockIn, "09:00");
  assert.equal(reopened.clockOut, null);
  const absent = manualShift(start, "absent");
  assert.equal(absent.clockIn, null);
  assert.equal(absent.status, "absent");
});

test("staff scans replay chronologically, ignoring duplicate and debounce events", () => {
  const start = scan("a", "08:00");
  const row = scanShift(base, [scan("c", "17:00"), start, start, scan("b", "08:01")]);
  assert.equal(row.clockIn, "08:00");
  assert.equal(row.clockOut, "17:00");
  assert.equal(row.status, "present");
  assert.equal(row.biometric, true);
});

test("repeated explicit ins never become outs; an explicit out can end a manual shift", () => {
  const a = scanAction("device_state", "check_in");
  const b = scanAction("device_state", "check_out");
  const row = scanShift(base, [scan("1", "10:00", a), scan("2", "11:00", a)]);
  assert.equal(row.clockIn, "10:00");
  assert.equal(row.status, "on_duty");
  assert.equal(scanShift(manualShift(base, "in", "11:00"), [scan("3", "18:00", b)]).status, "present");
  assert.equal(scanAction("in_only", "check_out"), "in");
  assert.equal(scanAction("out_only", null), "out");
  assert.equal(scanAction("toggle", "check_out"), "toggle");
  assert.notEqual(staffMappingCode("1"), staffMappingCode("2"));
});
