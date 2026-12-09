import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import { loadTs } from "./load-ts.mjs";

const quality = await loadTs("../lib/ml-catalog-sync-quality.ts");

test("seller pages require complete and consistent authority before reconciliation", async () => {
  const fetch = (results, total) => ({ results, paging: { total } });
  assert.deepEqual(await quality.collectSellerCatalog(async (offset) => offset === 0
    ? fetch(["MLB101"], 2) : fetch(["MLB102"], 2)), {
    ids: ["MLB101", "MLB102"], total: 2, complete: true,
  });
  const badPages = [
    [(offset) => offset === 0 ? fetch(["MLB101"], 2) : fetch([], 2), 2],
    [(offset) => offset === 0 ? fetch(["MLB101"], 3) : fetch(["MLB101"], 3), 3],
    [(offset) => offset === 0 ? fetch(["MLB101"], 2) : fetch(["MLB102"], 3), 2],
    [() => fetch(["MLB101"], undefined), null],
    [() => fetch(["MLB101", "MLB102"], 1), 1],
    [() => fetch(undefined, 0), 0],
    [() => fetch(["invalid"], 1), 1],
  ];
  for (const [read, total] of badPages) {
    const snapshot = await quality.collectSellerCatalog(async (offset) => read(offset));
    assert.equal(snapshot.complete, false);
    assert.equal(snapshot.total, total);
  }
  const limited = await quality.collectSellerCatalog(async (offset) => fetch(
    Array.from({ length: 50 }, (_, i) => "MLB" + (100 + i + offset)),
    250,
  ));
  assert.equal(limited.ids.length, quality.CATALOG_BATCH_LIMIT);
  assert.equal(limited.complete, false);
  assert.equal((await quality.collectSellerCatalog(async () => fetch([], 0))).complete, true);
});

function detail(id, status = "active", stock = 6, sub = [], sellerId = "seller") {
  return {
    id, status, sellerId, title: `Listing ${id}`, currentPrice: 60, raw: {
      body: { available_quantity: stock, sub_status: sub, sold_quantity: 8 },
    },
  };
}

const source = await readFile(new URL("../lib/ml-sync.ts", import.meta.url), "utf8");
const { outputText } = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
});

function exercise({ page, bulk, prices }) {
  const exports = {};
  const runs = [];
  const settlements = [];
  const rows = new Map([
    ["MLB101", { status: "active", availableQuantity: 9, currentPrice: 73, visitsTotal: 120 }],
    ["MLB102", { status: "active", availableQuantity: 9, currentPrice: 70, visitsTotal: 100 }],
    ["MLB103", { status: "active", availableQuantity: 7, currentPrice: 90, visitsTotal: 80 }],
  ]);
  let unlistedReads = 0;
  function update(id, change) {
    const previous = rows.get(id) ?? {};
    rows.set(id, { ...previous, ...Object.fromEntries(Object.entries(change).filter(([, v]) => v !== undefined)) });
  }
  const modules = {
    "@/lib/ml-catalog-sync-quality": quality,
    "@/lib/competitor-sales-velocity": { apiSold: (raw) => raw.body.sold_quantity },
    "@/lib/sales-economics": {},
    "@/lib/recalculate-order": {},
    "@/lib/market-intel": { recordOwnListings: async (_id, items) => settlements.push(...items) },
    "@/lib/prisma": {
      prisma: {
        syncRun: {
          create: async ({ data }) => (runs.push(data), { id: "sync" }),
          update: async ({ data }) => (runs.push(data), { id: "sync" }),
        },
        mercadoLivreProduct: {
          findMany: async ({ where }) => {
            unlistedReads++;
            return [...rows.keys()].filter((id) => !where.mlItemId.notIn.includes(id)).map((mlItemId) => ({ mlItemId }));
          },
          upsert: async ({ where, update: data, create }) => update(where.mlItemId, rows.has(where.mlItemId) ? data : create),
          update: async ({ where, data }) => update(where.mlItemId, data),
          updateMany: async ({ where, data }) => {
            if (!rows.has(where.mlItemId)) return { count: 0 };
            update(where.mlItemId, data);
            return { count: 1 };
          },
        },
      },
    },
    "@/lib/mercado-livre": {
      getMlSession: async () => ({ accessToken: "synthetic", account: { workspaceId: "workspace", mercadoLivreUserId: "seller" } }),
      getSellerItemIds: page,
      getItemsBulk: bulk,
      getItemsCurrentPrices: prices ?? (async () => ({})),
      getItemsVisitTotals: async () => { throw Error("provider has no visit report"); },
    },
  };
  runInNewContext(outputText, { exports, require(name) { assert.ok(name in modules, name); return modules[name]; }, console });
  return { runs, rows, settlements, reads: () => unlistedReads, run: exports.syncMercadoLivreProducts };
}

test("real sync service saves only confirmed fields and never closes omitted stock", async () => {
  const { rows, settlements, runs, run, reads } = exercise({
    page: async () => ({ results: ["MLB101", "MLB104"], paging: { total: 2 }, seller_id: "seller" }),
    bulk: async ({ itemIds }) => itemIds.includes("MLB101")
      ? [detail("MLB101", "active", 8)] // MLB104 omitted or per-item rejected
      : [detail("MLB102", "closed")], // MLB103 omitted, not confirmed closed
  });
  const result = await run();
  assert.equal(reads(), 1);
  assert.equal(rows.get("MLB101").availableQuantity, 8);
  assert.equal(rows.get("MLB101").currentPrice, 73);
  assert.equal(rows.get("MLB101").visitsTotal, 120);
  assert.equal(settlements[0].price, null);
  assert.equal(settlements[0].visitsTotal, null);
  assert.equal(rows.get("MLB102").status, "closed");
  assert.equal(rows.get("MLB102").availableQuantity, 0);
  assert.equal(rows.get("MLB103").status, "active");
  assert.equal(rows.get("MLB103").availableQuantity, 7);
  assert.equal(rows.has("MLB104"), false);
  assert.equal(runs[0].metadata.sellerUserId, "seller");
  assert.equal(runs[1].status, "PARTIAL");
  assert.equal(result.statusUnverified, 1);
  assert.equal(result.detailsUnavailable, 1);
  assert.equal(result.pricesUnavailable, 1);
});

test("incomplete paging never runs removal reconciliation; per-item unknown stock is preserved", async () => {
  const { rows, runs, run, reads } = exercise({
    page: async ({offset}) => offset === 0 ? { results: ["MLB101", "MLB104"], paging: { total: 3 } } : { results: [], paging: { total: 3 } },
    bulk: async () => [detail("MLB101", "active", null), detail("MLB104", "active", null)],
    prices: async () => ({ MLB101: 55 }),
  });
  const result = await run();
  assert.equal(reads(), 0);
  assert.equal(rows.get("MLB101").availableQuantity, 9);
  assert.equal(rows.get("MLB101").currentPrice, 55);
  assert.equal(rows.has("MLB104"), false);
  assert.equal(result.truncated, true);
  assert.equal(result.stockUnavailable, 2);
  assert.equal(runs[1].status, "PARTIAL");
});

test("health exposes attempts, completion and metrics separately and uses official existing logistics only", () => {
  const now = Date.UTC(2026, 11, 9, 3);
  const complete = new Date(now - 70_000);
  const record = {
    status: "PARTIAL",
    startedAt: new Date(now - 10_000),
    finishedAt: new Date(now - 1000),
    itemsRead: 2, itemsSaved: 1,
    metadata: { total: 3, visitsUnavailable: 1, truncated: true },
  };
  const view = quality.catalogSyncView(record, complete, now);
  assert.equal(view.state, "PARTIAL");
  assert.equal(view.lastCompleteAt, complete.toISOString());
  assert.equal(view.affected.visits, 1);
  assert.equal(view.truncated, true);
  assert.equal(quality.catalogSyncView({ ...record, status: "ERROR" }, complete, now).state, "FAILED");
  assert.equal(quality.catalogSyncView({ ...record, status: "RUNNING", finishedAt: null }, complete, now).state, "RUNNING");
  assert.equal(quality.catalogSyncView({ ...record, status: "SUCCESS" }, new Date(now - quality.CATALOG_REFRESH_MS), now).state, "STALE");
  assert.equal(quality.catalogSyncView(null, null, now).state, "UNKNOWN");
  assert.equal(quality.confirmedListingLogistics({ body: { shipping: { logistic_type: "xd_drop_off" } } }), null);
  assert.deepEqual(quality.confirmedListingLogistics({
    body: { shipping: { mode: "me2", logistic_type: "xd_drop_off" } },
  }), { shippingMode: "me2", logisticType: "xd_drop_off" });
});
