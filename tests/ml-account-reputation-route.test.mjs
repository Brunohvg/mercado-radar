import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { runInNewContext } from "node:vm";
import test from "node:test";
import ts from "typescript";
import { loadTs } from "./load-ts.mjs";

const health = await loadTs("../lib/account-health.ts");
async function fixture(path, imports, context = {}) {
  const source = await readFile(new URL(path, import.meta.url), "utf8");
  const code = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const exports = {};
  runInNewContext(code, {
    exports, require(name) { assert.ok(name in imports, name); return imports[name]; },
    URL, AbortSignal, Response, ...context,
  });
  return exports;
}

const base = "https://radar.example/api/ml/account-health";
test("production route shows only signed verified seller profile and remains independent of product calls", async () => {
  const actualProfiles = [];
  let resultMode = "own";
  let productReads = 0;
  const loader = await fixture("../lib/ml-account-reputation.ts", { "@/lib/account-health": health }, {
    async fetch(url, init) {
      actualProfiles.push({ url, init });
      if (resultMode === "restricted") return new Response("{}", { status: 403 });
      return Response.json({
        id: resultMode === "own" ? 1234 : 9999,
        seller_reputation: {
          level_id: "5_green",
          transactions: { period: "historic", ratings: { positive: 1, negative: 0, neutral: 0 } },
          metrics: { sales: { period: "365 days", completed: 54 }, claims: { period: "365 days", rate: 0, value: 0 } },
        },
        email: "must-not-be-returned@example.invalid",
      });
    },
  });
  const seller = { id: "1234", accessToken: "fixture-token" };
  const {GET} = await fixture("../app/api/ml/account-health/route.ts", {
    "next/server": { NextResponse: { json: (body, init) => Response.json(body, init) } },
    "@/lib/account-health": health,
    "@/lib/ml-account-reputation": loader,
    "@/lib/mercado-livre": {
      getMlSession: async () => ({ account: { mercadoLivreUserId: seller.id }, accessToken: seller.accessToken }),
      getItemPurchaseExperience: async () => { throw Error("provider restricted separate feature"); },
    },
    "@/lib/prisma": { prisma: { mercadoLivreProduct: { findMany: async ({ where }) => {
      productReads++;
      assert.equal(where.sellerUserId, seller.id);
      return [{ mlItemId: "MLB123", title: "Fixture" }];
    } } } },
  });
  const res = await GET(new Request(base + "?sellerId=9999"));
  const body = await res.json();
  assert.equal(res.status, 200);
  assert.match(res.headers.get("cache-control"), /private.*no-store/);
  assert.equal(actualProfiles[0].url.pathname, "/users/1234");
  assert.equal(actualProfiles[0].url.searchParams.get("attributes"), "id,seller_reputation");
  assert.equal(actualProfiles[0].init.headers.Authorization, "Bearer " + seller.accessToken);
  assert.equal(productReads, 0);
  assert.equal(body.health.levelLabel, "Verde");
  assert.equal(body.health.ratings.positivePercent, 100);
  assert.equal(body.health.metrics[0].ratePercent, 0);
  assert.equal(body.health.period, "365 days");
  assert.equal(JSON.stringify(body).includes("email"), false);
  assert.equal(JSON.stringify(body).includes(seller.accessToken), false);
  assert.equal((await (await GET(new Request(base + "?view=listings"))).json()).listings.checked, 0);
  assert.equal(actualProfiles.length, 1);
  resultMode = "other";
  assert.equal((await GET(new Request(base))).status, 503);
  resultMode = "restricted";
  assert.equal((await GET(new Request(base))).status, 503);
});
