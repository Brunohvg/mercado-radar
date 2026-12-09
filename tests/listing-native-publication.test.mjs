import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { compileFunction } from "node:vm";
import ts from "typescript";
import { loadTs } from "./load-ts.mjs";

const requireReal = createRequire(import.meta.url);
const route = await readFile(new URL("../app/api/listing-drafts/publication/route.ts", import.meta.url), "utf8");
const routeJs = ts.transpileModule(route, { compilerOptions: {
  module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true,
} }).outputText;
const helpers = {
  "@/lib/ml-native-publication": await loadTs("../lib/ml-native-publication.ts"),
  "@/lib/ml-publication-shipping": await loadTs("../lib/ml-publication-shipping.ts"),
  "@/lib/ml-publication-model": await loadTs("../lib/ml-publication-model.ts"),
  "@/lib/ml-physical-measures": await loadTs("../lib/ml-physical-measures.ts"),
  "@/lib/profitability": await loadTs("../lib/profitability.ts"),
};
const id = "cm00000000000000000000000";
const itemId = "MLB1111111111";
const description = "Kit de 4 fitas para artesanato: duas verdes e duas marrons, com 12 mm de largura.";
const warning = {
  error: "validation_error", status: 400,
  cause: [{ cause_id: 4053, type: "warning", code: "shipping.me1", message: "User has not mode me1" }],
};
const standardPreview = {
  channels: { marketplace: { available_modes: [
    { mode: "me2", logistic_types: [{ type: "xd_drop_off", default: true, attributes: { free_shipping: "optional", local_pick_up: "optional" } }] },
    { mode: "custom", logistic_types: [] },
  ] } },
};
const completedDomain = { domain_id: "MLB-ARTIFICIAL_FLOWERS", attributes: [{ id: "SELLER_PACKAGE_WEIGHT" }] };
const canonical = {
  id: itemId, seller_id: 123, category_id: "MLB271741", family_name: "Kit de 4 Fitas Florais",
  price: 31.9, currency_id: "BRL", available_quantity: 2, listing_type_id: "gold_special",
  status: "paused",
  attributes: [{ id: "SELLER_SKU", value_name: "VID-FLR-2V2M" }],
  shipping: { mode: "me2", logistic_type: "xd_drop_off", free_shipping: false },
  permalink: "https://produto.mercadolivre.com.br/MLB-1111111111-teste-_JM",
};

function fixture(options = {}) {
  let row = {
    id, status: options.draftStatus ?? "REVIEW", workspaceId: "store1", mlItemId: options.draftItem ?? null,
    validation: options.draftValidation ?? {}, updatedAt: new Date(),
    content: {
      name: "Fita Floral 2 + 2", title: canonical.family_name, description,
      packageMeasurementsConfirmed: true, categoryId: canonical.category_id, publicationChannel: "TRADITIONAL",
      attributes: { FLOWER_NAME: "Fita Floral", SALE_FORMAT: "Pack" }, brand: "Genérica",
      imageUrls: ["https://example.com/fita.jpg"], sku: canonical.attributes[0].value_name,
      stock: 2, costPerUnit: 3.42, kitQuantity: 4, discountPercent: 0, operatingCost: 0,
      suggestedPrice: 31.9, profit: 7.54, listingType: "CLASSIC", logisticType: "xd_drop_off",
      freeShipping: false, weightGrams: 110, heightCm: 3, widthCm: 15, lengthCm: 20,
      ...options.content,
    },
  };
  const calls = [];
  let actualPause = options.actualPause ?? true;
  let upstreamWarning = options.warning === undefined ? warning : options.warning;
  let preview = options.preview === undefined ? standardPreview : options.preview;
  const findDraft = async ({ where }) => where.id === row.id && where.workspaceId === row.workspaceId ? row : null;
  const updateDraft = async ({ where, data }) => {
    if (where.id !== row.id || where.workspaceId !== row.workspaceId ||
        (where.mlItemId && where.mlItemId !== row.mlItemId) ||
        (where.updatedAt && where.updatedAt !== row.updatedAt) ||
        (typeof where.status === "string" && where.status !== row.status) ||
        (where.status?.in && !where.status.in.includes(row.status))) return { count: 0 };
    row = { ...row, ...data, updatedAt: new Date() };
    return { count: 1 };
  };
  const prisma = {
    listingDraft: { findFirst: findDraft, updateMany: updateDraft },
    mercadoLivreProduct: { findFirst: async () => null },
    $transaction: async callback => callback({ listingDraft: {
      findFirst: async () => options.simultaneous ? { id: "new" } : null, updateMany: updateDraft,
    } }),
  };
  const fakeFetch = async (url, init = {}) => {
    url = new URL(url);
    const path = url.pathname;
    const method = init.method ?? "GET";
    const input = init.body ? JSON.parse(init.body) : null;
    calls.push({ path, method, input, query: url.search });
    assert.equal(init.cache, "no-store");
    assert.equal(init.headers.Authorization, "Bearer synthetic");
    const json = (value, status = 200) => Response.json(value, { status });
    if (path === "/categories/MLB271741") return json({
      domain_id: "MLB-ARTIFICIAL_FLOWERS", settings: { listing_allowed: true, status: "enabled" },
    });
    if (path === "/categories/MLB271741/attributes")
      return json([{ id: "FLOWER_NAME", name: "Nome da flor" }, { id: "GTIN", tags: { conditional_required: true } }]);
    if (path === "/categories/MLB271741/attributes/conditional")
      return json({ required_attributes: options.conditional ?? [] });
    if (path === "/catalog_domains/MLB-ARTIFICIAL_FLOWERS/shipping_attributes")
      return options.domainStatus ? json({}, options.domainStatus) : json(completedDomain);
    if (path === "/categories/MLB271741/shipping_preferences")
      return json({ category_id: "MLB271741", restricted: false, logistics: options.categoryLogistics ?? [{ mode: "me2", types: ["xd_drop_off"] }],
        ...options.categoryData });
    if (path === "/items/validate" && method === "POST") {
      assert.equal(input.shipping.mode, "me2");
      assert.equal(input.status, "paused");
      return upstreamWarning == null ? new Response(null, { status: 204 }) : json(upstreamWarning, options.validatorStatus ?? 400);
    }
    if (path === "/users/123/items/search" && method === "GET") return json({
      seller_id: "123", results: options.duplicate ? [itemId] : [],
    });
    if (path === "/items" && method === "POST") {
      if (options.uncertain) throw new Error("lost response");
      return json({ id: itemId, status: "paused" }, 201);
    }
    if (path === "/items/" + itemId && method === "PUT") {
      if (!options.unpausable) actualPause = true;
      return json({ accepted: true });
    }
    if (path === "/items/" + itemId && method === "GET")
      return json({ ...canonical, status: actualPause ? "paused" : "active", ...options.canonical });
    if (path === "/items/" + itemId + "/description" && method === "POST") return json({ accepted: true }, 201);
    if (path === "/items/" + itemId + "/description") return json({ plain_text: options.modifiedDescription ?? description });
    throw new Error("Unknown fixture request: " + method + " " + path);
  };
  const deps = {
    ...helpers,
    "next/server": { NextResponse: Response },
    "@/lib/prisma": { prisma },
    "@/lib/workspace-auth": { requireUser: async () => ({ workspaceId: "store1" }) },
    "@/lib/mercado-livre": { getMlSession: async () => ({
      accessToken: "synthetic", account: { workspaceId: options.accountWorkspace ?? "store1", mercadoLivreUserId: "123", scopes: options.scopes ?? "read write" },
    }) },
    "@/lib/ml-listing-cost-quote": { quoteMarketplaceListing: async () => ({
      fee: { commissionPercent: 12, fixedFee: 0, saleFeeAmount: 3.83 }, shipping: { shippingCost: 6.85 },
    }) },
    "@/lib/ml-listing-shipping-policy": { readMarketplaceShippingModes: async () => preview },
    "@/lib/workspace-settings": { getWorkspaceSettings: async () => ({ taxPercent: 0, targetMarginPercent: 20, targetRoiPercent: 20 }) },
    "@/lib/public-url": { getPublicOrigin: () => "https://radar.example.com" },
    "@/lib/ml-seller-shipping": { loadSellerShippingProfile: async () => ({
      choices: [{ type: "xd_drop_off" }], source: options.sellerSource ?? "SHIPPING_PREFERENCES", verified: true, preferenceHttpStatus: 200,
    }) },
    "@/lib/ml-publication-capabilities": { loadSellerPublicationCapabilities: async () => ({ model: "USER_PRODUCTS", grantVerified: true }) },
    "@/lib/ml-native-publication": {
      ...helpers["@/lib/ml-native-publication"],
      readNativeListing: input => helpers["@/lib/ml-native-publication"].readNativeListing(input, fakeFetch),
    },
  };
  const module = { exports: {} };
  const run = compileFunction(routeJs, ["require", "exports", "module", "fetch", "process", "console"]);
  run(name => Object.hasOwn(deps, name) ? deps[name] : requireReal(name), module.exports, module, fakeFetch,
    { env: { RADAR_ENABLE_PUBLISHING: "true" } }, { error() {} });
  const request = async (action, data = {}, origin) => {
    const r = await module.exports.POST(new Request("https://radar.example.com/api/listing-drafts/publication", {
      method: "POST", body: JSON.stringify({ action, id, ...data }),
      ...(origin ? { headers: { Origin: origin } } : {}),
    }));
    return { status: r.status, data: await r.json() };
  };
  return {
    request, calls, row: () => row,
    setWarning: next => { upstreamWarning = next; },
    setPreview: next => { preview = next; },
    creates: () => calls.filter(c => c.path === "/items" && c.method === "POST"),
  };
}

test("signed warning-only 4053 obtains non-validated consent state and then creates exactly one verified paused offer", async () => {
  const f = fixture();
  const reviewed = await f.request("validate");
  assert.equal(reviewed.status, 200);
  assert.equal(reviewed.data.valid, false);
  assert.equal(reviewed.data.preflight, "ME2_WARNING_ONLY");
  assert.equal(reviewed.data.upstreamValidationStatus, 400);
  assert.equal(f.row().status, "ME2_PREVIEW_READY");
  assert.equal(f.row().validatedAt, null);
  assert.equal(f.creates().length, 0);
  assert.equal((await f.request("publish", { confirmed: true })).status, 400);
  const created = await f.request("publish", { confirmed: true, acceptMe2PreviewWarning: true });
  assert.equal(created.status, 200);
  assert.deepEqual([created.data.mlItemId, created.data.paused, created.data.detailsVerified, created.data.shippingVerified,
    created.data.descriptionAdded, created.data.warningFallback], [itemId, true, true, true, true, true]);
  assert.equal(f.creates()[0].input.shipping.mode, "me2");
  assert.equal(f.creates()[0].input.status, "paused");
  assert.deepEqual(f.creates()[0].input.attributes.filter(x => ["SELLER_SKU", "UNITS_PER_PACK"].includes(x.id)),
    [{ id: "SELLER_SKU", value_name: "VID-FLR-2V2M" }, { id: "UNITS_PER_PACK", value_name: "4" }]);
  assert.equal((await f.request("publish", { confirmed: true, acceptMe2PreviewWarning: true })).status, 409);
  assert.equal(f.creates().length, 1);
});

test("wrong severity, cause, payload shape, status or multiple warnings stay blocked", async t => {
  const alternatives = [
    { warning: { ...warning, cause: [{ ...warning.cause[0], type: "error" }] } },
    { warning: { ...warning, cause: [{ ...warning.cause[0], type: undefined }] } },
    { warning: { ...warning, cause: [{ ...warning.cause[0], cause_id: 9999 }] } },
    { warning: { ...warning, cause: [...warning.cause, { cause_id: 412, type: "warning" }] } },
    { warning: { ...warning, error: "authorization_error" } },
    { validatorStatus: 422 }, { validatorStatus: 200 }, { validatorStatus: 502 },
  ];
  for (const [i, options] of alternatives.entries()) await t.test(String(i), async () => {
    const f = fixture(options);
    assert.equal((await f.request("validate")).status, 422);
    assert.equal((await f.request("publish", { confirmed: true, acceptMe2PreviewWarning: true })).status, 409);
    assert.equal(f.creates().length, 0);
  });
});

test("warning cannot substitute for current seller, category, domain or exact freight confirmation", async t => {
  const alternatives = [
    { sellerSource: "OWN_LISTINGS" },
    { categoryLogistics: [{ mode: "me2", types: ["drop_off"] }] },
    { categoryData: { restricted: true } },
    { categoryData: { restricted: undefined } },
    { categoryData: { me2_restrictions: ["bulky_drop_off"] } },
    { domainStatus: 404 },
    { preview: null },
    { preview: { channels: { marketplace: { available_modes: [
      { mode: "me2", logistic_types: [{ type: "xd_drop_off", default: true, attributes: { free_shipping: "mandatory", local_pick_up: "optional" } }] },
    ] } } } },
    { content: { sku: "" } },
  ];
  for (const [i, options] of alternatives.entries()) await t.test(String(i), async () => {
    const f = fixture(options);
    const r = await f.request("validate");
    assert.ok(r.status >= 400);
    assert.equal(f.row().status, "REVIEW");
    assert.equal(f.creates().length, 0);
  });
});

test("conditional attributes cite exact field without calling the validator or creating", async () => {
  const f = fixture({ conditional: [{ id: "GTIN", name: "Código universal" }] });
  const r = await f.request("validate");
  assert.equal(r.status, 422);
  assert.equal(r.data.causes[0].field, "attributes.GTIN");
  assert.equal(f.calls.some(c => c.path === "/items/validate"), false);
  assert.equal(f.creates().length, 0);
});

test("new explicit validation error or a competing SKU after consent prevents creation", async t => {
  await t.test("warning becomes hard rejection", async () => {
    const f = fixture();
    assert.equal((await f.request("validate")).status, 200);
    f.setWarning({ ...warning, cause: [{ ...warning.cause[0], type: "error" }] });
    assert.equal((await f.request("publish", { confirmed: true, acceptMe2PreviewWarning: true })).status, 422);
    assert.equal(f.creates().length, 0);
  });
  await t.test("SKU already published natively and not in local cache", async () => {
    const f = fixture({ duplicate: true });
    assert.equal((await f.request("validate")).status, 200);
    assert.equal((await f.request("publish", { confirmed: true, acceptMe2PreviewWarning: true })).status, 409);
    assert.equal(f.creates().length, 0);
  });
});

test("never call a wrong offer, unconfirmed pause, or different description verified", async t => {
  const checks = [
    [{ canonical: { available_quantity: 1 } }, "detailsVerified"],
    [{ canonical: { shipping: { ...canonical.shipping, free_shipping: true } } }, "shippingVerified"],
    [{ actualPause: false, unpausable: true }, "paused"],
    [{ modifiedDescription: "texto diferente" }, "descriptionAdded"],
  ];
  for (const [options, field] of checks) await t.test(field, async () => {
    const f = fixture({ ...options, warning: null });
    const reviewed = await f.request("validate");
    assert.deepEqual([reviewed.data.valid, reviewed.data.preflight], [true, "VALIDATED"]);
    const r = await f.request("publish", { confirmed: true });
    assert.equal(r.status, 200);
    assert.equal(r.data[field], false);
    assert.equal(f.row().mlItemId, itemId);
  });
});

test("a lost creation response locks the draft pending reconciliation, never reposting", async () => {
  const f = fixture({ warning: null, uncertain: true });
  assert.equal((await f.request("validate")).status, 200);
  const r = await f.request("publish", { confirmed: true });
  assert.equal(r.status, 502);
  assert.equal(r.data.publicationUncertain, true);
  assert.equal(f.row().status, "PUBLISHING");
  assert.equal((await f.request("publish", { confirmed: true })).status, 409);
  assert.equal(f.creates().length, 1);
});

test("normalizes capitalization only and verifies SKU in either field unless they conflict", async () => {
  const { checkNativeListing } = helpers["@/lib/ml-native-publication"];
  const expected = {
    sellerId: "123", itemId, categoryId: canonical.category_id, model: "USER_PRODUCTS",
    title: "Kit 4 Fitas Florais Verde e Marrom 12 mm para Arranjos", price: 31.9, quantity: 2,
    listingType: "CLASSIC", logisticType: "xd_drop_off", freeShipping: false, sku: "VID-FLR-2V2M",
  };
  const title = "Kit 4 Fitas Florais Verde E Marrom 12 Mm Para Arranjos";
  const linked = { ...canonical, family_name: null, title, user_product_id: "MLBU1234" };
  assert.equal(checkNativeListing({ ...linked, seller_custom_field: "vid-flr-2v2m", attributes: [] }, expected).detailsVerified, true);
  assert.equal(checkNativeListing(linked, expected).detailsVerified, true);
  assert.equal(checkNativeListing({ ...linked, family_name: title }, expected).detailsVerified, true);
  assert.equal(checkNativeListing({ ...linked, user_product_id: "otro" }, expected).detailsVerified, false);
  assert.equal(checkNativeListing({ ...linked, title: "Kit 4 Fitas Florais Verde E Marrom, 12 Mm Para Arranjos" }, expected).detailsVerified, false);
  assert.equal(checkNativeListing({ ...linked, title: "Kit 4 Fitas Florais Verde E Marrom 18 Mm Para Arranjos" }, expected).detailsVerified, false);
  assert.deepEqual(checkNativeListing({ ...linked, seller_custom_field: "OUTRO" }, expected).differences, ["sku"]);
  const duplicateValues = [...canonical.attributes, { id: "SELLER_SKU", values: [{ name: "OUTRO" }] }];
  assert.deepEqual(checkNativeListing({ ...linked, attributes: duplicateValues }, expected).differences, ["sku"]);
  assert.deepEqual(checkNativeListing({ ...linked, seller_id: "456", seller_custom_field: "OUTRO" }, expected).differences, []);
});

test("publish adds and verifies the description when the reported USER_PRODUCTS title was only capitalized", async () => {
  const title = "Kit 4 Fitas Florais Verde e Marrom 12 mm para Arranjos";
  const f = fixture({ warning: null, content: { title }, canonical: {
    family_name: null, title: "Kit 4 Fitas Florais Verde E Marrom 12 Mm Para Arranjos", user_product_id: "MLBU1234",
  } });
  assert.equal((await f.request("validate")).status, 200);
  const created = await f.request("publish", { confirmed: true });
  assert.equal(created.status, 200);
  assert.deepEqual([created.data.status, created.data.active, created.data.detailsVerified, created.data.descriptionAdded],
    ["paused", false, true, true]);
  assert.equal(f.calls.filter(c => c.path.endsWith("/description") && c.method === "POST").length, 1);
});

const reconciliation = {
  draftStatus: "PUBLISHED", draftItem: itemId,
  draftValidation: { preflight: "ME2_WARNING_ONLY", model: "USER_PRODUCTS", publicationResult: { detailsVerified: false } },
  actualPause: false, scopes: "read",
};

test("reconcile an already active draft locally via only two authoritative GETs, preserving the preview history", async () => {
  const f = fixture(reconciliation);
  const ret = await f.request("reconcile");
  assert.equal(ret.status, 200);
  assert.deepEqual([ret.data.active, ret.data.paused, ret.data.status, ret.data.detailsVerified, ret.data.shippingVerified,
    ret.data.descriptionAdded, ret.data.warningFallback], [true, false, "active", true, true, true, true]);
  assert.equal(f.row().validation.publicationResult.status, "active");
  assert.equal(f.row().validation.preflight, "ME2_WARNING_ONLY");
  assert.equal(f.row().validation.productExpectation.itemId, itemId);
  assert.deepEqual(f.calls.map(c => [c.method, c.path]), [["GET", "/items/" + itemId], ["GET", "/items/" + itemId + "/description"]]);
});

test("reconciliation never claims another seller, changes an active description, or creates a missing draft", async t => {
  const f = fixture({ ...reconciliation, modifiedDescription: "O vendedor escolheu outra descrição" });
  const ret = await f.request("reconcile");
  assert.equal(ret.status, 200);
  assert.equal(ret.data.active, true);
  assert.equal(ret.data.descriptionAdded, false);
  assert.deepEqual(ret.data.differences, ["description"]);
  assert.ok(f.calls.every(c => c.method === "GET"));

  for (const [options, status] of [
    [{ ...reconciliation, draftItem: null }, 409],
    [{ ...reconciliation, draftStatus: "PUBLISHING" }, 409],
    [{ ...reconciliation, accountWorkspace: "other-space" }, 403],
    [{ ...reconciliation, canonical: { seller_id: 456 } }, 404],
  ]) await t.test(String(status), async () => {
    const n = fixture(options);
    const result = await n.request("reconcile");
    assert.equal(result.status, status);
    assert.ok(n.calls.every(c => c.method === "GET"));
    assert.equal(n.row().validation.publicationResult?.detailsVerified, false);
  });
  const otherOrigin = fixture(reconciliation);
  assert.equal((await otherOrigin.request("reconcile", {}, "https://different.example.com")).status, 403);
  assert.equal(otherOrigin.calls.length, 0);
});
