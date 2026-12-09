/** Seller home regression, using synthetic fixtures without seller access. */
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { readFileSync, existsSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { resolve, extname } from "node:path";
import ts from "typescript";
import { chromium } from "playwright";

const root = resolve(new URL("../", import.meta.url).pathname);
const modules = new Map();
function bundleFile(file) {
  if (modules.has(file)) return file;
  modules.set(file, "");
  let source = readFileSync(file, "utf8");
  if (/\.tsx?$/.test(file))
    source = ts.transpileModule(source, {
      compilerOptions: {
        target: ts.ScriptTarget.ES2020,
        module: ts.ModuleKind.CommonJS,
        jsx: ts.JsxEmit.ReactJSX,
        esModuleInterop: true,
      },
    }).outputText;
  const req = createRequire(file);
  source = source.replace(/require\(["']([^"']+)["']\)/g, (_all, name) => {
    if (name === "next/link") return 'require("next-link-test")';
    let next = name.startsWith("@/")
      ? resolve(root, name.slice(2))
      : req.resolve(name);
    if (!existsSync(next)) next += existsSync(next + ".tsx") ? ".tsx" : ".ts";
    return `require(${JSON.stringify(bundleFile(next))})`;
  });
  modules.set(file, source);
  return file;
}
const require = createRequire(import.meta.url);
const react = bundleFile(require.resolve("react"));
const dom = bundleFile(require.resolve("react-dom/client"));
const wizard = bundleFile(resolve(root, "components/executive-dashboard.tsx"));
const js = `(() => {const process={env:{NODE_ENV:"production"}}, modules={${[...modules].map(([id, code]) => `${JSON.stringify(id)}:function(module,exports,require){\n${code}\n}`).join(",\n")}}, cache={}; function require(id){if(id==="next-link-test")return props=>require(${JSON.stringify(react)}).createElement("a",props);if(cache[id])return cache[id].exports;const m=cache[id]={exports:{}};modules[id](m,m.exports,require);return m.exports;}
const React=require(${JSON.stringify(react)}), Client=require(${JSON.stringify(dom)});const Component=require(${JSON.stringify(wizard)}).ExecutiveDashboard;
Client.createRoot(document.getElementById("app")).render(React.createElement(Component,{}));})();`;
const server = createServer((request, response) => {
  const path = new URL(request.url, "http://localhost").pathname;
  if (path === "/test-client.js")
    return response
      .writeHead(200, { "content-type": "text/javascript" })
      .end(js);
  if (path.startsWith("/app/") || path.startsWith("/fonts/")) {
    const file = resolve(
      root,
      (path.startsWith("/fonts/") ? "public" : ".") + path,
    );
    if (!file.startsWith(root + "/") || !existsSync(file))
      return response.writeHead(404).end();
    return response
      .writeHead(200, {
        "content-type": extname(file) === ".css" ? "text/css" : "font/woff2",
      })
      .end(readFileSync(file));
  }
  response
    .writeHead(200, { "content-type": "text/html" })
    .end(
      '<!doctype html><html lang="pt-BR"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/app/globals.css"><main class="content routed-content"><div id="app"></div></main><script src="/test-client.js"></script></html>',
    );
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const base = `http://127.0.0.1:${server.address().port}`;
const artifacts = process.env.RADAR_QA_ARTIFACTS;
if (artifacts) await mkdir(artifacts, { recursive: true });
const browser = await chromium.launch({
  headless: true,
  ...(process.env.RADAR_CHROMIUM_PATH
    ? { executablePath: process.env.RADAR_CHROMIUM_PATH }
    : {}),
  args: ["--no-sandbox", "--disable-dev-shm-usage"],
});
try {
  for (const viewport of [{ width: 320, height: 760 }, { width: 390, height: 844 }, { width: 1280, height: 900 }]) {
    const page = await browser.newPage({ viewport });
    const errors = [];
    page.setDefaultTimeout(8500);
    page.on("pageerror", (e) => errors.push(e.message));
    const draftId = "cm00000000000000000000000";
    let healthReads = 0, briefingReads = 0;
    const action = (kind, mlItemId, extra = {}) => ({
      kind, mlItemId, id: kind + mlItemId, title: "Produto de teste " + mlItemId,
      headline: "Máxima urgência e prejuízo confirmado", formula: "fórmula técnica privada por padrão",
      detail: "Detalhe de teste", cta: { href: "/reposicao", label: "Texto técnico" },
      ...extra,
    });
    const empty = { revenue: 0, orders: 0, profit: null, profitOrders: 0 };
    await page.route("**/api/**", async (route) => {
      const url = new URL(route.request().url());
      const reply = (json, status = 200) => route.fulfill({ status, json });
      if (url.pathname === "/api/decisions") return reply({
        connected: true, configured: true, nickname: "LOJA_TESTE", workspaceName: "Operação",
        reportComplete: false, historyComplete: false, days: Number(url.searchParams.get("days")),
        lastSyncedAt: null, productsSyncedAt: null, decisions: [],
        summary: { orders: 0, units: 0, grossRevenue: 0, realizedProfit: 0, profitReadyCount: 0, realizedMarginPercent: null },
      });
      if (url.pathname === "/api/home/pulse") return reply({
        days: 30, dailyCovered: false, comparisonCovered: false, current: empty,
        previous: empty, yesterday: empty, today: empty,
      });
      if (url.pathname === "/api/listing-drafts") return reply({
        drafts: [{ id: "published", status: "PUBLISHED", name: "Não reabrir" },
          { id: draftId, status: "PUBLISHING", name: "Kit 4 Fitas Florais" }],
      });
      if (url.pathname === "/api/ml/sales") return reply({}, 502);
      if (url.pathname === "/api/ml/products") return reply({ catalogSync: { state: "PARTIAL" } });
      if (url.pathname === "/api/ml/account-health") { healthReads++; return reply({ health: {
        level: 5, levelLabel: "Verde",
        ratings: viewport.width === 390
          ? { positivePercent: 0, neutralPercent: 100, negativePercent: 0 }
          : { positivePercent: 99.999999, neutralPercent: 0, negativePercent: 0.000001 },
        tone: "good",
        metrics: viewport.width === 390 ? ["claims", "cancellations", "delayed"].map(key => ({ key, ratePercent: 0 })) : [],
        weakest: { message: "No limite: mais 1 cancelamento" },
      } }); }
      if (url.pathname === "/api/pilot/briefing") {
        briefingReads++;
        return reply({
          historyComplete: false,
          assumptions: ["As perguntas não puderam ser conferidas."],
          actions: viewport.width === 320 ? [] : [
            action("RESTOCK", "MLB1"),
            action("LOSS", "MLB2", { execute: { type: "PRICE", current: 50, suggested: 60 } }),
            action("BELOW_FLOOR", "MLB2"),
            action("BUYBOX", "MLB3"),
            action("SALES_DROP", "MLB4"),
            action("ADD_COST", "MLB5", { execute: { type: "COST" } }),
          ],
        });
      }
      return reply({});
    });
    await page.goto(base);
    await page.getByRole("link", { name: /Criar anúncio/ }).waitFor().catch(async (err) => { throw new Error(JSON.stringify({ errors, body: (await page.locator("body").innerText()).slice(0, 400) }), { cause: err }); });
    assert.equal(await page.getByRole("link", { name: /Criar anúncio/ }).getAttribute("href"), "/assistente-anuncios");
    assert.equal(await page.getByRole("link", { name: /Consultar envio pendente/ }).getAttribute("href"), "/assistente-anuncios?rascunho=" + draftId);
    const score = page.getByRole("region", { name: "Quanto entrou e quanto sobrou" });
    await score.getByText("Não conferido", { exact: true }).waitFor();
    await score.getByText(/Histórico parcial/).waitFor();
    assert.equal(healthReads, 0);
    assert.equal(await page.getByText("Ads não está incluído aqui.", { exact: false }).isVisible(), false);
    await score.getByText("Ver como calculamos", { exact: true }).click();
    await score.getByText(/Ads não está incluído aqui/).waitFor();
    await score.getByText("Ver como calculamos", { exact: true }).click();
    const priorities = page.getByRole("region", { name: "O que merece atenção" });
    if (viewport.width === 320) {
      await priorities.getByText(/Ainda não há uma prioridade confirmada/).waitFor();
    } else {
      await priorities.getByText("Confira se a venda compensa").waitFor();
      assert.equal(await priorities.getByRole("listitem").count(), 3);
      assert.equal(await priorities.getByRole("link", { name: "Revisar preço e custos" }).getAttribute("href"), "/anuncios?item=MLB2");
      assert.equal(await priorities.getByText(/prejuízo confirmado|fórmula técnica privada|Confira se é hora de repor/).count(), 0);
      const more = priorities.getByRole("button", { name: "Ver mais 2 ações" });
      await more.click();
      assert.equal(await priorities.getByRole("listitem").count(), 5);
      await priorities.getByRole("button", { name: "Mostrar só as principais" }).click();
    }
    await score.getByRole("button", { name: "7 dias" }).click();
    await score.getByText(/Histórico parcial/).waitFor();
    assert.equal(briefingReads, 1);
    await page.getByText("Saúde da loja e estoque", { exact: true }).click();
    await page.getByRole("link", { name: /Devoluções Não conferido/ }).waitFor();
    await page.getByRole("button", { name: viewport.width === 390
      ? /Reputação Verde 0% em reclamações, cancelamentos e atrasos/
      : /Reputação Verde > 99,9999% de avaliações positivas/
    }).waitFor();
    assert.equal(await page.getByText(/No limite: mais 1/).count(), 0);
    assert.equal(await page.getByText(/^0% de avaliações positivas$/).count(), 0);
    await page.getByRole("button", { name: "Atualizar dados" }).click();
    const alert = page.getByRole("alert").filter({ hasText: /Vendas não atualizadas/ });
    await alert.waitFor();
    assert.match(await alert.innerText(), /atualização dos anúncios ficou parcial/);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    if (artifacts) await page.screenshot({ path: resolve(artifacts, "seller-home-" + viewport.width + ".png"), fullPage: true });
    assert.deepEqual(errors, []);
    await page.close();
  }
  console.log("Seller home business fixture passed.");
} finally {
  await browser.close();
  server.close();
}
