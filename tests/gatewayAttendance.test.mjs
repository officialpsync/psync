import assert from "node:assert/strict";
import test from "node:test";
import {
  checkGatewaySecret,
  formatLocalDate,
  isUuid,
  normalizePin,
  resolveAttendanceAction,
} from "../lib/gatewayLogic.ts";

test("checkGatewaySecret validates matching secret in constant time", () => {
  const reqOk = new Request("https://psync.tech/api/gateway/attendance", {
    headers: { "x-gateway-secret": "super-secret" },
  });
  const reqBad = new Request("https://psync.tech/api/gateway/attendance", {
    headers: { "x-gateway-secret": "wrong-secret" },
  });
  const reqMissing = new Request("https://psync.tech/api/gateway/attendance");

  assert.equal(checkGatewaySecret(reqOk, "super-secret"), true);
  assert.equal(checkGatewaySecret(reqBad, "super-secret"), false);
  assert.equal(checkGatewaySecret(reqMissing, "super-secret"), false);
  assert.equal(checkGatewaySecret(reqOk, ""), false);
});

test("resolveAttendanceAction handles smart toggle check-in, debounce, check-out, and stale prior-day sessions", () => {
  const morningIn = "2026-12-10T01:00:00.000Z"; // 06:30 AM IST

  // First punch of the day -> check_in
  assert.equal(
    resolveAttendanceAction({
      punchMode: "toggle",
      punchedAt: morningIn,
      openLog: null,
    }),
    "check_in"
  );

  // Accidental double tap 45s later -> ignored_debounce
  assert.equal(
    resolveAttendanceAction({
      punchMode: "toggle",
      punchedAt: "2026-12-10T01:00:45.000Z",
      lastPunchAt: morningIn,
      debounceSeconds: 120,
      openLog: { id: "log-1", check_in_at: morningIn },
    }),
    "ignored_debounce"
  );

  // Legitimate exit 1 hour later -> check_out
  assert.equal(
    resolveAttendanceAction({
      punchMode: "toggle",
      punchedAt: "2026-12-10T02:05:00.000Z",
      lastPunchAt: morningIn,
      debounceSeconds: 120,
      openLog: { id: "log-1", check_in_at: morningIn },
    }),
    "check_out"
  );

  // Forgotten check-out from yesterday -> starts fresh check_in today
  assert.equal(
    resolveAttendanceAction({
      punchMode: "toggle",
      punchedAt: "2026-12-11T01:00:00.000Z",
      openLog: { id: "log-yesterday", check_in_at: morningIn },
      timezone: "Asia/Kolkata",
    }),
    "check_in"
  );
});

test("resolveAttendanceAction respects in_only, out_only, and device_state modes", () => {
  const openLog = { id: "log-1", check_in_at: "2026-12-10T01:00:00.000Z" };
  const later = "2026-12-10T02:00:00.000Z";

  assert.equal(resolveAttendanceAction({ punchMode: "in_only", punchedAt: later, openLog }), "check_in");
  assert.equal(resolveAttendanceAction({ punchMode: "out_only", punchedAt: later, openLog: null }), "check_out");
  assert.equal(
    resolveAttendanceAction({ punchMode: "device_state", punchState: "check_out", punchedAt: later, openLog: null }),
    "check_out"
  );
  // Unknown key in device_state falls back to smart toggle
  assert.equal(
    resolveAttendanceAction({ punchMode: "device_state", punchState: "unknown", punchedAt: later, openLog }),
    "check_out"
  );
});

test("utility helpers validate UUIDs, normalize PINs, and format IST local dates", () => {
  assert.equal(isUuid("11111111-1111-1111-1111-111111111111"), true);
  assert.equal(isUuid("not-a-uuid"), false);
  assert.equal(normalizePin(" 104 "), "104");
  // 2026-12-10T19:00:00Z is 2026-12-11 00:30:00 IST
  assert.equal(formatLocalDate(new Date("2026-12-10T19:00:00.000Z"), "Asia/Kolkata"), "2026-12-11");
});
