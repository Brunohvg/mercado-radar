import test from "node:test";
import assert from "node:assert/strict";
import { loadTs } from "./load-ts.mjs";
const { measureImpact } = await loadTs("../lib/pilot/impact-rules.ts");
const DAY = 86400000;
const at = new Date("2026-11-01T12:00:00Z");
const sale = (offsetDays, quantity = 1, revenue = 50) => ({ at: new Date(at.getTime() + offsetDays * DAY), quantity, revenue });

test("ainda medindo antes de 7 dias", () => {
  const r = measureImpact({ actionAt: at, now: new Date(at.getTime() + 3 * DAY), sales: [sale(-2), sale(1)] });
  assert.equal(r.status, "MEASURING");
  assert.equal(r.daysLeft, 4);
});

test("vendas sobem depois da ação", () => {
  const sales = [...Array(7)].map((_, i) => sale(-1 - i * 2)).concat([...Array(14)].map((_, i) => sale(i + 0.5)));
  const r = measureImpact({ actionAt: at, now: new Date(at.getTime() + 20 * DAY), sales });
  assert.equal(r.beforePerDay, 0.5);
  assert.equal(r.afterPerDay, 1);
  assert.equal(r.changePercent, 100);
  assert.equal(r.status, "UP");
});

test("pouca venda não vira conclusão", () => {
  const r = measureImpact({ actionAt: at, now: new Date(at.getTime() + 10 * DAY), sales: [sale(-1), sale(2)] });
  assert.equal(r.status, "FEW_SALES");
});

test("variação pequena conta como estável", () => {
  const sales = [...Array(10)].map((_, i) => sale(-1 - i)).concat([...Array(10)].map((_, i) => sale(i + 0.2)));
  const r = measureImpact({ actionAt: at, now: new Date(at.getTime() + 14 * DAY), sales });
  assert.equal(r.changePercent, 0);
  assert.equal(r.status, "SAME");
});
