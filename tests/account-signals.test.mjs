import test from "node:test";
import assert from "node:assert/strict";
import { loadTs } from "./load-ts.mjs";

const { evaluateMetric, evaluateAccountHealth, parseListingExperience, listingsAtRisk } = await loadTs("../lib/account-health.ts");
const { poissonCdf, detectSalesDrop, diagnoseDrop, parseCatalogCompetition } = await loadTs("../lib/pilot/signals-rules.ts");
const { buildBriefing } = await loadTs("../lib/pilot/briefing.ts");

/* ---------- Saúde da conta ---------- */

test("reclamações: 1 em 200 vendas é verde e cabe mais 1 antes do limite de 1%", () => {
  const m = evaluateMetric({ key: "claims", count: 1, base: 200 });
  assert.equal(m.level, 5);
  // limite 1% de 200 = 2 casos; mas reclamação só pesa a partir de 3, então cabem 2 - 1 = 1
  assert.equal(m.counting, false);
  assert.equal(m.headroom, 1);
});

test("reclamações: 6 em 300 vendas (2%) é verde-claro e está no limite", () => {
  const m = evaluateMetric({ key: "claims", count: 6, base: 300 });
  assert.equal(m.level, 4);
  assert.equal(m.limitPercent, 2);
  assert.equal(m.headroom, 0);
  assert.match(m.message, /No limite/);
});

test("cancelamentos acima de 4% ficam vermelhos, sem folga", () => {
  const m = evaluateMetric({ key: "cancellations", count: 9, base: 200 });
  assert.equal(m.level, 1);
  assert.equal(m.headroom, null);
});

test("atrasos só pesam com 10 envios ou mais", () => {
  const m = evaluateMetric({ key: "delayed", count: 3, base: 8 });
  assert.equal(m.counting, false);
  assert.equal(m.level, 5);
});

test("a reputação verde não é substituída por projeções e preserva as taxas oficiais", () => {
  const h = evaluateAccountHealth({
    level_id: "5_green",
    power_seller_status: "gold",
    transactions: { completed: 900, period: "historic", ratings: { positive: 1, negative: 0, neutral: 0 } },
    metrics: {
      sales: { period: "365 days", completed: 40 },
      claims: { rate: "0.0075", value: 3, period: "60 days" },
      cancellations: { rate: 0, value: 0 },
      delayed_handling_time: { rate: 0.02, value: 7, period: "365 days" },
    },
  });
  assert.equal(h.levelLabel, "Verde");
  assert.equal(h.colorState, "REPORTED");
  assert.equal(h.medal, "MercadoLíder Gold");
  assert.equal(h.sales, 40);
  assert.equal(h.period, "365 days");
  assert.deepEqual(h.ratings, { positivePercent: 100, negativePercent: 0, neutralPercent: 0, period: "historic" });
  assert.deepEqual(h.metrics.find((m) => m.key === "claims"),
    { key: "claims", name: "Reclamações", ratePercent: 0.75, count: 3, period: "60 days" });
  assert.equal(h.metrics.find((m) => m.key === "cancellations").ratePercent, 0);
  assert.equal(h.metrics.find((m) => m.key === "delayed").ratePercent, 2);
  assert.equal(h.metrics.find((m) => m.key === "delayed").count, 7);
  assert.equal(Object.hasOwn(h.metrics.find((m) => m.key === "delayed"), "base"), false);
  assert.equal(h.weakest, null);
  assert.equal(h.tone, "good");
  assert.doesNotMatch(h.headline, /mais 1|limite|folga/);
});

test("qualificação ausente, perfil sem cor e porcentagem fora do contrato não viram avaliação", () => {
  const { ratings, metrics, realLevel } = evaluateAccountHealth({
    level_id: "4_light_green", real_level: "red",
    transactions: { completed: 800, ratings: { positive: 0, negative: 0, neutral: 0 } },
    metrics: { delayed_handling_time: { value: 5 }, claims: { rate: 98 } },
  });
  assert.equal(realLevel, 1);
  assert.equal(ratings.positivePercent, null);
  assert.equal(metrics.length, 1);
  assert.equal(metrics[0].count, 5);
  assert.equal(metrics[0].ratePercent, null);
  assert.equal(evaluateAccountHealth({}).levelLabel, "Não informada");
  assert.equal(evaluateAccountHealth({ level_id: "5_unk" }).colorState, "UNAVAILABLE");
  assert.equal(evaluateAccountHealth({ level_id: null }).colorState, "NO_COLOR");
  assert.equal(evaluateAccountHealth({ transactions: { ratings: { positive: 0, negative: 1 } } }).ratings.positivePercent, 0);
  assert.equal(evaluateAccountHealth({ transactions: { ratings: { positive: 1, negative: 0.5 } } }).ratings.positivePercent, null);
});

test("sem cor ainda: não inventa reputação", () => {
  const h = evaluateAccountHealth({ level_id: null, metrics: {} });
  assert.equal(h.level, null);
  assert.equal(h.tone, "muted");
  assert.deepEqual(h.metrics, []);
});

test("experiência de compra: pausado pela reputação vem primeiro; verde fica fora", () => {
  const bad = parseListingExperience("MLB1", {
    status: { id: "paused", assigned_by: "reputation" },
    reputation: { color: "red", text: "Ruim", value: 30 },
    metrics_details: { problems: [{ quantity: "3", remedy: { text: "Revise a descrição." } }] },
  });
  const mid = parseListingExperience("MLB2", { reputation: { color: "orange", text: "Média", value: 50 } });
  const good = parseListingExperience("MLB3", { reputation: { color: "green", value: 100 }, metrics_details: { empty_state_title: "Sem problemas" } });
  assert.equal(bad.problems, 3);
  assert.equal(bad.advice, "Revise a descrição.");
  const unmeasured = parseListingExperience("MLB4", { reputation: { color: "gray", value: 0 } });
  assert.deepEqual(listingsAtRisk([mid, good, bad, unmeasured, null]).map((r) => r.mlItemId), ["MLB1", "MLB2"]);
});

/* ---------- Queda de vendas ---------- */

test("poisson: P(X ≤ 0 | λ=2) = e^-2", () => {
  assert.ok(Math.abs(poissonCdf(0, 2) - Math.exp(-2)) < 1e-12);
});

test("queda real: 2 pedidos na semana contra ritmo de 8 é alerta", () => {
  const d = detectSalesDrop({ recentOrders: 2, baselineOrders: 32 });
  assert.equal(d.expected, 8);
  assert.equal(d.changePercent, -75);
  assert.ok(d.pValue < 0.05);
});

test("pouca venda ou oscilação normal não vira alerta", () => {
  assert.equal(detectSalesDrop({ recentOrders: 0, baselineOrders: 8 }), null); // espera só 2
  assert.equal(detectSalesDrop({ recentOrders: 6, baselineOrders: 32 }), null); // -25%
  assert.equal(detectSalesDrop({ recentOrders: 2, baselineOrders: 16 }), null); // espera 4, p≈0,24
});

test("causa: visitas caíram junto, ou visitas iguais e conversão menor", () => {
  const visits = diagnoseDrop({ recentOrders: 2, baselineOrders: 32, recentVisits: 100, baselineVisits: 1600 });
  assert.equal(visits.cause, "VISITS");
  assert.equal(visits.visitsChangePercent, -75);
  const conv = diagnoseDrop({ recentOrders: 2, baselineOrders: 32, recentVisits: 400, baselineVisits: 1600 });
  assert.equal(conv.cause, "CONVERSION");
  assert.equal(conv.conversionBefore, 2);
  assert.equal(conv.conversionAfter, 0.5);
  assert.equal(diagnoseDrop({ recentOrders: 2, baselineOrders: 32, recentVisits: null, baselineVisits: null }).cause, "UNKNOWN");
});

/* ---------- Destaque do catálogo no briefing ---------- */

const settings = { taxPercent: 4, operatingCost: 1, targetMarginPercent: 20, leadTimeDays: 7, safetyDays: 7, coverageDays: 21 };
const product = (over) => ({ mlItemId: "MLB1", title: "Garrafa 1L", thumbnail: null, permalink: "https://produto.mercadolivre.com.br/MLB-1", price: 100, stock: 50, status: "active", cost: 40, ...over });
const sales = (n, price = 100) => Array.from({ length: n }, () => ({ mlItemId: "MLB1", quantity: 1, unitPrice: price, saleFee: price * 0.12, shippingShare: 0 }));
const brief = (catalog, over = {}) =>
  buildBriefing({ products: [product(over)], sales: sales(10), questions: [], settings, historyComplete: true, days: 30, catalog: [catalog] });

test("price_to_win: traduz vantagens que faltam e ignora as que você já tem", () => {
  const c = parseCatalogCompetition("MLB1", {
    status: "competing",
    price_to_win: 95.5,
    current_price: 100,
    boosts: [
      { id: "free_shipping", status: "boosted" },
      { id: "fulfillment", status: "opportunity" },
      { id: "x", status: "not_apply", description: "Não se aplica" },
    ],
    winner: { price: 95.6 },
  });
  assert.deepEqual(c.missingBoosts, ["Mercado Envios Full"]);
  assert.equal(c.priceToWin, 95.5);
});

test("destaque perdido com lucro dentro da meta oferece o preço para ganhar", () => {
  const b = brief({ mlItemId: "MLB1", status: "competing", priceToWin: 95.5, currentPrice: 100, winnerPrice: 95.6, missingBoosts: [] });
  const a = b.actions.find((x) => x.kind === "BUYBOX");
  assert.ok(a);
  assert.match(a.headline, /volta a ganhar/);
  assert.deepEqual(a.execute, { type: "PRICE", current: 100, suggested: 95.5 });
  assert.match(a.formula, /por venda/);
});

test("destaque perdido abaixo da meta: mostra o lucro mas não oferece o botão", () => {
  const b = brief({ mlItemId: "MLB1", status: "competing", priceToWin: 62, currentPrice: 100, winnerPrice: 62, missingBoosts: ["frete grátis"] });
  const a = b.actions.find((x) => x.kind === "BUYBOX");
  assert.match(a.headline, /lucra/);
  assert.match(a.detail, /abaixo da sua meta/);
  assert.match(a.detail, /frete grátis/);
  assert.equal(a.execute, undefined);
});

test("destaque perdido com prejuízo: diz que não vale baixar", () => {
  const b = brief({ mlItemId: "MLB1", status: "competing", priceToWin: 45, currentPrice: 100, winnerPrice: 45, missingBoosts: [] });
  const a = b.actions.find((x) => x.kind === "BUYBOX");
  assert.match(a.headline, /prejuízo/);
  assert.equal(a.execute, undefined);
});

test("quem está ganhando ou dividindo o destaque não recebe ação", () => {
  for (const status of ["winning", "sharing_first_place", "listed"]) {
    const b = brief({ mlItemId: "MLB1", status, priceToWin: 95, currentPrice: 100, winnerPrice: 100, missingBoosts: [] });
    assert.equal(b.actions.some((x) => x.kind === "BUYBOX"), false, status);
  }
});

test("queda de vendas vira ação com causa e preço que subiu", () => {
  const b = buildBriefing({
    products: [product({ price: 110 })],
    sales: sales(10),
    questions: [],
    settings,
    historyComplete: true,
    days: 30,
    drops: [{ mlItemId: "MLB1", observed: 2, expected: 8, changePercent: -75, pValue: 0.014, cause: "CONVERSION", visitsChangePercent: -5, conversionBefore: 2, conversionAfter: 0.5, baselineAvgPrice: 100 }],
  });
  const a = b.actions.find((x) => x.kind === "SALES_DROP");
  assert.match(a.headline, /caíram 75%/);
  assert.match(a.detail, /conversão caiu de 2% para 0,5%/);
  assert.match(a.detail, /preço subiu/);
  assert.equal(a.stake, 600); // 6 pedidos a menos × R$ 100
  assert.match(a.formula, /1,4%/);
});

test("Pergunte ao Radar entende reputação e responde com as métricas oficiais", async () => {
  const { answerQuestion, detectIntent } = await loadTs("../lib/assistant/answer.ts");
  assert.equal(detectIntent("Minha reputação está em risco?"), "REPUTATION");
  assert.equal(detectIntent("quantas reclamações ainda posso ter?"), "REPUTATION");
  const reputation = evaluateAccountHealth({ level_id: "4_light_green", transactions: { ratings: { positive: 1 } }, metrics: { sales: { period: "60 days", completed: 300 }, claims: { rate: 0.02, value: 6 } } });
  const facts = { storeName: "Loja", products: [], totals: {}, leadTimeDays: 7, historyComplete: true, reputation };
  const a = answerQuestion("minha reputação está em risco?", facts);
  assert.equal(a.title, "Sua reputação: Verde-claro");
  assert.ok(a.lines.some((l) => /Reclamações: 2% \(6 caso/.test(l)));
  assert.ok(a.lines.some((l) => /100% de avaliações positivas/.test(l)));
  assert.ok(a.lines.every((l) => !/mais 1|6 de 300/.test(l)));
  assert.match(answerQuestion("reputação", { ...facts, reputation: null }).lines[0], /Não consegui/);
});

test("fora do destaque, margem baixa não oferece subir o preço", () => {
  const b = buildBriefing({
    products: [product({ price: 60, cost: 40 })],
    sales: sales(10, 60),
    questions: [],
    settings,
    historyComplete: true,
    days: 30,
    catalog: [{ mlItemId: "MLB1", status: "competing", priceToWin: 55, currentPrice: 60, winnerPrice: 55, missingBoosts: [] }],
  });
  const floor = b.actions.find((x) => x.kind === "BELOW_FLOOR" || x.kind === "LOSS");
  assert.ok(floor);
  if (floor.kind === "BELOW_FLOOR") {
    assert.equal(floor.execute, undefined);
    assert.match(floor.detail, /fora do destaque/);
  }
});
