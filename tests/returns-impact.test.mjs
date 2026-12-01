import test from "node:test";
import assert from "node:assert/strict";
import { loadTs } from "./load-ts.mjs";
const { returnsImpact } = await loadTs("../lib/returns-impact.ts");
const row = (o) => ({ mlItemId: "MLB1", title: "Pistola", quantity: 1, unitPrice: 50, profit: 12, refunded: false, claimed: false, shippingCost: 20, ...o });

test("devolução derruba o lucro real: vendas que ficaram menos o frete perdido, por todas as vendas", () => {
  const rows = [...Array(9)].map(() => row({})).concat(row({ refunded: true, claimed: true, profit: null }));
  const [r] = returnsImpact(rows);
  assert.equal(r.units, 10);
  assert.equal(r.returnedUnits, 1);
  assert.equal(r.returnRatePercent, 10);
  assert.equal(r.apparentProfitPerUnit, 12);
  assert.equal(r.realProfitPerUnit, (9 * 12 - 20) / 10);
  assert.equal(r.claims, 1);
});

test("produto sem devolução nem reclamação, ou com poucas vendas, não aparece", () => {
  assert.equal(returnsImpact([row({}), row({}), row({}), row({})]).length, 0);
  assert.equal(returnsImpact([row({ refunded: true }), row({})]).length, 0);
});

test("lucro desconhecido fica nulo em vez de virar zero", () => {
  const [r] = returnsImpact([row({ profit: null }), row({}), row({ refunded: true })]);
  assert.equal(r.apparentProfitPerUnit, null);
  assert.equal(r.realProfitPerUnit, null);
});
