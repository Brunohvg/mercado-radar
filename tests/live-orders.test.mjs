import test from "node:test";
import assert from "node:assert/strict";
import { loadTs } from "./load-ts.mjs";
const { startOfSaoPauloDay, todaySummary, shipmentStatusLabel } = await loadTs("../lib/live-orders.ts");

test("dia começa à meia-noite de São Paulo", () => {
  assert.equal(startOfSaoPauloDay(new Date("2026-12-01T01:30:00Z")).toISOString(), "2026-11-30T03:00:00.000Z");
  assert.equal(startOfSaoPauloDay(new Date("2026-12-01T12:00:00Z")).toISOString(), "2026-12-01T03:00:00.000Z");
});

test("resumo de hoje compara com o mesmo horário dos 7 dias anteriores", () => {
  const now = new Date("2026-12-01T15:00:00Z"); // 12h em SP
  const o = (iso, total, profit = null, status = "paid") => ({ dateCreated: new Date(iso), status, total, profit, units: 1 });
  const orders = [
    o("2026-12-01T13:00:00Z", 50, 10),
    o("2026-12-01T14:00:00Z", 30),
    o("2026-12-01T14:30:00Z", 99, null, "cancelled"),
    o("2026-11-30T13:00:00Z", 70), // ontem antes do mesmo horário
    o("2026-11-30T20:00:00Z", 70), // ontem depois: não conta
  ];
  const r = todaySummary(orders, now);
  assert.equal(r.orders, 2);
  assert.equal(r.revenue, 80);
  assert.equal(r.profit, 10);
  assert.equal(r.usualOrdersByNow, 0.14);
  assert.equal(r.usualRevenueByNow, 10);
});

test("status de envio em português", () => {
  assert.equal(shipmentStatusLabel("ready_to_ship"), "Pronto para enviar");
  assert.equal(shipmentStatusLabel(null), null);
});
