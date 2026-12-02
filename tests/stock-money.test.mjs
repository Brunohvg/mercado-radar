import test from "node:test";
import assert from "node:assert/strict";
import { loadTs } from "./load-ts.mjs";
const { stockMoney } = await loadTs("../lib/stock-money.ts");
const now = new Date("2026-12-01T12:00:00Z");
const old = new Date("2026-01-01T00:00:00Z");
const p = (o) => ({ mlItemId: "A", title: "x", status: "active", price: 50, stock: 10, netCost: 20, listingCreatedAt: old, ...o });
const s = (o) => ({ mlItemId: "A", units: 10, revenue: 500, profit: 100, lastSaleAt: new Date("2026-11-30T00:00:00Z"), ...o });

test("curva ABC: quem faz 80% do faturamento é A", () => {
  const r = stockMoney(
    [p({ mlItemId: "A" }), p({ mlItemId: "B" }), p({ mlItemId: "C" })],
    [s({ mlItemId: "A", revenue: 800 }), s({ mlItemId: "B", revenue: 150 }), s({ mlItemId: "C", revenue: 50 })],
    now,
  );
  assert.deepEqual(r.rows.map((x) => x.abc), ["A", "B", "C"]);
  assert.equal(r.abc.A.share, 80);
  assert.equal(r.topShareOfProducts, 33.33);
});

test("estoque sem venda há 60 dias é parado, com o dinheiro empatado", () => {
  const r = stockMoney([p({ mlItemId: "Z", stock: 30, netCost: 5 })], [s({ mlItemId: "Z", units: 2, lastSaleAt: new Date("2026-09-01T00:00:00Z") })], now);
  assert.equal(r.rows[0].flag, "PARADO");
  assert.equal(r.capital.stuck, 150);
});

test("estoque para mais de 120 dias é lento; anúncio novo não é marcado", () => {
  const r = stockMoney(
    [p({ mlItemId: "L", stock: 100 }), p({ mlItemId: "N", stock: 50, listingCreatedAt: new Date("2026-11-20T00:00:00Z") })],
    [s({ mlItemId: "L", units: 30 })],
    now,
  );
  assert.equal(r.rows[0].flag, "LENTO");
  assert.equal(r.rows[0].coverDays, 300);
  assert.equal(r.rows[1].flag, null);
});

test("sem custo cadastrado, o dinheiro parado fica em branco e é contado", () => {
  const r = stockMoney([p({ mlItemId: "Q", netCost: null })], [], now);
  assert.equal(r.rows[0].capital, null);
  assert.equal(r.capital.withoutCost, 1);
  assert.equal(r.rows[0].flag, "PARADO");
});
