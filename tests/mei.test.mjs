import test from "node:test";
import assert from "node:assert/strict";
import { loadTs } from "./load-ts.mjs";
const { meiMeter } = await loadTs("../lib/mei.ts");

test("ano todo importado: quanto falta e projeção pelo ritmo", () => {
  const now = new Date(2026, 6, 1); // 1º de julho
  const m = meiMeter({ now, yearRevenue: 40_000, monthRevenue: 6_000, coveredFrom: new Date(2025, 11, 1) });
  assert.equal(m.fullYear, true);
  assert.equal(m.remaining, 41_000);
  assert.ok(m.projectedYear > 79_000 && m.projectedYear < 82_000);
  assert.equal(m.openingNowLimit, 6_750 * 6);
});

test("ritmo alto passa do teto antes de dezembro e vira atenção", () => {
  const now = new Date(2026, 5, 1);
  const m = meiMeter({ now, yearRevenue: 50_000, monthRevenue: 10_000, coveredFrom: new Date(2026, 0, 1) });
  assert.equal(m.status, "attention");
  assert.ok(m.crossesInMonth != null && m.crossesInMonth < 11);
});

test("acima de 20% do teto é excesso; até 20% é passou", () => {
  const now = new Date(2026, 11, 1);
  assert.equal(meiMeter({ now, yearRevenue: 90_000, monthRevenue: 0, coveredFrom: new Date(2026, 0, 1) }).status, "over");
  assert.equal(meiMeter({ now, yearRevenue: 100_000, monthRevenue: 0, coveredFrom: new Date(2026, 0, 1) }).status, "excess");
});

test("sem o ano todo importado, estima o ano pelo período que existe", () => {
  const now = new Date(2026, 11, 1);
  const m = meiMeter({ now, yearRevenue: 1_800, monthRevenue: 0, coveredFrom: new Date(2026, 10, 1) });
  assert.equal(m.fullYear, false);
  assert.ok(m.yearRevenue > 19_000 && m.yearRevenue < 21_000);
});

test("estimativa acima do teto sem o ano todo só acende atenção", () => {
  const m = meiMeter({ now: new Date(2026, 11, 1), yearRevenue: 10_000, monthRevenue: 0, coveredFrom: new Date(2026, 10, 1) });
  assert.equal(m.fullYear, false);
  assert.equal(m.status, "attention");
});
