import test from "node:test";
import assert from "node:assert/strict";
import { loadTs } from "./load-ts.mjs";
const { digestSubject, digestText, digestHtml } = await loadTs("../lib/daily-digest.ts");
const base = {
  storeName: "Loja <Teste>",
  day: "2026-12-01",
  yesterday: { orders: 3, revenue: 150, profit: 40 },
  weekAvgRevenue: 100,
  questions: { total: 2, oldest: [{ text: "Tem azul?", title: "Ilhós", hours: 5 }] },
  lowStock: [{ title: "Cola", stock: 3, days: 2 }],
  actions: [{ headline: "Repor estoque", title: "Cola", stakeLabel: "R$ 300/mês em vendas" }],
  stuckCapital: 380,
  mei: { usedPercent: 40.4, remaining: 48000 },
  appUrl: "https://radar.exemplo.com.br",
};

test("assunto resume vendas, perguntas e estoque", () => {
  const s = digestSubject(base);
  assert.match(s, /3 vendas ontem/);
  assert.match(s, /2 perguntas sem resposta/);
  assert.match(s, /1 produto acabando/);
});

test("texto compara com a média e lista o que fazer", () => {
  const t = digestText(base);
  assert.match(t, /50% acima da média da semana/);
  assert.match(t, /1\. Repor estoque/);
  assert.match(t, /MEI: 40%/);
});

test("HTML escapa o que vem do vendedor", () => {
  const h = digestHtml(base);
  assert.ok(h.includes("Loja &lt;Teste&gt;"));
  assert.ok(!h.includes("Loja <Teste>"));
});
