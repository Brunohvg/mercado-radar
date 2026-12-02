import test from "node:test";
import assert from "node:assert/strict";
import { loadTs } from "./load-ts.mjs";
const { bestSellerPriceBand } = await loadTs("../lib/market-band.ts");
const row = (price) => ({ position: 1, id: "MLB1", kind: "ITEM", title: "x", price, thumbnail: null, permalink: null, soldQuantity: null });

test("faixa de preço dos mais vendidos usa só preços válidos", () => {
  assert.deepEqual(bestSellerPriceBand([10, 20, 30, 40, null, 0].map(row)), { count: 4, p25: 17.5, median: 25, p75: 32.5 });
});

test("menos de três preços não vira faixa", () => {
  assert.equal(bestSellerPriceBand([10, 20, null].map(row)), null);
});
