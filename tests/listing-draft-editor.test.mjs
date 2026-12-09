import assert from "node:assert/strict";
import { test } from "node:test";
import { needsAdvancedListingEditor } from "../lib/listing-draft-editor.ts";

test("rascunho básico abre no editor simples; campos que ele não mostra são preservados", () => {
  assert.equal(needsAdvancedListingEditor({categoryId:"MLB1234", publicationChannel:"TRADITIONAL", operatingCost:0}), false);
  for (const data of [{ barcode:"1234567890123" }, { categoryId:"" }, { publicationChannel:"CATALOG" },
    { brand:"Marca confirmada" }, { discountPercent:10 }, { operatingCost:3 }, { confirmedFacts:"Dados conferidos" }]) {
    assert.equal(needsAdvancedListingEditor({categoryId:"MLB1234", ...data}), true);
  }
  assert.equal(needsAdvancedListingEditor({categoryId:"MLB1234", brand:"Marca", attributes:{BRAND:"Marca"}}), false);
  assert.equal(needsAdvancedListingEditor(null), true);
});
