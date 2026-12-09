import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { runInNewContext } from "node:vm";
import test from "node:test";
import ts from "typescript";

const source = await readFile(new URL("../app/api/cron/radar-monitoring/route.ts", import.meta.url), "utf8");
const { outputText } = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
});
function fixture(failures = {}) {
  const calls = [], exports = {};
  const step = (key, value) => async () => {
    calls.push(key);
    if (failures[key] === true) throw new Error("redact fixture error");
    return failures[key] ?? value;
  };
  const deps = {
    "next/server": { NextResponse: { json: (data, opts) => Response.json(data, opts) } },
    "@/lib/mercado-livre": { getMlSessionForAccount: async id => id },
    "@/lib/ads-portfolio-review": { reviewAdsPortfolio: step("ads", { items: [1, 2] }) },
    "@/lib/prisma": { prisma: {
      mercadoLivreAccount: { findMany: async () => [{ id: "A" }, { id: "B" }] },
      radarUserSession: { deleteMany: step("sessions", { count: 1 }) },
    } },
    "@/lib/radar-monitoring": { refreshRadarWatchlist: step("watchlist", { unavailable: 0 }) },
    "@/lib/ml-sync": {
      syncMercadoLivreProducts: step("products", { partial: false, truncated: false }),
      syncMercadoLivreOrders: step("orders", { truncated: false, coveredDays: 30 }),
    },
    "@/lib/market-intel": { pruneMarketSnapshots: step("cleanup", 4) },
  };
  runInNewContext(outputText, {
    exports, require(name) { assert.ok(name in deps, name); return deps[name]; },
    URL, process: { env: { NODE_ENV: "production", RADAR_CRON_SECRET: "fixture" } },
  });
  return { calls, run: (authorized = true) => exports.GET(new Request(
    "https://radar.example/api/cron/radar-monitoring",
    { headers: authorized ? { Authorization: "Bearer fixture" } : undefined },
  )) };
}
test("optional watchlist failure cannot block seller imports or Ads", async () => {
  const { run } = fixture({ watchlist: true });
  const data = await (await run()).json();
  assert.equal(data.ok, false);
  assert.deepEqual(data.results.map(x => x.stages), new Array(2).fill({ products: "SUCCESS", orders: "SUCCESS", watchlist: "FAILED", ads: "SUCCESS" }));
  assert.deepEqual(data.results.map(x => x.adsReviewed), [2, 2]);
  assert.doesNotMatch(JSON.stringify(data), /redact fixture error/);
});
test("partial listings do not block orders or watchlist; Ads is skipped", async () => {
  const { run, calls } = fixture({ products: { partial: true, truncated: false } });
  const data = await (await run()).json();
  assert.deepEqual(data.results[0].stages, { products: "PARTIAL", orders: "SUCCESS", watchlist: "SUCCESS", ads: "SKIPPED" });
  assert.equal(data.results[0].adsReviewed, null);
  assert.equal(calls.includes("ads"), false);
});
test("failed orders and housekeeping preserve other stages; secret remains required", async () => {
  const { run, calls } = fixture({ orders: true, cleanup: true, sessions: true });
  assert.equal((await run(false)).status, 401);
  assert.deepEqual(calls, []);
  const data = await (await run()).json();
  assert.deepEqual(data.results[0].stages, { products: "SUCCESS", orders: "FAILED", watchlist: "SUCCESS", ads: "SKIPPED" });
  assert.deepEqual(data.maintenance, { snapshots: "FAILED", sessions: "FAILED" });
  assert.equal(data.prunedSnapshots, null);
});
