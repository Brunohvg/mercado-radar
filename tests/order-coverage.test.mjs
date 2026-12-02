import assert from "node:assert/strict";
import test from "node:test";
import { loadTs } from "./load-ts.mjs";
const { coverageFromWindows } = await loadTs("../lib/order-coverage-rules.ts");
const H = 3_600_000, D = 24 * H, now = Date.parse("2026-11-30T20:00:00Z");
const run = (hoursAgo, days, truncated = false) => ({ finishedAt: new Date(now - hoursAgo * H), days, truncated });
const opts = { days: 30, maxAgeMs: D, now };

test("a short refresh after a 30-day sync keeps the history complete", () => {
  assert.equal(coverageFromWindows([run(0.1, 7), run(1, 30)], opts).complete, true);
});
test("a single 30-day sync is complete; a single 7-day sync is not", () => {
  assert.equal(coverageFromWindows([run(2, 30)], opts).complete, true);
  assert.equal(coverageFromWindows([run(2, 7)], opts).complete, false);
});
test("stale latest sync is never complete", () => {
  assert.equal(coverageFromWindows([run(30, 90)], opts).complete, false);
});
test("a gap between windows breaks coverage", () => {
  // 7-day window today, 30-day window finished 10 days ago: days 7..10 uncovered.
  assert.equal(coverageFromWindows([run(1, 7), run(10 * 24, 30)], { ...opts, deepMaxAgeMs: 30 * D }).complete, false);
});
test("truncated latest sync does not count", () => {
  assert.equal(coverageFromWindows([run(1, 30, true), run(3, 30)], opts).complete, false);
});
test("old deep syncs beyond the deep age limit are ignored", () => {
  assert.equal(coverageFromWindows([run(1, 7), run(6 * 24, 90)], { ...opts, deepMaxAgeMs: 3 * D }).complete, false);
  assert.equal(coverageFromWindows([run(1, 7), run(6 * 24, 90)], opts).complete, true);
});
