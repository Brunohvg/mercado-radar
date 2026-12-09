import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { compileFunction } from "node:vm";
import ts from "typescript";
import { loadTs } from "./load-ts.mjs";

const review = await loadTs("../lib/ml-catalog-review.ts");
const id = "MLB1234567";
const child = "MLB1234568";
const product = {
  id, name: "Produto de exemplo 2 rolos", status: "active", children_ids: [],
  pictures: [{ url: "http://http2.mlstatic.com/a.jpg" }, { url: "https://mlstatic.com.fake.example/b" }],
  attributes: [{ id: "UNITS_PER_PACK", name: "Quantidade", value_name: "2" }],
  buy_box_winner: { category_id: "MLB98765", currency_id: "BRL", price: 40 },
};
const routeSrc = await readFile(new URL("../app/api/ml/catalog-review/route.ts", import.meta.url), "utf8");
const routeJs = ts.transpileModule(routeSrc, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;

function fixture(options = {}) {
  const writes = [];
  const reads = [];
  const module = { exports: {} };
  const deps = {
    "next/server": { NextResponse: Response },
    "@/lib/ml-catalog-review": review,
    "@/lib/workspace-auth": { requireUser: async () => {
      if (options.unauth) throw new Error();
      return { workspaceId: "tenant" };
    } },
    "@/lib/mercado-livre": {
      getMlSession: async () => ({ accessToken: "test-only", account: { workspaceId: options.workspace ?? "tenant", scopes: "read write" } }),
      getCatalogProductDetails: async input => {
        reads.push(input);
        return options.product ?? product;
      },
      searchCatalogProducts: async input => {
        reads.push(input);
        return [{ id, name: "Nome igual", status: "active" }, { id: child, name: "Nome igual", status: "active" }];
      },
    },
  };
  compileFunction(routeJs, ["require", "exports", "module", "fetch"])(name => {
    assert.ok(name in deps, name);
    return deps[name];
  }, module.exports, module, (...args) => { writes.push(args); throw new Error("Unexpected mutation/fetch"); });
  const get = async query => {
    const response = await module.exports.GET(new Request("https://example.com/api/ml/catalog-review?" + query));
    return { status: response.status, body: await response.json(), cache: response.headers.get("cache-control") };
  };
  return { get, reads, writes, module };
}

test("catalog search preserves IDs even when title matches, passing barcode vs name explicitly", async () => {
  const f = fixture();
  const byName = await f.get("q=nome%20igual");
  assert.equal(byName.status, 200);
  assert.equal(byName.cache, "no-store");
  assert.deepEqual(byName.body.cards.map(row => row.id), [id, child]);
  assert.equal(f.reads[0].query, "nome igual");
  const byBarcode = await f.get("q=7891234567890");
  assert.equal(byBarcode.body.searchMode, "BARCODE");
  assert.equal(f.reads[1].productIdentifier, "7891234567890");
  assert.equal(f.module.exports.POST, undefined);
  assert.equal(f.writes.length, 0);
});

test("same-workspace signed explicit ficha supports review but cannot certify eligibility or publish", async () => {
  const f = fixture();
  const result = await f.get("id=" + id);
  assert.equal(result.status, 200);
  assert.deepEqual(f.reads, [{ accessToken: "test-only", productId: id }]);
  assert.equal(result.body.ficha.productReviewReady, true);
  assert.equal(result.body.ficha.directCategory, null);
  assert.equal(result.body.ficha.observedPrice, 40);
  assert.deepEqual(result.body.ficha.pictures, ["https://http2.mlstatic.com/a.jpg"]);
  assert.deepEqual(result.body.preflight, {
    match: "REVIEW_REQUIRED", writeScopeRecorded: true, accountEligibility: "NOT_VALIDATED", publicationEnabled: false,
  });
  assert.equal((await fixture({ workspace: "outside" }).get("id=" + id)).status, 403);
  assert.equal((await fixture({ unauth: true }).get("id=" + id)).status, 401);
  assert.equal((await fixture({ product: { ...product, id: child } }).get("id=" + id)).status, 502);
});

test("never approve parents, missing children state, or inactive fichas as specific", () => {
  for (const candidate of [
    { ...product, children_ids: [child] }, { ...product, children_ids: undefined },
    { ...product, children_ids: ["outside"] }, { ...product, status: "inactive" },
    { ...product, attributes: [] },
  ]) assert.equal(review.catalogFicha(candidate, id).productReviewReady, false);
  assert.equal(review.catalogFicha({ ...product, children_ids: [child] }, id).catalogStructure, "PARENT");
  assert.equal(review.catalogFicha({ ...product, children_ids: undefined }, id).catalogStructure, "UNKNOWN");
});
