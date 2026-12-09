import assert from "node:assert/strict";
import test from "node:test";
import { loadTs } from "./load-ts.mjs";
const { answerQuestion, findProduct, detectDays, detectIntent } = await loadTs("../lib/assistant/answer.ts");
const p = (id, title, extra = {}) => ({ id, title, price: 50, stock: 10, units30: 30, revenue30: 1500, profitPerUnit: 10, cost: 20, ads: null, ...extra });
const facts = {
  storeName: "Loja",
  leadTimeDays: 7,
  historyComplete: true,
  totals: { 7: { revenue: 700, orders: 7, units: 8, profit: 90, profitCoverage: 100 }, 30: { revenue: 3000, orders: 30, units: 35, profit: 400, profitCoverage: 80 }, 90: { revenue: 9000, orders: 90, units: 100, profit: null, profitCoverage: 0 } },
  products: [
    p("MLB1", "Cola quente bastão fino 1kg"),
    p("MLB2", "Arame nº 22 encapado verde", { ads: { action: "Testar Ads", reason: "r", daily: 2.5, perUnit: 5, acosTarget: 10 } }),
    p("MLB3", "Arame nº 26 encapado branco", { profitPerUnit: -3 }),
  ],
};
test("understands days and intent in plain Portuguese", () => {
  assert.equal(detectDays("estoque para 15 dias", 30), 15);
  assert.equal(detectDays("quanto vendi na semana", 30), 7);
  assert.equal(detectIntent("quanto preciso de estoque"), "STOCK");
  assert.equal(detectIntent("vale fazer anúncio pago no arame?"), "ADS");
  assert.equal(detectIntent("quanto faturei?"), "REVENUE");
});
test("stock for N days uses the 30-day sales pace", () => {
  const a = answerQuestion("quanto preciso de estoque de cola quente para 15 dias?", facts);
  assert.equal(a.intent, "STOCK");
  assert.equal(a.product.id, "MLB1");
  // 1 un/dia × 15 = 15; tem 10 → comprar 5.
  assert.ok(a.lines.some((l) => l.includes("Compre 5 unidade")), a.lines.join("|"));
});
test("ambiguous product asks which one", () => {
  const a = answerQuestion("estoque do arame encapado para 10 dias", facts);
  assert.equal(a.candidates.length >= 2, true);
});
test("ads answer carries the budget and the ACOS explanation", () => {
  const a = answerQuestion("vale fazer anúncio no arame 22 verde?", facts);
  assert.equal(a.product.id, "MLB2");
  assert.ok(a.lines[0].startsWith("Sim"));
  assert.ok(a.lines.some((l) => l.includes("ACOS")));
});
test("revenue uses stored totals and never invents profit", () => {
  const a = answerQuestion("quanto faturei nos últimos 7 dias?", facts);
  assert.ok(a.lines[0].includes("7 dias"));
  const b = answerQuestion("qual meu lucro nos últimos 90 dias?", facts);
  assert.ok(!b.lines.some((l) => l.startsWith("Lucro conhecido")));
});
test("losses list products with negative profit", () => {
  const a = answerQuestion("quais produtos dão prejuízo?", facts);
  assert.ok(a.lines[0].includes("Arame nº 26"));
});
test("finds a product by MLB code", () => {
  assert.equal(findProduct("e o MLB3?", facts.products).product.id, "MLB3");
});
test("hoje, ontem and este mês answer with calendar totals, not the last 30 days", () => {
  const cal = { ...facts, calendar: { hoje: { revenue: 120, orders: 2, units: 2, profit: 20, profitCoverage: 100 }, ontem: { revenue: 300, orders: 5, units: 6, profit: null, profitCoverage: 0 }, mes: { revenue: 900, orders: 12, units: 14, profit: 150, profitCoverage: 100 } } };
  const ontem = answerQuestion("quanto vendi ontem?", cal);
  assert.match(ontem.lines[0], /^Ontem você vendeu R\$\s?300,00 em 5 pedido/);
  const mes = answerQuestion("qual meu lucro esse mês?", cal);
  assert.equal(mes.title, "Lucro");
  assert.match(mes.lines[0], /^Neste mês/);
  assert.match(answerQuestion("quanto vendi hoje", cal).lines[0], /^Hoje/);
});
test("a product asked for yesterday says it only has 30 days per product and links to that period", () => {
  const a = answerQuestion("quanto vendi de cola quente ontem?", facts);
  assert.match(a.lines[0], /só tenho os últimos 30 dias\. Para ontem/);
  assert.equal(a.link.href, "/vendas?periodo=ontem");
});

test("não confunde a origem de um pedido com o resultado agregado do Product Ads", () => {
  const product = p("MLB4", "Kit 4 Fitas Florais Verde e Marrom", {
    units30: 1, ads: { action: "Aguardar dados", reason: "O teste requer três pedidos pagos.", daily: 0, perUnit: 0, acosTarget: null,
      evidence: { spent: 1, directUnits: 0, indirectUnits: null } },
  });
  const f = { ...facts, products: [product] };
  for (const question of ["A venda da fita floral foi sem Ads?", "A venda da fita floral foi orgânica?"]) {
    const answer = answerQuestion(question, f);
    assert.equal(answer.intent, "ADS_ORIGIN");
    assert.match(answer.lines[0], /não identifica se um pedido específico/);
  }
  const decision = answerQuestion("Vale patrocinar a fita floral?", f);
  assert.equal(decision.intent, "ADS");
  assert.ok(decision.lines.some((line) => /indiretas não informadas/.test(line)));
  assert.ok(decision.lines.some((line) => /três pedidos/.test(line)));
});
