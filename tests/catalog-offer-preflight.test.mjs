import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { compileFunction } from "node:vm";
import ts from "typescript";
import { loadTs } from "./load-ts.mjs";

const requireReal = createRequire(import.meta.url);
const source = await readFile(new URL("../app/api/ml/catalog-offer/validate/route.ts", import.meta.url), "utf8");
const js = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText;
const pure = {
  "@/lib/ml-catalog-offer": await loadTs("../lib/ml-catalog-offer.ts"),
  "@/lib/ml-catalog-review": await loadTs("../lib/ml-catalog-review.ts"),
  "@/lib/ml-publication-model": await loadTs("../lib/ml-publication-model.ts"),
  "@/lib/ml-native-publication": await loadTs("../lib/ml-native-publication.ts"),
  "@/lib/ml-physical-measures": await loadTs("../lib/ml-physical-measures.ts"),
  "@/lib/profitability": await loadTs("../lib/profitability.ts"),
};
const id = "MLB2000001";
const category = "MLB271741";
const domain = "MLB-ARTIFICIAL-FLOWERS";
const product = {
  id, name: "6 Rolos Verdes e Marrons", status: "active", domain_id: domain, children_ids: [],
  attributes: [
    { id: "BRAND", name: "Marca", value_name: "Marca Exemplo" },
    { id: "MODEL", name: "Modelo", value_name: "Arranjos Florais" },
    { id: "COLOR", name: "Cor", value_name: "Verde e Marrom" },
    { id: "UNITS_PER_PACK", name: "Unidades", value_name: "6" },
    { id: "LENGTH", name: "Comprimento", value_name: "27 m" },
  ],
  bundle: null,
};
const input = {
  catalogProductId: id, categoryId: category, sku: "FIXTURE-SIX", reviewedExactMatch: true,
  packageMeasurementsConfirmed: true,
  confirmedAttributes: Object.fromEntries(product.attributes.map(x => [x.id, x.value_name])),
  unitsPerOffer: 6, availableQuantity: 2, price: 45, costPerUnit: 3, operatingCost: 1,
  listingType: "CLASSIC", logisticType: "xd_drop_off", freeShipping: false,
  weightGrams: 158, heightCm: 4, lengthCm: 20, widthCm: 15,
};

function setup(options = {}) {
  const calls = [];
  let quoteCount = 0;
  const module = { exports: {} };
  const mocks = {
    ...pure,
    "next/server": { NextResponse: Response },
    "@/lib/workspace-auth": { requireUser: async () => {
      if (options.unauth) throw new Error("unauth");
      return { workspaceId: "test" };
    } },
    "@/lib/public-url": { getPublicOrigin: () => "https://radar.example.com/" },
    "@/lib/mercado-livre": {
      getMlSession: async () => ({ accessToken: "synthetic", account: { workspaceId: options.workspace ?? "test", mercadoLivreUserId: "123", scopes: "read write" } }),
      getCatalogProductDetails: async () => options.product ?? product,
    },
    "@/lib/ml-publication-capabilities": { loadSellerPublicationCapabilities: async () => ({ model: options.model ?? "USER_PRODUCTS", grantVerified: !options.noWrite }) },
    "@/lib/ml-seller-shipping": { loadSellerShippingProfile: async () => ({
      choices: [{ type: "xd_drop_off" }], source: options.sellerSource ?? "SHIPPING_PREFERENCES", verified: true, preferenceHttpStatus: 200,
    }) },
    "@/lib/ml-listing-cost-quote": { quoteMarketplaceListing: async () => {
      quoteCount++;
      return { fee: { commissionPercent: 12, fixedFee: 0, saleFeeAmount: 5.4 }, shipping: { shippingCost: 6.85 } };
    } },
    "@/lib/ml-listing-shipping-policy": { readMarketplaceShippingModes: async () => ({
      channels: { marketplace: { available_modes: [
        { mode: "me2", logistic_types: [{ type: "xd_drop_off", default: true, attributes: { free_shipping: options.payer ?? "optional", local_pick_up: "optional" } }] },
      ] } },
    }) },
    "@/lib/workspace-settings": { getWorkspaceSettings: async () => ({ taxPercent: 0, targetMarginPercent: 20, targetRoiPercent: 20 }) },
  };
  const mockFetch = async (url, init) => {
    const path = new URL(url).pathname;
    const method = init.method;
    calls.push({ path, method, body: init.body ? JSON.parse(init.body) : null });
    assert.equal(init.cache, "no-store");
    assert.equal(init.headers.Authorization, "Bearer synthetic");
    if (path === "/categories/" + category) return Response.json({
      id: category, domain_id: options.domain ?? domain, children_categories: [],
      settings: { status: "enabled", listing_allowed: true },
    });
    if (path === "/categories/" + category + "/shipping_preferences") return Response.json({
      category_id: category, restricted: options.categoryRestricted ?? false,
      logistics: [{ mode: "me2", types: ["xd_drop_off"] }],
    });
    if (path === "/items/validate") {
      return options.rejection
        ? Response.json({ cause: [{ cause_id: 4053, code: "shipping.me1", type: "warning", message: "User has not mode me1" }] }, { status: options.rejection })
        : new Response(null, { status: 204 });
    }
    throw new Error("Unexpected marketplace request: " + method + " " + path);
  };
  compileFunction(js, ["require", "exports", "module", "fetch", "process"])(
    name => Object.hasOwn(mocks, name) ? mocks[name] : requireReal(name),
    module.exports, module, mockFetch,
    { env: { RADAR_ENABLE_CATALOG_PREFLIGHT: options.on === false ? "false" : "true" } },
  );
  return {
    calls, quotes: () => quoteCount,
    request: async (overrides = {}, origin) => {
      const result = await module.exports.POST(new Request("https://radar.example.com/api/ml/catalog-offer/validate", {
        method: "POST", body: JSON.stringify({ ...input, ...overrides }), headers: origin ? { Origin: origin } : {},
      }));
      return [result.status, await result.json()];
    },
  };
}

test("catalog-only preflight submits exact native offer once and never writes an item", async t => {
  for (const model of ["LEGACY", "USER_PRODUCTS"]) await t.test(model, async () => {
    const f = setup({ model });
    const [status, result] = await f.request();
    assert.equal(status, 200);
    assert.deepEqual([result.valid, result.catalogPublicationEnabled, result.preflight, result.upstreamValidationStatus],
      [true, false, "CATALOG_VALIDATED_READ_ONLY", 204]);
    assert.equal(f.quotes(), 1);
    assert.deepEqual(f.calls.filter(c => c.method === "POST").map(c => c.path), ["/items/validate"]);
    const body = f.calls.find(c => c.path === "/items/validate").body;
    assert.equal(body.title, model === "LEGACY" ? product.name : undefined);
    assert.equal(body.family_name, model === "USER_PRODUCTS" ? product.name : undefined);
    assert.deepEqual([body.site_id, body.catalog_product_id, body.catalog_listing, body.status, body.price, body.available_quantity],
      ["MLB", id, true, "paused", 45, 2]);
    assert.equal(body.shipping.mode, "me2");
    assert.equal(body.shipping.free_shipping, false);
    assert.equal(body.variations, undefined);
    assert.equal(body.description, undefined);
    assert.deepEqual(body.pictures, []);
  });
});

test("same title is not an exact match and no expected mismatch reaches official validator", async t => {
  for (const [name, options, overrides, code] of [
    ["4 physical rolls vs ficha 6", {}, { unitsPerOffer: 4 }, "PACK_QUANTITY"],
    ["same title wrong brand", {}, { confirmedAttributes: { ...input.confirmedAttributes, BRAND: "Outra marca" } }, "ATTRIBUTES"],
    ["same title wrong length", {}, { confirmedAttributes: { ...input.confirmedAttributes, LENGTH: "29 m" } }, "ATTRIBUTES"],
    ["parent", { product: { ...product, children_ids: ["MLB2000002"] } }, {}, "FICHA"],
    ["wrong domain", { domain: "MLB-OTHER" }, {}, "FICHA"],
    ["wrong product ID", { product: { ...product, id: "MLB2000002" } }, {}, "FICHA"],
    ["bundle", { product: { ...product, bundle: { components: [] } } }, {}, "BUNDLE"],
    ["only incomplete ficha", { product: { ...product, attributes: [product.attributes[0]] } }, {}, "IDENTITY_UNCONFIRMED"],
  ]) await t.test(name, async () => {
    const f = setup(options);
    const [status, result] = await f.request(overrides);
    assert.equal(status, 422);
    assert.equal(result.code, code);
    assert.equal(f.calls.some(c => c.method === "POST"), false);
  });
});

test("preflight cannot invent permission, freight or profit, and 4053 warning is never approval", async t => {
  for (const [options, overrides, status] of [
    [{ on: false }, {}, 403],
    [{ unauth: true }, {}, 401],
    [{ workspace: "another" }, {}, 403],
    [{ noWrite: true }, {}, 403],
    [{ sellerSource: "OWN_LISTINGS" }, {}, 422],
    [{ categoryRestricted: true }, {}, 422],
    [{ payer: "mandatory" }, {}, 422],
    [{}, { price: 15 }, 422],
  ]) await t.test(JSON.stringify(options) + JSON.stringify(overrides), async () => {
    const f = setup(options);
    assert.equal((await f.request(overrides))[0], status);
    assert.equal(f.calls.some(c => c.method === "POST"), false);
  });

  const crossOrigin = setup();
  assert.equal((await crossOrigin.request({}, "https://other.example.com"))[0], 403);
  assert.equal(crossOrigin.calls.length, 0);
  const f = setup({ rejection: 400 });
  const [status, payload] = await f.request();
  assert.equal(status, 422);
  assert.equal(payload.valid, false);
  assert.equal(payload.causes[0].causeId, 4053);
  assert.equal(payload.upstreamValidationStatus, 400);
  assert.deepEqual(f.calls.filter(c => c.method === "POST").map(c => c.path), ["/items/validate"]);
});
