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
  assert.match(route, /previewPublicationShipping\(data\.data, session\.accessToken, sellerId, prepared\)/);
  assert.match(route, /product\.shipping\?\.free_shipping === prepared\.body\.shipping\.free_shipping/);
});
