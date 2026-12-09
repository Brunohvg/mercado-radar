import assert from "node:assert/strict";
import { test } from "node:test";
import { adsOriginTotal, readAdsOrigin } from "../lib/ads-origin.ts";

test("mantém zero oficial e separa vendas diretas, indiretas e sem Product Ads", () => {
  const result = readAdsOrigin({ metrics: { organic_items_quantity: 7, direct_items_quantity: 4, indirect_items_quantity: 0 } });
  assert.deepEqual(result, { withoutAds: 7, direct: 4, indirect: 0 });
  assert.equal(adsOriginTotal(result), 11);
});

test("não infere origens a partir de vendas totais, IDs de pedido ou contagens ausentes", () => {
  for (const input of [null, { advertising_items_quantity: 2, units_quantity: 4, order_id: "42", campaign_id: 23 },
    { organic_items_quantity: null, direct_items_quantity: "0", indirect_items_quantity: -1 }]) {
    assert.deepEqual(readAdsOrigin(input), { withoutAds: null, direct: null, indirect: null });
  }
  const partial = readAdsOrigin({ direct_items_quantity: 2, indirect_items_quantity: 0 });
  assert.deepEqual(partial, { withoutAds: null, direct: 2, indirect: 0 });
  assert.equal(adsOriginTotal(partial), null);
});
