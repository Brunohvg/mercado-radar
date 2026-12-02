import test from "node:test";
import assert from "node:assert/strict";
import { loadTs } from "./load-ts.mjs";
const { budgetGuard, budgetWithTest, adsWriteError } = await loadTs("../lib/ads-actions-rules.ts");

test("orçamento precisa ser positivo e dentro do teto", () => {
  assert.match(budgetGuard({ current: 20, proposed: 0.5 }), /pelo menos/);
  assert.match(budgetGuard({ current: null, proposed: 1500 }), /no máximo/);
  assert.equal(budgetGuard({ current: null, proposed: 30 }), null);
});

test("aumento grande de uma vez é bloqueado", () => {
  assert.equal(budgetGuard({ current: 20, proposed: 120 }), null);
  assert.match(budgetGuard({ current: 20, proposed: 121 }), /aos poucos/);
  assert.equal(budgetGuard({ current: 100, proposed: 300 }), null);
  assert.match(budgetGuard({ current: 100, proposed: 301 }), /aos poucos/);
});

test("teste soma ao orçamento atual", () => {
  assert.equal(budgetWithTest(20, 2.65), 22.65);
  assert.equal(budgetWithTest(null, 1.64), 1.64);
});

test("erros do Mercado Livre viram frases simples", () => {
  assert.match(adsWriteError(403, "forbidden"), /não liberou/);
  assert.match(adsWriteError(400, "invalid budget"), /invalid budget/);
});
