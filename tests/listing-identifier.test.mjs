import test from "node:test";
import assert from "node:assert/strict";
import { loadTs } from "./load-ts.mjs";

const { listingIdentifierRequirement } = await loadTs("../lib/listing-identifier.ts");

test("only the category GTIN determines the early code notice", () => {
  assert.equal(listingIdentifierRequirement([]), "not_listed");
  assert.equal(listingIdentifierRequirement([{ id: "EMPTY_GTIN_REASON", required: false, conditionalRequired: true }]), "not_listed");
  assert.equal(listingIdentifierRequirement([{ id: "GTIN", required: false, conditionalRequired: false }]), "optional");
  assert.equal(listingIdentifierRequirement([{ id: "GTIN", required: false, conditionalRequired: true }]), "conditional");
  assert.equal(listingIdentifierRequirement([{ id: "GTIN", required: true, conditionalRequired: true }]), "required");
});
