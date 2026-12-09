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
test("seven-day test keeps half the profit per ad sale and targets at least two extra sales", () => {
  const r = assess(base);
  assert.equal(r.action, "Testar Ads");
  assert.equal(r.perUnit, 5);
  assert.equal(r.acosTarget, 16.6);
  assert.equal(r.daily, 1.42);
  assert.equal(r.total, 9.94);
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
    { price: 20 },
  ])
    assert.equal(assess({ ...base, ...delta }).daily, 0);
});
test("market gap or weak conversion sends listing to review", () => {
  assert.equal(assess({ ...base, median: 24 }).action, "Revisar oferta");
  assert.equal(assess({ ...base, visits: 1300 }).action, "Revisar oferta");
});
test("existing spend uses only directly attributed units", () => {
  assert.equal(
    assess({ ...base, sponsorship: { spent: 24, directUnits: 2 } }).action,
    "Pausar e revisar",
  );
  // R$ 8 por venda contra R$ 10 de lucro: ainda lucrativo, mesmo abaixo da margem desejada.
  assert.equal(
    assess({ ...base, sponsorship: { spent: 16, directUnits: 2 } }).action,
    "Manter",
  );
  assert.equal(
    assess({ ...base, sponsorship: { spent: 20, directUnits: 10 } }).action,
    "Aumentar orçamento",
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

test("tiny spend without sales is noise, not a pause", () => {
  assert.equal(assess({ ...base, sponsorship: { spent: 0.49, directUnits: 0 } }).action, "Aguardar dados");
  assert.equal(assess({ ...base, orders: 0, units: 0, visits: 50, sponsorship: { spent: 2.6, directUnits: 0 } }).action, "Aguardar dados");
  assert.equal(assess({ ...base, sponsorship: { spent: 12, directUnits: 0 } }).action, "Pausar e revisar");
});
test("does not suggest an ads test that only pays off below 5% ACOS", () => {
  // R$ 24,90 deixando R$ 0,77 por venda: o teste exigiria ACOS de 1,5%.
  const r = assess({ ...base, price: 24.9, averagePrice: 24.9, units: 136, orders: 120, profit: 104.72, visits: 3600, stock: 140 });
  assert.equal(r.action, "Sem aporte");
  assert.equal(r.daily, 0);
  assert.match(r.reason, /ACOS/);
});

test("venda indireta confirmada impede sugerir pausa só pelas vendas diretas", () => {
  for (const directUnits of [0, 1]) {
    const result = assess({ ...base, sponsorship: { spent: 24, directUnits, indirectUnits: 3 } });
    assert.equal(result.action, "Aguardar dados");
    assert.match(result.reason, /margem dessas vendas indiretas/);
  }
});

test("gasto zero não vira sugestão de gastar até alcançar um valor mínimo", () => {
  const result = assess({ ...base, orders: 1, units: 1, sponsorship: { spent: 0, directUnits: 0, indirectUnits: 0 } });
  assert.equal(result.action, "Aguardar dados");
  assert.match(result.reason, /Não aumente o orçamento/);
  assert.equal(result.daily, 0);
});
