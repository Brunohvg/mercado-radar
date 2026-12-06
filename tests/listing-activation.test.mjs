import test from "node:test";
import assert from "node:assert/strict";
import { loadTs } from "./load-ts.mjs";
const { canOfferListingActivation, hasVerifiedListingDescription } = await loadTs("../lib/listing-activation.ts");

test("activation is only offered after both publication steps are confirmed", () => {
  assert.equal(canOfferListingActivation(null), false);
  assert.equal(canOfferListingActivation({ paused: true }), false);
  assert.equal(canOfferListingActivation({ paused: true, descriptionAdded: false }), false);
  assert.equal(canOfferListingActivation({ paused: false, descriptionAdded: true }), false);
  assert.equal(canOfferListingActivation({ paused: true, descriptionAdded: true }), true);
});

test("live description confirmation rejects missing, malformed and whitespace-only responses", () => {
  for (const response of [null, {}, { plain_text: "  " }, { plain_text: 1 }, { text: "<br>" }])
    assert.equal(hasVerifiedListingDescription(response), false);
  assert.equal(hasVerifiedListingDescription({ plain_text: "  Descrição revisada." }), true);
});
