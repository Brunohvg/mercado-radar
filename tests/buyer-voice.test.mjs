import test from "node:test";
import assert from "node:assert/strict";
import { loadTs } from "./load-ts.mjs";
const { buyerVoice } = await loadTs("../lib/buyer-voice.ts");

test("perguntas repetidas sobre voltagem viram um tema com a correção", () => {
  const v = buyerVoice({
    questions: [{ text: "Qual a voltagem?", answered: true }, { text: "É bivolt?", answered: false }, { text: "Tem pronta entrega?", answered: true }],
    reviews: [],
  });
  assert.equal(v.themes[0].key, "voltage");
  assert.equal(v.themes[0].questions, 2);
  assert.match(v.themes[0].fix, /voltagem/);
  assert.ok(!v.themes.some((t) => t.key === "stock"), "uma pergunta só não vira tema");
});

test("reclamação em opinião negativa pesa mais que pergunta e nota alta não conta", () => {
  const v = buyerVoice({
    questions: [{ text: "Quantas unidades vem?", answered: true }, { text: "Vem quantas peças?", answered: true }],
    reviews: [{ text: "Veio quebrado, péssima qualidade", rate: 1 }, { text: "Qualidade ótima", rate: 5 }],
  });
  assert.equal(v.negativeReviews, 1);
  assert.equal(v.themes[0].key, "quality");
  assert.equal(v.themes[0].complaints, 1);
  assert.equal(v.themes[1].key, "quantity");
});

test("sem perguntas nem opiniões não inventa tema", () => {
  assert.deepEqual(buyerVoice({ questions: [], reviews: [] }).themes, []);
});
