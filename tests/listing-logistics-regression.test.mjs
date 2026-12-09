import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { loadTs } from "./load-ts.mjs";

test("a floral tape in MLB271741 exposes the name required by the item validator", async () => {
  const { isPublicationRequiredAttribute } = await loadTs("../lib/ml-publication-shipping.ts");
  assert.equal(isPublicationRequiredAttribute("MLB271741", { id: "FLOWER_NAME", tags: {} }), true);
  assert.equal(isPublicationRequiredAttribute("MLB105468", { id: "FLOWER_NAME", tags: {} }), false);
  assert.equal(isPublicationRequiredAttribute("MLB105468", { id: "BRAND", tags: { new_required: true } }), true);
});

test("automatic routing is only permitted for the same confirmed ME2 default and freight policy", async () => {
  const { parsePublicationShippingModes, isMe1Conflict } = await loadTs("../lib/ml-publication-shipping.ts");
  const body = (policy, pickup = "optional", type = "xd_drop_off", enabled = true) => ({
    channels: { marketplace: { available_modes: [
      { mode: "me2", logistic_types: [
        { type, default: enabled, attributes: { free_shipping: policy, local_pick_up: pickup } },
      ] },
    ] } },
  });
  assert.deepEqual(parsePublicationShippingModes(body("optional"), "xd_drop_off", false),
    { available: true, sameDefault: true, me2Types: ["xd_drop_off"] });
  assert.equal(parsePublicationShippingModes(body("mandatory"), "xd_drop_off", false).sameDefault, false);
  assert.equal(parsePublicationShippingModes(body("not_allowed"), "xd_drop_off", true).sameDefault, false);
  assert.equal(parsePublicationShippingModes(body("optional", "mandatory"), "xd_drop_off", false).sameDefault, false);
  assert.equal(parsePublicationShippingModes(body("optional", "optional", "fulfillment"), "xd_drop_off", false).sameDefault, false);
  assert.equal(parsePublicationShippingModes(body("optional", "optional", "xd_drop_off", false), "xd_drop_off", false).sameDefault, false);
  assert.equal(parsePublicationShippingModes(null, "xd_drop_off", false).available, false);
  const mixed = body("optional");
  mixed.channels.marketplace.available_modes[0].logistic_types.push({ type: "cross_docking", default: true });
  assert.equal(parsePublicationShippingModes(mixed, "xd_drop_off", false).sameDefault, false);
  const alternativeMode = body("optional");
  alternativeMode.channels.marketplace.available_modes.push({
    mode: "me1", logistic_types: [{ type: "default", default: true }],
  });
  assert.equal(parsePublicationShippingModes(alternativeMode, "xd_drop_off", false).sameDefault, false);
  assert.equal(isMe1Conflict({ code: "example", message: "User has not mode me1" }), true);
  assert.equal(isMe1Conflict({ code: "example", message: "Name of flower is required" }), false);
});

test("explicit and official-default payloads preserve buyer-paid shipping and paused status", async () => {
  const { buildPublicationBody } = await loadTs("../lib/ml-publication-model.ts");
  const base = {
    model: "USER_PRODUCTS", channel: "TRADITIONAL", title: "Kit 4 Fitas Florais",
    categoryId: "MLB271741", price: 31.9, stock: 2, listingType: "CLASSIC",
    pictures: [{ id: "foto123" }], attributes: [{ id: "FLOWER_NAME", value_name: "Fita Floral" }],
    freeShipping: false, catalogProductId: null, catalogExactMatchConfirmed: false,
  };
  const ordinary = buildPublicationBody(base);
  const fallback = buildPublicationBody({ ...base, shippingVariant: "verified_default" });
  assert.deepEqual(ordinary.channels, ["marketplace"]);
  assert.deepEqual(ordinary.shipping, { mode: "me2", free_shipping: false, local_pick_up: false, free_methods: [] });
  assert.deepEqual(fallback.shipping, { free_shipping: false, local_pick_up: false, free_methods: [] });
  assert.equal(fallback.status, "paused");
  assert.equal(fallback.family_name, base.title);
  const route = await readFile(new URL("../app/api/listing-drafts/publication/route.ts", import.meta.url), "utf8");
  assert.match(route, /if \(!validation\.response\.ok\)/);
  assert.match(route, /model, last\.shippingVariant/);
  assert.match(route, /parsePublicationShippingModes\(prepared\.shippingPreview, data\.data\.logisticType, prepared\.body\.shipping\.free_shipping\)/);
  assert.match(route, /observedShipping\.free_shipping === prepared\.body\.shipping\.free_shipping/);
});

test("only an explicit Mercado Livre policy can override the selected freight payer", async () => {
  const { marketplaceFreightPolicy, effectiveMarketplaceFreight } = await loadTs("../lib/ml-publication-shipping.ts");
  const quote = (policy) => ({ channels: { marketplace: { available_modes: [
    { mode: "me2", shipping_attributes: { free_shipping: policy }, logistic_types: [{ type: "xd_drop_off" }] },
  ] } } });
  for (const status of ["mandatory", "optional", "not_allowed"])
    assert.equal(marketplaceFreightPolicy(quote(status), "xd_drop_off"), status);
  assert.equal(marketplaceFreightPolicy(quote("mandatory"), "fulfillment"), "unknown");
  assert.equal(marketplaceFreightPolicy(null, "xd_drop_off"), "unknown");
  assert.equal(effectiveMarketplaceFreight("mandatory", false), true);
  assert.equal(effectiveMarketplaceFreight("not_allowed", true), false);
  assert.equal(effectiveMarketplaceFreight("unknown", false), false);
  assert.equal(effectiveMarketplaceFreight("optional", false), false);
});

test("signed listing pricing and re-validation share the official quote and never accept a zero fee by default", async () => {
  const source = (path) => readFile(new URL(path, import.meta.url), "utf8");
  const cost = await source("../lib/ml-listing-cost-quote.ts");
  const client = await source("../lib/mercado-livre.ts");
  const price = await source("../app/api/listing-drafts/price-check/route.ts");
  const publication = await source("../app/api/listing-drafts/publication/route.ts");
  assert.match(cost, /coverage\?\.all_country\?\.billable_weight/);
  assert.match(client, /shipping_mode: input.shippingMode/);
  for (const route of [price, publication]) {
    assert.match(route, /await quoteMarketplaceListing\(/);
    assert.match(route, /await readMarketplaceShippingModes\(/);
    assert.doesNotMatch(route, />= 79/);
    assert.match(route, /quotedSaleFeeAmount: fee.saleFeeAmount/);
  }
  assert.match(price, /marketplaceNet/);
});
