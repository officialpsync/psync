import assert from "node:assert/strict";
import test from "node:test";
import { dateBounds, parseSelection, previousPeriod, reportRows, validCustom, withDateBounds, withinRange } from "../lib/reportDateRange.ts";

const today = new Date("2024-03-01T00:10:00Z");

test("presets include today and span exactly the requested number of UTC days", () => {
  for (const [preset, days] of [["week", 7], ["month", 30], ["quarter", 90]]) {
    const bounds = dateBounds({ preset }, today);
    assert.equal(bounds.until, "2024-03-02");
    assert.equal((Date.parse(bounds.until) - Date.parse(bounds.start)) / 86400000, days);
    assert.equal(previousPeriod(bounds).until, bounds.start);
    assert.ok(withinRange(today.toISOString(), bounds));
  }
  assert.equal(dateBounds({ preset: "all" }), null);
  assert.equal(previousPeriod(null), null);
  assert.ok(withinRange("1890-01-01", null));
});

test("custom bounds reject invalid dates and include the entire last day", () => {
  assert.ok(validCustom("2024-02-29", "2024-02-29"));
  assert.equal(validCustom("2023-02-29", "2023-03-01"), false);
  assert.equal(validCustom("2024-03-01", "2024-02-29"), false);
  assert.equal(parseSelection('{"preset":"custom","start":"","end":""}').preset, "month");
  const bounds = dateBounds({ preset: "custom", start: "2024-02-29", end: "2024-02-29" });
  assert.equal(withinRange("2024-02-28T23:59:59.999999Z", bounds), false);
  assert.ok(withinRange("2024-02-29T00:00:00Z", bounds));
  assert.ok(withinRange("2024-03-01T05:29:59.999999+05:30", bounds));
  assert.equal(withinRange("2024-03-01T00:00:00Z", bounds), false);
});

test("All Time preserves the scoped query; bounded reads append half-open timestamp or DATE predicates", () => {
  const predicates = [["org_id", "eq", "tenant-a"]];
  const query = { filter(...args) { predicates.push(args); return this; } };
  assert.equal(withDateBounds(query, "paid_at", null), query);
  const bounds = { start: "2024-02-29", until: "2024-03-01" };
  withDateBounds(query, "paid_at", bounds);
  withDateBounds(query, "booked_for", bounds, true);
  assert.deepEqual(predicates, [
    ["org_id", "eq", "tenant-a"], ["paid_at", "gte", "2024-02-29T00:00:00Z"], ["paid_at", "lt", "2024-03-01T00:00:00Z"],
    ["booked_for", "gte", "2024-02-29"], ["booked_for", "lt", "2024-03-01"],
  ]);
});

test("historical exports read beyond the server limit and propagate page errors", async () => {
  const records = Array.from({ length: 1063 }, (_, id) => id);
  const build = () => ({
    order(key) { assert.equal(key, "id"); return this; },
    async range(start, end) {
      if (start === records.length) return { data: null, error: { code: "PGRST103" } };
      return { data: records.slice(start, Math.min(end + 1, start + 100)), error: null };
    },
  });
  assert.deepEqual((await reportRows(build)).data, records);
  await assert.rejects(reportRows(build, AbortSignal.abort()));
  await assert.rejects(reportRows(() => ({ ...build(), range: async () => { throw Error("permission denied"); } })), /permission denied/);
});
