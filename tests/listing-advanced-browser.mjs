/** Advanced listing experience against isolated browser fixtures. No live API or seller access. */
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { readFileSync, existsSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { resolve, extname } from "node:path";
import ts from "typescript";
import { chromium, devices } from "playwright";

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
const assistant = bundleFile(resolve(root, "components/listing-draft-assistant.tsx"));
const js = `(() => {const process={env:{NODE_ENV:"production"}}, modules={${[...modules].map(([id, code]) => `${JSON.stringify(id)}:function(module,exports,require){\n${code}\n}`).join(",\n")}}, cache={}; function require(id){if(cache[id])return cache[id].exports;const m=cache[id]={exports:{}};modules[id](m,m.exports,require);return m.exports;}
const React=require(${JSON.stringify(react)}), Client=require(${JSON.stringify(dom)});const Component=require(${JSON.stringify(assistant)}).ListingDraftAssistant;
Client.createRoot(document.getElementById("app")).render(React.createElement(Component, {
  publishingEnabled:true, initialName:"Kit 4 Fitas Florais", quotation:{supplier:"Fornecedor fixture",packageCost:13.68},
  catalogContext:{modo:"completo",estudo:"cm11111111111111111111111",cotacao:"cm22222222222222222222222"}
}));})();`;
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
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true });
  page.setDefaultTimeout(8000);
  const appErrors = [];
  page.on("pageerror", (err) => appErrors.push(err.message));
  const postPaths = [];
  const draftId = "cm00000000000000000000000";
  let priceRequest;
  await page.route("**/api/**", async route => {
    const path = new URL(route.request().url()).pathname;
    const post = route.request().method() === "POST";
    const respond = (json, status = 200) => route.fulfill({ status, json });
    if (post) postPaths.push(path);
    if (path === "/api/ml/seller-shipping") return respond({ verified: true, choices: [{ type: "drop_off", label: "Agência", default: true }], defaultType: "drop_off" });
    if (path === "/api/ml/publication-capabilities") return respond({ model: "LEGACY", grantVerified: true });
    if (path === "/api/ai/status") return respond({ configured: false, message: "IA não conectada neste teste." });
    if (path === "/api/ml/product-discovery") return respond({
      identification: { name: "Kit 4 Fitas Florais", categoryId: "MLB1234", categoryName: "Fitas", verified: true },
      categorySuggestions: [{ categoryId: "MLB1234", categoryName: "Fitas", source: "SALE" }],
      market: { comparableCount: 2, medianPrice: 32.9 },
    });
    if (path === "/api/ml/category-attributes") return respond({ required: [] });
    if (path === "/api/ml/suggest-price") {
      priceRequest = route.request().postDataJSON();
      return respond({ suggestedPrice: 41.9, analysis: { profit: 8.5, marginPercent: 20.28, roiPercent: 24,
        purchaseCost: 13.68, taxAmount: 1.25, operatingCost: 1.1 },
      quote: { saleFeeAmount: 6.9, fixedFee: 0, shippingCost: 7.2, logisticType: "drop_off", freeShipping: false },
      comparison: null });
    }
    if (path === "/api/listing-drafts") return post ? respond({ draft: { id: draftId }, issues: ["Fotos pendentes."], message: "Rascunho salvo com sucesso." }) : respond({ drafts: [] });
    return respond({ error: "Rota do teste não solicitada: " + path }, 418);
  });

  await page.goto(base + "/assistente-anuncios?modo=completo");
  await page.getByRole("heading", { name: "Assistente avançado de anúncios" }).waitFor();
  await page.getByText(/Referência de compra: Fornecedor fixture/).waitFor();
  assert.equal(await page.getByRole("heading", { name: "Custos e frete" }).count(), 0);
  assert.equal(await page.getByRole("link", { name: "Ir ao rascunho", exact: true }).getAttribute("href"), "#advanced-review");
  for (const width of [320, 390, 1280]) {
    await page.setViewportSize({ width, height: 844 });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  }
  assert.deepEqual(postPaths, []);

  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("button", { name: "Preparar publicação", exact: true }).click();
  assert.equal(await page.getByLabel("Custo de compra por unidade (R$)").inputValue(), "13.68");
  assert.equal(await page.getByLabel("Nome ou EAN do produto").evaluate((input) => getComputedStyle(input).fontSize), "16px");
  const brand = page.getByLabel("Marca confirmada (opcional)");
  assert.equal(await brand.isVisible(), false);
  await page.getByText("Marca e SKU", { exact: false }).filter({ has: page.getByText("Opcionais", { exact: true }) }).click();
  await brand.fill("Marca da embalagem");
  await page.getByRole("button", { name: "Identificar produto e categoria" }).click();
  await page.getByText(/Produto encontrado:/).waitFor();
  await page.getByRole("link", { name: "Ir aos custos", exact: true }).click();
  const costs = page.locator("#advanced-cost");
  await costs.getByRole("button", { name: "Calcular preço e lucro" }).click();
  await costs.getByRole("alert").getByText(/confirme frete grátis e medidas reais/).waitFor();
  assert.equal(await costs.getByLabel("Peso embalado (g) — confirme").isVisible(), true);
  assert.equal(await costs.getByLabel("Custo operacional por venda (R$)").isVisible(), false);
  await costs.getByLabel("O anúncio oferece frete grátis?").selectOption("false");
  await costs.getByLabel("Peso embalado (g) — confirme").fill("130");
  await costs.getByLabel("Altura em cm").fill("3");
  await costs.getByLabel("Largura em cm").fill("15");
  await costs.getByLabel("Comprimento em cm").fill("20");
  await costs.getByText(/Desconto, custos extras e frete manual/).first().click();
  await costs.getByLabel("Custo operacional por venda (R$)").fill("1,10");
  await costs.getByRole("button", { name: "Calcular preço e lucro" }).click();
  await costs.getByText("Lucro estimado", { exact: true }).waitFor();
  assert.equal(priceRequest.weightGrams, 130);
  assert.equal(priceRequest.operatingCost, 1.1);
  assert.equal(priceRequest.freeShipping, false);
  assert.equal(await costs.getByText(/Mercadoria/).isVisible(), false);
  await costs.getByText("Ver taxas, frete e comparação", { exact: true }).click();
  await costs.getByText(/Mercadoria/).waitFor();
  await costs.getByRole("link", { name: "Continuar para revisão" }).click();
  assert.equal(await page.getByRole("link", { name: "Ir para revisão", exact: true }).getAttribute("href"), "#advanced-review");
  await page.getByRole("button", { name: "Salvar rascunho", exact: true }).click();
  await page.getByText(/Rascunho salvo com sucesso/).waitFor();
  const back = new URL(await page.getByRole("link", { name: /Encontrar produto no catálogo/ }).getAttribute("href"), base);
  assert.equal(back.searchParams.get("rascunho"), draftId);
  assert.equal(back.searchParams.get("cotacao"), "cm22222222222222222222222");
  for (const width of [320, 390, 1280]) {
    await page.setViewportSize({ width, height: 844 });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    if (artifacts) await page.screenshot({ path: resolve(artifacts, `listing-advanced-${width}.png`), fullPage: true });
  }
  assert.deepEqual(postPaths, ["/api/ml/product-discovery", "/api/ml/suggest-price", "/api/listing-drafts"]);
  assert.deepEqual(appErrors, []);
  console.log("Advanced listing assistant browser fixture passed.");
} finally {
  await browser.close();
  server.close();
}
