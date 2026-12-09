/** Catalog picker regression, using synthetic fixtures without seller access. */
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
const wizard = bundleFile(resolve(root, "components/catalog-review-picker.tsx"));
const navigation = bundleFile(resolve(root, "lib/catalog-navigation.ts"));
const js = `(() => {const process={env:{NODE_ENV:"production"}}, modules={${[...modules].map(([id, code]) => `${JSON.stringify(id)}:function(module,exports,require){\n${code}\n}`).join(",\n")}}, cache={}; function require(id){if(cache[id])return cache[id].exports;const m=cache[id]={exports:{}};modules[id](m,m.exports,require);return m.exports;}
const React=require(${JSON.stringify(react)}), Client=require(${JSON.stringify(dom)});const Component=require(${JSON.stringify(wizard)}).CatalogReviewPicker;
const query = Object.fromEntries(new URLSearchParams(location.search));
const Navigation=require(${JSON.stringify(navigation)});
Client.createRoot(document.getElementById("app")).render(React.createElement(Component,{initialQuery:Navigation.catalogSearchSeed(query),returnHref:Navigation.listingReturnHref(query)}));})();`;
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
      '<!doctype html><html lang="pt-BR"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/app/globals.css"><link rel="stylesheet" href="/app/assistente-anuncios/catalogo/catalog-review.css"><main class="content routed-content"><div id="app"></div></main><script src="/test-client.js"></script></html>',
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
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  page.setDefaultTimeout(8000);
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const parent = "MLB1234567";
  const child = "MLB1234568";
  const fields = [{ id: "UNITS_PER_PACK", label: "Quantidade de rolos", value: "2" }];
  const seen = [];
  await page.route("**/api/ml/catalog-review?**", async route => {
    assert.equal(route.request().method(), "GET");
    const url = new URL(route.request().url());
    seen.push(url.searchParams.get("id") || url.searchParams.get("q"));
    const id = url.searchParams.get("id");
    if (!id) return route.fulfill({ json: { cards: [parent,child].map(id => ({ id, name: "Linha encerada", attributes: fields })), searchMode: "NAME" } });
    return route.fulfill({ json: {
      ficha: { id, name: "Linha encerada", status: "active", catalogStructure: id === parent ? "PARENT" : "LEAF",
        childIds: id === parent ? [child] : [], pictures: [], attributes: fields, observedPrice: 32.9 },
      preflight: { match: id === parent ? "PRODUCT_BLOCKED" : "REVIEW_REQUIRED", writeScopeRecorded: true,
        accountEligibility: "NOT_VALIDATED", publicationEnabled: false },
    } });
  });
  const context = { modo: "completo", estudo: "cm11111111111111111111111", cotacao: "cm22222222222222222222222", rascunho: "cm00000000000000000000000", produto: "Linha encerada" };
  await page.goto(base + "/assistente-anuncios/catalogo?" + new URLSearchParams({ ...context, retorno: "https://example.com" }));
  await page.getByText(/Esta consulta não cria nem publica anúncios/).waitFor();
  const back = new URL(await page.getByRole("link", { name: /Voltar ao assistente de anúncios/ }).getAttribute("href"), base);
  assert.equal(back.pathname, "/assistente-anuncios");
  assert.deepEqual(Object.fromEntries(back.searchParams), context);
  assert.equal(await page.getByRole("textbox", { name: /Nome, código/ }).inputValue(), "Linha encerada");
  await page.getByRole("button", { name: "Buscar no catálogo" }).click();
  await page.getByRole("heading", { name: "2 fichas encontradas" }).waitFor();
  await page.getByRole("button", { name: "Ver ficha " + parent }).click();
  await page.getByRole("heading", { name: "Escolha uma variação específica" }).waitFor();
  assert.equal(await page.getByRole("button", { name: "Confirmar correspondência" }).count(), 0);
  await page.getByRole("button", { name: child, exact: true }).click();
  const confirm = page.getByRole("button", { name: "Confirmar correspondência" });
  await confirm.waitFor();
  assert.equal(await confirm.isEnabled(), false);
  for (const checkbox of await page.getByRole("checkbox").all()) await checkbox.check();
  await confirm.click();
  await page.getByText("Você conferiu nesta tela a ficha " + child + ".").waitFor();
  assert.equal(await page.getByRole("button", { name: /^Publicar/ }).count(), 0);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true);
  if (artifacts) await page.screenshot({ path: resolve(artifacts, "catalog-review-mobile.png"), fullPage: true });
  assert.deepEqual(seen, ["Linha encerada", parent, child]);
  assert.deepEqual(errors, []);
  console.log("Catalog review picker fixture passed.");
} finally {
  await browser.close();
  server.close();
}
