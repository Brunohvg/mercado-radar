import assert from "node:assert/strict";
import test from "node:test";
import { loadTs } from "./load-ts.mjs";
const { assessSponsorship: assess } = await loadTs("../lib/ads-portfolio.ts");
const base = {
  price: 30,
  stock: 20,
  fresh: true,
  complete: true,
  units: 10,
  orders: 8,
  profit: 100,
  averagePrice: 30,
  visits: 200,
  targetMargin: 20,
  leadDays: 7,
  median: 30,
  offers: 3,
  sponsorship: "none",
};
test("pilot preserves target margin and rounds the seven-day test down", () => {
  const r = assess(base);
  assert.equal(r.action, "Testar Ads");
  assert.equal(r.perUnit, 4);
  assert.equal(r.daily, 0.57);
  assert.equal(r.total, 3.99);
});
test("incomplete evidence, grouped attribution and stock prevent additional spend", () => {
  for (const delta of [
    { fresh: false },
    { complete: false },
    { visits: null },
    { visits: 1 },
    { orders: 2 },
    { sponsorship: "unknown" },
    { sponsorship: "group" },
    { stock: 1 },
    { profit: null },
    { price: 22 },
  ])
    assert.equal(assess({ ...base, ...delta }).daily, 0);
});
test("market gap or weak conversion sends listing to review", () => {
  assert.equal(assess({ ...base, median: 24 }).action, "Revisar oferta");
  assert.equal(assess({ ...base, visits: 1300 }).action, "Revisar oferta");
});
test("existing spend uses only directly attributed units", () => {
  assert.equal(
    assess({ ...base, sponsorship: { spent: 16, directUnits: 2 } }).action,
    "Pausar e revisar",
  );
  assert.equal(
    assess({ ...base, sponsorship: { spent: 8, directUnits: 2 } }).action,
    "Manter",
  );
});
test("spend without any sales is flagged on a complete window", () => {
  assert.equal(
    assess({
      ...base,
      orders: 0,
      units: 0,
      sponsorship: { spent: 10, directUnits: 0 },
    }).action,
    "Pausar e revisar",
  );
});
