import assert from "node:assert/strict";
import { test } from "node:test";
import { matchesOpportunitySearch, opportunitySimilarity } from "../lib/opportunity-relevance.ts";

test("a categoria prevista nunca transforma disco ou outra fita em comparável floral", () => {
  assert.equal(matchesOpportunitySearch("fita floral", "Disco de vinil LP"), false);
  assert.equal(matchesOpportunitySearch("fita floral", "Fita para marcação de instrumental"), false);
  assert.equal(matchesOpportunitySearch("fita floral", "Kit de 3 fitas florais verdes"), true);
});
test("compara grafias equivalentes sem esquecer quantidade, dimensão ou marca informadas", () => {
  const q = "Fita Floral NEWZ 12 mm × 27 m";
  assert.equal(matchesOpportunitySearch(q, "Fitas florais 12mm 27m NEWZ para artesanato"), true);
  assert.equal(matchesOpportunitySearch(q, "Fitas florais 12mm 29m NEWZ para artesanato"), false);
  assert.equal(matchesOpportunitySearch(q, "Fitas florais 12mm 27m Lore"), false);
  assert.equal(matchesOpportunitySearch("kit 4 fita floral", "fita floral 12 mm"), false);
  assert.equal(opportunitySimilarity(q, "Fitas florais 12mm 27m NEWZ"), 1);
});

test("fio e linha encerados são a mesma família sem apagar marca, metragem ou quantidade", () => {
  assert.equal(matchesOpportunitySearch("kit linha encerada", "Kit 5 Rolos de Fio Encerado"), true);
  assert.equal(matchesOpportunitySearch("fio encerado 30m", "Linhas enceradas 30 m"), true);
  assert.equal(matchesOpportunitySearch("linha encerada 100g Cifa", "Fio Encerado 100g Urso"), false);
  assert.equal(matchesOpportunitySearch("linha encerada 30m", "Fio Encerado 50 m"), false);
  assert.equal(matchesOpportunitySearch("linha encerada", "Cera para linha de costura"), false);
  assert.equal(matchesOpportunitySearch("linha encerada", "Linhas Para Sapatos Bond N4 Encerada"), true);
});
