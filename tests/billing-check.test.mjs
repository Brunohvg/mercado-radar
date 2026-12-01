import test from "node:test";
import assert from "node:assert/strict";
import { loadTs } from "./load-ts.mjs";
const { checkBilling, billingKind } = await loadTs("../lib/billing-check.ts");
const e = (o) => ({ amount: 10, type: "CHARGE", subType: "CVML", label: "Tarifa de venda", orderIds: ["1"], ...o });

test("classifica pelos tipos da fatura", () => {
  assert.equal(billingKind("CVML", ""), "saleFee");
  assert.equal(billingKind("CXD", "Cargo por Mercado Envíos"), "shipping");
  assert.equal(billingKind("PADS", ""), "ads");
  assert.equal(billingKind("CXDED", "Tarifa de devolução"), "other");
  assert.equal(billingKind("XYZ", "Tarifa de venda clássica"), "saleFee");
});

test("compara pedido a pedido e o bônus abate a cobrança", () => {
  const entries = [
    e({ amount: 12, orderIds: ["1"] }),
    e({ amount: 21.45, subType: "CXD", label: "Envios", orderIds: ["1"] }),
    e({ amount: 2, type: "BONUS", subType: "BXD", label: "Bonificação do cargo por venda", orderIds: ["1"] }),
    e({ amount: 9, orderIds: ["2"] }),
    e({ amount: 50, subType: "PADS", label: "Product Ads", orderIds: [] }),
  ];
  const r = checkBilling(entries, [
    { mlOrderId: "1", fee: 10, shipping: 20, profit: 15 },
    { mlOrderId: "2", fee: 9, shipping: null, profit: 5 },
    { mlOrderId: "3", fee: 9, shipping: 0, profit: 5 },
  ]);
  assert.equal(r.ordersMatched, 2);
  assert.equal(r.billedFee, 19); // 12 − 2 + 9
  assert.equal(r.billedShipping, 21.45);
  assert.equal(r.radarFee, 19);
  assert.equal(r.radarShipping, 20);
  assert.equal(r.difference, 1.45);
  assert.equal(r.radarProfit, 20);
  assert.equal(r.realProfit, 18.55);
  assert.equal(r.totals.ads, 50);
  assert.equal(r.bonuses, 2);
  assert.deepEqual(r.biggestGaps.map((g) => g.mlOrderId), ["1"]);
});

test("lançamento de vários pedidos não é atribuído a nenhum, e lucro desconhecido fica nulo", () => {
  const r = checkBilling([e({ orderIds: ["1", "2"] })], [{ mlOrderId: "1", fee: 10, shipping: 0, profit: null }]);
  assert.equal(r.ordersMatched, 0);
  assert.equal(r.totals.saleFee, 10);
  assert.equal(r.realProfit, null);
});

test("pedido cobrado só de tarifa não conta frete zero contra o Radar", async () => {
  const { checkBilling: cb } = await loadTs("../lib/billing-check.ts");
  const r = cb([e({ amount: 10, orderIds: ["1"] })], [{ mlOrderId: "1", fee: 10, shipping: 20, profit: 5 }]);
  assert.equal(r.ordersMatched, 1);
  assert.equal(r.radarShipping, 0);
  assert.equal(r.difference, 0);
});

test("agrupa as linhas da fatura e dá nome a códigos", async () => {
  const { groupBillingLines, lineLabel } = await loadTs("../lib/billing-check.ts");
  const g = groupBillingLines([
    { label: "CVVML", type: "CV", amount: 355.53 },
    { label: "CVVPRC", type: "CV", amount: 45.55 },
    { label: "BVVML", type: "BXD", amount: -16.03 },
    { label: "Tarifa de envio extra ou intermunicipal", type: "CXD", amount: 744.8 },
    { label: "Campanhas de publicidade - Product Ads", type: "PADS", amount: 140.92 },
    { label: "CFONPN", type: "", amount: 65.31 },
  ]);
  assert.deepEqual(g.map((x) => x.kind), ["saleFee", "shipping", "ads", "other"]);
  assert.equal(g[0].amount, 385.05);
  assert.equal(lineLabel("CVVML", "CV"), "Tarifa de venda (CVVML)");
  assert.equal(lineLabel("BVVML", "BXD"), "Bonificação: tarifa de venda (BVVML)");
  assert.equal(lineLabel("CFONPN", ""), "Cobrança (CFONPN)");
});
