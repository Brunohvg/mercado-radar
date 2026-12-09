import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { loadTs } from "./load-ts.mjs";

test("the confirmed floral kit parcel maps to all four ME2 attributes", async () => {
  const { sellerPackageAttributes, normalizeSellerPackage } = await loadTs("../lib/ml-physical-measures.ts");
  const parcel = { heightCm: 2.4, widthCm: 15, lengthCm: 20, weightGrams: 110 };
  assert.deepEqual(normalizeSellerPackage(parcel), { ...parcel, heightCm: 3 });
  assert.deepEqual(sellerPackageAttributes(parcel), {
    SELLER_PACKAGE_HEIGHT: "3 cm",
    SELLER_PACKAGE_WIDTH: "15 cm",
    SELLER_PACKAGE_LENGTH: "20 cm",
    SELLER_PACKAGE_WEIGHT: "110 g",
  });
  for (const bad of [0, Infinity, NaN, 300.1]) {
    assert.throws(() => normalizeSellerPackage({ ...parcel, heightCm: bad }), /Revise/);
  }
  assert.throws(() => normalizeSellerPackage({ ...parcel, weightGrams: 100001 }), /Revise/);
});

test("official validation and publication both pass through the same parcel builder", async () => {
  const route = await readFile(new URL("../app/api/listing-drafts/publication/route.ts", import.meta.url), "utf8");
  assert.match(route, /normalizeSellerPackage\(data\)/);
  assert.ok(route.includes("{ ...data.attributes, ...sellerPackageAttributes(parcel) }"));
  assert.ok(route.includes('"/items/validate"') || route.includes("api.mercadolibre.com/items/validate"));
  assert.match(route, /const built = await prepare\(/);
  assert.match(route, /const prepared = await prepare\(/);
});

test("wizard accepts both practical decimal separators without inflating amounts", async () => {
  const { parseListingNumber } = await loadTs("../lib/listing-number.ts");
  for (const [input, expected] of [["34,90", 34.9], ["34.90", 34.9], ["13.68", 13.68], ["13,68", 13.68], ["1.234,56", 1234.56], ["110", 110], ["2,4", 2.4]]) {
    assert.equal(parseListingNumber(input), expected);
  }
  for (const invalid of ["", "4.5.6", "04e2", "R$ 34,90", "1.00.00", "28,76,10"]) {
    assert.equal(Number.isNaN(parseListingNumber(invalid)), true);
  }
});
