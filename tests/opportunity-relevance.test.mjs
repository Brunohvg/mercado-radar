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
