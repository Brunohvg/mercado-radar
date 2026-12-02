import test from "node:test";
import assert from "node:assert/strict";
import { loadTs } from "./load-ts.mjs";
const { baseFromItem } = await loadTs("../lib/listing-base.ts");

const item = {
  id: "MLB1", title: "Ilhós nº 54 dourado 1000 peças", categoryId: "MLB270244", listingTypeId: "gold_pro",
  logisticType: "drop_off", freeShipping: true, currentPrice: 42.9,
  shippingPackage: { heightCm: 5, widthCm: 10, lengthCm: 15, weightGrams: 600 },
  raw: { body: {
    pictures: [{ secure_url: "https://http2.mlstatic.com/a.jpg" }, { url: "http://http2.mlstatic.com/b.jpg" }],
    attributes: [{ id: "BRAND", value_name: "Baxmann" }, { id: "COLOR", value_name: "Dourado" }, { id: "GTIN", value_name: "789" }, { id: "SELLER_SKU", value_name: "X" }, { id: "MODEL", value_name: null }],
  } },
};

test("anúncio base reaproveita categoria, ficha, fotos e medidas, sem código de barras nem SKU", () => {
  const b = baseFromItem({ item, description: " Texto ", cost: 25.11, discountPercent: 0 });
  assert.equal(b.categoryId, "MLB270244");
  assert.equal(b.listingType, "PREMIUM");
  assert.deepEqual(b.attributes, { BRAND: "Baxmann", COLOR: "Dourado" });
  assert.deepEqual(b.pictures, ["https://http2.mlstatic.com/a.jpg", "https://http2.mlstatic.com/b.jpg"]);
  assert.deepEqual(b.package, item.shippingPackage);
  assert.equal(b.description, "Texto");
  assert.equal(b.cost, 25.11);
});

test("custo zero ou ausente fica em branco para o vendedor informar", () => {
  assert.equal(baseFromItem({ item, description: "", cost: 0, discountPercent: 0 }).cost, null);
  assert.equal(baseFromItem({ item: { ...item, raw: null }, description: "", cost: null, discountPercent: 0 }).pictures.length, 0);
});
