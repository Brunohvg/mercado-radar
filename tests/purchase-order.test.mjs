import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { loadTs } from "./load-ts.mjs";

const { buildPurchaseOrders, orderMessage, purchaseCatalogEvidence } = await loadTs("../lib/purchase-order.ts");
const settings = { leadTimeDays: 7, safetyDays: 7, coverageDays: 21 };
const p = (id, stock, cost, supplier) => ({ mlItemId: id, title: "Produto " + id, stock, cost, supplier, status: "active" });

test("repõe só o que não cobre entrega + segurança, agrupado por fornecedor", () => {
  const orders = buildPurchaseOrders({
    products: [p("A", 5, 8, "Atacado BH"), p("B", 100, 8, "Atacado BH"), p("C", 2, null, "Outro"), p("D", 0, 10, null)],
    unitsSold: { A: 30, B: 30, C: 6 },
    days: 30,
    settings,
    suppliers: [{ id: "s1", name: "Atacado BH", leadTimeDays: 3, minOrderValue: 300, minOrderUnits: null, phone: "(31) 3222-1234", email: null, contactName: "Ana" }],
  });
  const bh = orders.find((o) => o.name === "Atacado BH");
  assert.deepEqual(bh.lines.map((l) => l.mlItemId), ["A"]);
  assert.equal(bh.lines[0].quantity, 16); // 1/dia × 21 dias − 5
  assert.equal(bh.total, 128);
  assert.equal(bh.minOrderGap, 172);
  assert.equal(bh.lines[0].urgent, false); // 5 dias > 3 de entrega
  const outro = orders.find((o) => o.name === "Outro");
  assert.equal(outro.registered, false);
  assert.equal(outro.missingCost, 1);
  assert.equal(orders.some((o) => o.lines.some((l) => l.mlItemId === "D")), false); // sem venda, sem compra
});

test("mensagem lista somente linhas financeiramente elegíveis", () => {
  const m = orderMessage({ name: "X", contact: { name: "Ana" } }, [{ title: "Kit", quantity: 10, unitCost: 2, purchaseEligible: true }]);
  assert.match(m, /Olá, Ana!/);
  assert.match(m, /10 un\. — Kit/);
  assert.match(m, /R\$\s20,00/);
  assert.throws(
    () => orderMessage({ name: "X", contact: null }, [{ title: "Kit", quantity: 1, unitCost: null, purchaseEligible: false }]),
    /linhas não elegíveis/,
  );
});

test("pedido mantém a necessidade preliminar visível, mas marca a linha sem gate", () => {
  const [order] = buildPurchaseOrders({
    products: [p("A", 0, 8, "Fornecedor")],
    unitsSold: { A: 30 },
    days: 30,
    settings,
    suppliers: [],
  });
  assert.equal(order.lines[0].purchaseEligible, false);
  assert.equal(order.lines[0].decisionAction, "VALIDATE_PROFIT");
  assert.match(order.lines[0].eligibilityReason, /financeira/);
});

const now = Date.UTC(2026, 11, 9, 4);
const finishedAt = new Date(now - 60_000);
const synced = {
  id: "s1", status: "SUCCESS", startedAt: new Date(now - 120_000), finishedAt, itemsRead: 3, itemsSaved: 3,
  metadata: { sellerUserId: "mine", total: 3, truncated: false, detailsUnavailable: 0,
    stockUnavailable: 0, pricesUnavailable: 0, statusUnverified: 0, visitsUnavailable: 1 },
};

test("only a stable, seller-scoped complete catalog has a six-hour expiration", () => {
  assert.deepEqual(purchaseCatalogEvidence(synced, { ...synced }, "mine", now), {
    state: "FRESH", validUntil: new Date(finishedAt.getTime() + 6 * 3_600_000).toISOString(),
  });
  assert.deepEqual(purchaseCatalogEvidence(synced, synced, "mine", finishedAt.getTime() + 6 * 3_600_000), {
    state: "STALE", validUntil: null,
  });
  // Confirmed empty seller is different from a seller with no snapshot.
  const empty = { ...synced, itemsRead: 0, itemsSaved: 0, metadata: { ...synced.metadata, total: 0 } };
  assert.equal(purchaseCatalogEvidence(empty, empty, "mine", now).state, "FRESH");
  assert.equal(purchaseCatalogEvidence(null, null, "mine", now).validUntil, null);
});

test("a later failed, running, or partial attempt cannot inherit confirmation", () => {
  for (const [status, state] of [["ERROR", "FAILED"], ["RUNNING", "RUNNING"], ["PARTIAL", "PARTIAL"]]) {
    const later = { ...synced, id: "s2", status, startedAt: new Date(now - 30_000), finishedAt: null };
    assert.deepEqual(purchaseCatalogEvidence(synced, later, "mine", now), { state, validUntil: null });
  }
  const overlap = { ...synced, id: "s2" };
  assert.equal(purchaseCatalogEvidence(synced, overlap, "mine", now).validUntil, null);
});

test("legacy counts, mismatched seller, missing stock/price and truncated snapshots are not verified", () => {
  for (const attempt of [
    { ...synced, metadata: { sellerUserId: "mine" } },
    { ...synced, metadata: { ...synced.metadata, sellerUserId: "other" } },
    { ...synced, metadata: { ...synced.metadata, stockUnavailable: 1 } },
    { ...synced, metadata: { ...synced.metadata, pricesUnavailable: 1 } },
    { ...synced, metadata: { ...synced.metadata, truncated: true } },
    { ...synced, itemsSaved: 2 },
  ]) {
    assert.equal(purchaseCatalogEvidence(attempt, attempt, "mine", now).validUntil, null);
  }
});

test("seller-scoped gate feeds server eligibility and all sharing actions", async () => {
  const route = await readFile(new URL("../app/api/purchase-order/route.ts", import.meta.url), "utf8");
  const ui = await readFile(new URL("../components/purchase-orders.tsx", import.meta.url), "utf8");
  assert.match(route, /workspaceId: s.workspaceId,\s*kind: "ML_PRODUCTS",\s*metadata: \{ path: \["sellerUserId"\], equals: s.sellerId \}/);
  const pilot = await readFile(new URL("../lib/pilot/load.ts", import.meta.url), "utf8");
  assert.match(pilot, /ordersHistoryCoverage\(\{ workspaceId: input.workspaceId, sellerUserId: input.sellerId,/);
  assert.match(route, /eligible: inputsConfirmed && decision.action === "RESTOCK"/);
  assert.match(ui, /const pending = confirmationAction \|\|/);
  assert.match(ui, /disabled=\{!canContactSupplier\}/);
  assert.match(ui, /canContactSupplier && whatsapp/);
  assert.match(ui, /canContactSupplier && order.contact\?\.email/);
  assert.match(ui, /Qtd\. preliminar/);
});
