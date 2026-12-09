import assert from "node:assert/strict";
import test from "node:test";
import { loadTs } from "./load-ts.mjs";
const { officialListingContext, composeListingImprovement } = await loadTs("../lib/listing-improvement-grounding.ts");
const item = {
  id: "MLB123456", seller_id: 10, title: "Base para Chaveiro",
  category_id: "MLB12354",
  attributes: [
    { id: "MATERIAL", name: "irrelevant", value_name: "Ferro" },
    { id: "WIDTH", value_struct: { number: 2.1, unit: "cm" } },
    { id: "COLOR", values: [{ name: "Dourada" }, { name: "Prata" }] },
    { id: "MODEL", value_id: "-1", value_name: "Não se aplica" },
    { id: "SELLER_SKU", value_name: "private-111" },
    { id: "BRAND", value_name: "test@example.invalid" },
  ],
};
test("only verified seller & official useful product facts; no competitors, guessed sizes, or contact data", () => {
  assert.equal(officialListingContext(item, item.id, "11", "texto"), null);
  const grounded = officialListingContext(item, item.id, "10", "Uso em artesanato. Não acompanha argola.\nContato: me@example.invalid");
  assert.deepEqual(grounded.facts.map(x => x.id), ["MATERIAL", "WIDTH"]);
  assert.equal(JSON.stringify(grounded).includes("@"), false);
  const result = composeListingImprovement(grounded, {
    titleAttributeIds: ["MATERIAL", "WIDTH", "ALUMINIO", "DOURADA"],
    descriptionAttributeIds: ["WIDTH", "MATERIAL", "COLOR", "SELLER_SKU"],
  });
  assert.equal(result.title, "Base para Chaveiro Ferro");
  assert.match(result.description, /Não acompanha argola/);
  assert.match(result.description, /Largura: 2\.1 cm/);
  assert.match(result.description, /Material: Ferro/);
  assert.doesNotMatch(result.description, /Dourada|private|@/);
  assert.equal(result.keptCurrentDescription, true);
});
test("unreadable or long description never replaced and unknown IDs don't create any claim", () => {
  const long = "Não cortem o aviso. ".repeat(250);
  for (const description of [null, long]) {
    const grounded = officialListingContext(item, item.id, "10", description);
    const result = composeListingImprovement(grounded, { titleAttributeIds: ["GOLD"], descriptionAttributeIds: ["MATERIAL"] });
    assert.equal(result.title, null);
    assert.equal(result.description, "");
  }
  const grounded = officialListingContext({...item,title:"A".repeat(58)}, item.id, "10", "");
  const result = composeListingImprovement(grounded,{titleAttributeIds:["MATERIAL"],descriptionAttributeIds:["UNKNOWN"]});
  assert.equal(result.title,null);
  assert.equal(result.description,"");
});
