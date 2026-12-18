import assert from "node:assert/strict";
import test from "node:test";
import { processGatewayPunch } from "../lib/processGatewayPunch.ts";
import {
  checkGatewaySecret,
  formatLocalDate,
  isUuid,
  normalizePin,
  matchedPunches,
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

const device = { gym_id: "gym", id: "11111111-1111-4111-8111-111111111111", timezone: "Asia/Kolkata", punch_mode: "device_state", debounce_seconds: 120 };
const punch = {
  gym_id: device.gym_id, device_id: device.id, member_id: "22222222-2222-4222-8222-222222222222",
  device_user_id: "013", source_event_id: "original", match_status: "matched", delivery_status: "failed",
  verify_method: "fingerprint", punched_at: "2026-12-18T05:30:00Z", punch_state: "check_in",
};
const start = Date.parse(punch.punched_at);

test("recovery accepts only scoped pending or failed matches, in order, once per source", () => {
  const later = { ...punch, source_event_id: "later", delivery_status: "pending", punched_at: "2026-12-18T05:34:00Z" };
  const ignored = [{ gym_id: "other" }, { device_id: "other" }, { member_id: null },
    { match_status: "unmatched" }, { delivery_status: "delivered" }, { device_user_id: "" },
    { punched_at: "2026-12-18T06:30:00Z" }].map((patch, i) => ({ ...punch, ...patch, source_event_id: String(i) }));
  const rows = matchedPunches("gym", [device], [later, punch, punch, ...ignored], start, start + 3600000);
  assert.deepEqual(rows.map(p => p.p_source_event_id), ["original", "later"]);
  assert.equal(rows[0].p_device_user_id, "013");
  assert.equal(rows[0].p_punch_mode, "device_state");
  assert.equal(rows[0].p_verify_method, "fingerprint");
});

const [params] = matchedPunches("gym", [device], [punch], start, start + 3600000);
const missingBranch = { code: "23502", message: 'null value in column "branch_id" of relation "attendance_logs" violates not-null constraint' };
const methodCheck = { code: "23514", message: 'new row for relation "attendance_logs" violates check constraint "attendance_logs_method_check"' };

test("compatible retry preserves source, sole gym branch and raw fingerprint detail", async () => {
  const attempts = [], details = [];
  const db = {
    rpc(name, args) {
      assert.equal(name, "process_gateway_attendance");
      attempts.push(args);
      if (!args.p_branch_id) return { error: missingBranch };
      if (args.p_verify_method) return { error: methodCheck };
      return { data: { ok: true } };
    },
    from(table) {
      if (table === "branches") return {
        select() { return this; },
        eq(k, v) { assert.deepEqual([k, v], ["org_id", "gym"]); return this; },
        limit() { return { data: [{ id: "only" }] }; },
      };
      assert.equal(table, "gateway_attendance_events");
      return {
        update(value) { details.push(value); return this; },
        eq(k, v) { details.push([k, v]); return this; },
        is(k, v) { details.push([k, v]); return {}; },
      };
    },
  };
  assert.ok((await processGatewayPunch(db, params)).data.ok);
  assert.equal(attempts.length, 3);
  assert.deepEqual(attempts[2], { ...params, p_branch_id: "only", p_verify_method: null });
  assert.deepEqual(details, [{ verify_method: "fingerprint" }, ["org_id", "gym"],
    ["member_id", punch.member_id], ["source_event_id", "original"], ["verify_method", null]]);
});

test("no branch guessing, unrelated constraint retries or duplicate inserts", async () => {
  for (const outcome of [{ error: missingBranch }, { error: { code: "23514", message: "another check" } }, { data: { ok: true, duplicate: true } }]) {
    let attempts = 0;
    const db = {
      rpc() { attempts++; return outcome; },
      from() { return { select() { return this; }, eq() { return this; }, limit() { return { data: [{ id: "a" }, { id: "b" }] }; } }; },
    };
    assert.equal(await processGatewayPunch(db, params), outcome);
    assert.equal(attempts, 1);
  }
});
