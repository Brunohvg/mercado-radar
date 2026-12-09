/** Browser regression for the real /anuncios component using synthetic API responses. */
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
    if (name.endsWith(".css")) return "{}";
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
const listings = bundleFile(resolve(root, "components/listings-dashboard.tsx"));
modules.set("next-link-test", `module.exports = function Link(props) {return require(${JSON.stringify(react)}).createElement("a",props,props.children);};`);
const js = `(() => {const process={env:{NODE_ENV:"production"}}, modules={${[...modules].map(([id, code]) => `${JSON.stringify(id)}:function(module,exports,require){\n${code}\n}`).join(",\n")}}, cache={}; function require(id){if(cache[id])return cache[id].exports;const m=cache[id]={exports:{}};modules[id](m,m.exports,require);return m.exports;}
const React=require(${JSON.stringify(react)}), Client=require(${JSON.stringify(dom)}), Listings=require(${JSON.stringify(listings)}).ListingsDashboard;
Client.createRoot(document.getElementById("app")).render(React.createElement(Listings));})();`;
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
      '<!doctype html><html lang="pt-BR"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/app/globals.css"><link rel="stylesheet" href="/app/styles/modules/listings-mobile.css"><main class="content routed-content"><div id="app"></div></main><script src="/test-client.js"></script></html>',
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

const errors = [];
try {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  page.setDefaultTimeout(8000);
  page.on("pageerror", (error) => errors.push(error.message));
  let mode = "PARTIAL";
  let manual = 0;
  const writes = [];
  const stamp = new Date().toISOString();
  const accountListing = {
    mlItemId: "MLB10101", title: "Produto sintético mantido", sku: "FIC-101", status: "active",
    listingTypeId: "gold_special", channel: "TRADITIONAL", currentPrice: 31.9, availableQuantity: 8,
    soldQuantity: 10, visitsTotal: 30, permalink: null, thumbnail: null, freeShipping: false,
    score: { total: 60, breakdown: { status: 1, cost: 5, margin: 25, sales: 10, inventory: 10, visibility: 9 } },
    economics: null, health: { unitsSold: 10, decisionMarginPercent: 20, action: "MAINTAIN" },
  };
  const secondListing = { ...accountListing, mlItemId: "MLB10102", title: "Anúncio com acentuação", sku: "SKU-202",
    currentPrice: 24.4, availableQuantity: 3, status: "paused" };
  await page.route("**/api/ml/products?**", async (route) => {
    if (new URL(route.request().url()).searchParams.get("refresh") === "1") manual++;
    return route.fulfill({ status: 200, json: {
      products: mode === "FRESH" ? [accountListing, secondListing] : [accountListing],
      summary: { total: 1, active: 1, paused: 0, stockUnits: 8, soldUnits: 10 },
      periodComplete: true,
      catalogSync: {
        state: mode, total: mode === "FRESH" ? 1 : 2, itemsRead: 1, itemsSaved: 1,
        lastCheckedAt: stamp, lastCompleteAt: stamp, truncated: mode === "PARTIAL",
        affected: { details: mode === "PARTIAL" ? 1 : 0, stock: 0, prices: 0, visits: 0, status: 0 },
      },
    } });
  });
  await page.route("**/api/ml/sales?**", async (route) => mode === "FRESH"
    ? route.fulfill({ status: 200, json: { summary: { orders: 10, grossRevenue: 319, averageTicket: 31.9 } } })
    : route.fulfill({ status: 502, json: { error: "Fixture sem vendas" } }));
  await page.route("**/api/ml/listing-insights?**", async route => {
    return route.fulfill({ status: 502, json: { error: "Consulta de mercado não disponível no teste." } });
  });
  await page.route("**/api/ml/products/edit", async route => {
    assert.equal(route.request().method(), "POST");
    writes.push(route.request().postDataJSON());
    return route.fulfill({ status: 200, json: { ok: true, summary: ["preço"] } });
  });
  await page.goto(base + "/anuncios");
  await page.getByText("Atualização parcial do Mercado Livre.").waitFor();
  await page.getByText("Leitura: 1 de 2 anúncios encontrados", { exact: false }).waitFor();
  await page.getByText("Os indicadores gerais de vendas não carregaram.", { exact: false }).waitFor();
  await page.getByText("Produto sintético mantido", { exact: true }).waitFor();
  if (artifacts) await page.screenshot({ path: resolve(artifacts, "catalogo-parcial-mobile.png"), fullPage: true });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  mode = "FAILED";
  await page.getByRole("button", { name: "Atualizar dados" }).click();
  await page.getByText("Não foi possível atualizar os anúncios.").waitFor();
  assert.equal(await page.getByText("Produto sintético mantido", { exact: true }).count(), 1);
  mode = "FRESH";
  await page.getByRole("button", { name: "Atualizar dados" }).click();
  await page.getByText("Não foi possível atualizar os anúncios.").waitFor({ state: "hidden" });
  await page.getByText("Os indicadores gerais de vendas não carregaram.", { exact: false }).waitFor({ state: "hidden" });
  await page.getByRole("status").filter({ hasText: "Última atualização completa:" }).waitFor();
  assert.equal(manual, 2);
  for (const width of [320, 390, 1366]) {
    await page.setViewportSize({ width, height: 880 });
    await page.goto(base + "/anuncios");
    const search = page.getByRole("searchbox", { name: "Buscar anúncios" });
    await search.fill("anuncio com acentuacao");
    const edit = page.getByRole("button", { name: "Editar Anúncio com acentuação", exact: true });
    await edit.waitFor();
    assert.equal(await page.getByText("Produto sintético mantido", { exact: true }).count(), 0);
    await edit.scrollIntoViewIfNeeded();
    const card = page.locator(".listings-table tbody > tr").first();
    const tableWrapper = page.locator(".listings-panel .clean-table-wrap");
    assert.equal(await tableWrapper.evaluate(el => el.scrollWidth <= el.clientWidth + 1), true);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    assert.equal(await card.evaluate(el => getComputedStyle(el).display), width <= 720 ? "grid" : "table-row");
    assert.equal(await card.getByText("Estoque", { exact: true }).isVisible(), width <= 720);
    const groupToggle = page.getByRole("checkbox", { name: "Juntar produtos iguais" });
    assert.ok((await groupToggle.boundingBox()).width <= 22);
    if (width === 320) {
      const filter = await page.getByRole("combobox", { name: "Filtrar anúncios" }).boundingBox();
      const order = await page.getByRole("combobox", { name: "Ordenar anúncios" }).boundingBox();
      assert.ok(filter.width >= 180 && order.y > filter.y);
    }
    const editRect = await edit.boundingBox();
    assert.ok(editRect.x >= 0 && editRect.x + editRect.width <= width + 1);
    if (width <= 720) assert.ok(editRect.height >= 44);
    await edit.click();
    const heading = page.getByRole("heading", { name: "Editar Anúncio com acentuação" });
    await heading.waitFor();
    assert.equal(await heading.evaluate(el => document.activeElement === el), true);
    await page.getByText("Você ainda pode revisar a edição deste anúncio.", { exact: false }).waitFor();
    const editor = page.getByRole("region", { name: "Editar anúncio", exact: true });
    await editor.getByLabel("Preço (R$)").fill("26,50");
    await editor.getByRole("button", { name: "Revisar alteração" }).click();
    const before = writes.length;
    await editor.getByText("Aplicar no Mercado Livre:", { exact: false }).waitFor();
    assert.equal(writes.length, before);
    await editor.getByRole("button", { name: "Sim, aplicar" }).click();
    await editor.getByRole("status").waitFor();
    assert.equal(writes.length, before + 1);
    assert.deepEqual(writes.at(-1).expected, { price: 24.4, availableQuantity: 3, status: "paused" });
    assert.equal(writes.at(-1).mlItemId, "MLB10102");
    assert.equal(writes.at(-1).confirm, true);
    assert.equal(writes.at(-1).price, 26.5);
    assert.equal(await tableWrapper.evaluate(el => el.scrollWidth <= el.clientWidth + 1), true);
    if (artifacts) await page.screenshot({ path: resolve(artifacts, "anuncios-edicao-" + width + ".png"), fullPage: true });
    await page.getByRole("button", { name: "Fechar edição de Anúncio com acentuação" }).click();
    assert.equal(await edit.evaluate(el => document.activeElement === el), true);
    await search.fill("inexistente");
    await page.getByRole("button", { name: "Limpar filtros" }).click();
    await page.getByText("Produto sintético mantido", { exact: true }).waitFor();
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(base + "/anuncios?item=MLB10102");
  const deepHeading = page.getByRole("heading", { name: "Editar Anúncio com acentuação" });
  await deepHeading.waitFor();
  assert.equal(await deepHeading.evaluate(el => document.activeElement === el), true);
  await page.goto(base + "/anuncios?item=MLB99999");
  await page.getByText("O anúncio do atalho não apareceu na lista desta conta.", { exact: false }).waitFor();
  assert.deepEqual(errors, []);
  console.log("LISTINGS_BROWSER_OK /anuncios: parcial, falha, recuperação, busca/atalho e edição em 320/390/1366px.");
} finally {
  await browser.close();
  server.close();
}
