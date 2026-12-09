/** Listing wizard regression, using synthetic fixtures without seller access. */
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
const wizard = bundleFile(resolve(root, "components/listing-wizard.tsx"));
const js = `(() => {const process={env:{NODE_ENV:"production"}}, modules={${[...modules].map(([id, code]) => `${JSON.stringify(id)}:function(module,exports,require){\n${code}\n}`).join(",\n")}}, cache={}; function require(id){if(cache[id])return cache[id].exports;const m=cache[id]={exports:{}};modules[id](m,m.exports,require);return m.exports;}
const React=require(${JSON.stringify(react)}), Client=require(${JSON.stringify(dom)});const Component=require(${JSON.stringify(wizard)}).ListingWizard;
const query = new URLSearchParams(location.search);
Client.createRoot(document.getElementById("app")).render(React.createElement(Component,{publishingEnabled:true,initialName:query.get("produto")||"Fita floral",fromExtension:query.get("origem")==="extensao",initialExtensionReference:query.get("referencia")||""}));})();`;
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
  const page = await browser.newPage({ ...devices["iPhone 13"], defaultBrowserType: "chromium" });
  page.setDefaultTimeout(8000);
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const id = "cm00000000000000000000000";
  let saved;
  let validations = 0;
  let publications = 0;
  const freightRequests = [];
  const quoteRequests = [];
  await page.route("**/api/**", async (route) => {
    const url = new URL(route.request().url());
    const post = route.request().method() === "POST";
    const respond = (json, status = 200) => route.fulfill({ status, json });
    if (url.pathname === "/api/ml/products") return respond({ products: [] });
    if (url.pathname === "/api/ml/seller-shipping") return respond({ choices: [{ type: "drop_off", label: "Agência", default: true }], defaultType: "drop_off" });
    if (url.pathname === "/api/ai/status") return respond({ configured: false });
    if (url.pathname === "/api/ml/category-predict") return respond({ suggestions: [{ categoryId: "MLB1234", categoryName: "Fitas" }] });
    if (url.pathname === "/api/ml/category-attributes") return respond({
      required: [{ id: "FLOWER_NAME", name: "Nome da flor", required: true, values: [] }],
      additional: [
        { id: "SALE_FORMAT", name: "Formato de venda", required: false, values: [{ id: "1", name: "Unidade" }, { id: "2", name: "Pack" }] },
        { id: "UNITS_PER_PACK", name: "Quantidade de flores", required: false, values: [] },
      ],
    });
    if (url.pathname === "/api/listing-drafts/photos") return respond({ url: "/api/listing-drafts/photos/12345678-0000-0000-0000-000000000000.png" });
    if (url.pathname.startsWith("/api/listing-drafts/photos/")) return route.fulfill({ status: 200, body: "" });
    if (url.pathname === "/api/listing-drafts/price-check") {
      const body = route.request().postDataJSON();
      freightRequests.push(body.freeShipping);
      quoteRequests.push(body);
      return respond({ price: body.price, profit: 8, marginPercent: 22, targetMarginPercent: 15, freeShipping: true, saleFee: 4, commissionPercent: 10, shippingCost: 8, taxAmount: 1, productCost: 14, fixedFee: 0, marketplaceNet: 27.9, quotedAt: "2026-12-09T02:00:00Z" });
    }
    if (url.pathname === "/api/listing-drafts" && post) {
      saved = route.request().postDataJSON().data;
      return respond({ draft: { id } });
    }
    if (url.pathname === "/api/listing-drafts") {
      if (!url.searchParams.has("id")) return respond({ drafts: [
        { id, name: "Fita salva para depois", status: "REVIEW", updatedAt: "2026-12-09T08:00:00Z" },
        { id: "cm99999999999999999999999", name: "Anúncio já publicado", status: "PUBLISHED" },
      ] });
      assert.equal(url.searchParams.get("id"), id);
      return respond({ draft: { id, status: publications ? "PUBLISHED" : "REVIEW", data: saved, mlItemId: publications ? "MLB123456" : null, publicationResult: publications ? { paused: true, shippingVerified: true, descriptionAdded: true, warningFallback: true, detailsVerified: false, message: "Envio precisa de revisão." } : null } });
    }
    if (url.pathname === "/api/listing-drafts/publication") {
      const body = route.request().postDataJSON();
      if (body.action === "reconcile") return respond({
        mlItemId: "MLB123456", active: true, paused: false, status: "active",
        descriptionAdded: true, detailsVerified: true, shippingVerified: true,
        permalink: "https://produto.mercadolivre.com.br/MLB-123456-exemplo-_JM",
        message: "Anúncio ativo no Mercado Livre.",
      });
      if (body.action === "validate") {
        if (++validations === 1) return respond({ error: "Mercado Livre recusou o envio.", causes: [{ code: "shipping.mode", causeId: 4053, message: "User has not mode me1" }] }, 422);
        if (validations === 2) return respond({ valid: true, preflight: "VALIDATED" });
        return respond({ valid: false, preflight: "ME2_WARNING_ONLY", upstreamValidationStatus: 400 });
      }
      assert.equal(body.acceptMe2PreviewWarning, true);
      publications++;
      return respond({ error: "O envio ainda não pôde ser confirmado.", publicationUncertain: true }, 502);
    }
    await respond({ error: "unexpected route" }, 404);
  });

  await page.goto(base);
  assert.equal(await page.locator("#wiz-start").isVisible(), true);
  assert.equal(await page.locator("#wiz-offer").isVisible(), false);
  assert.equal(await page.locator(".wiz-new input").evaluate((input) => getComputedStyle(input).fontSize), "16px");
  const pathways = page.getByRole("navigation", { name: "Caminhos para criar anúncio" });
  await pathways.getByText("Anúncio próprio", { exact: true }).waitFor();
  const drafts = page.getByRole("region", { name: "Rascunhos salvos do anúncio" });
  await drafts.getByRole("button", { name: "Retomar rascunho salvo" }).click();
  await drafts.getByText("Fita salva para depois").waitFor();
  assert.equal(await drafts.getByText("Anúncio já publicado").count(), 0);
  assert.equal(new URL(await drafts.getByRole("link", { name: "Abrir" }).getAttribute("href"), base).searchParams.get("rascunho"), id);
  await drafts.getByRole("button", { name: "Fechar rascunhos" }).click();
  const catalog = pathways.getByRole("link", { name: /Encontrar produto no catálogo/ });
  assert.equal(new URL(await catalog.getAttribute("href"), base).searchParams.get("produto"), "Fita floral");
  await page.locator(".wiz-new button").click();
  await page.locator("#wiz-product").waitFor();
  assert.equal(await page.locator("#wiz-start").isVisible(), false);
  assert.equal(await page.locator('.wiz-progress a[aria-current="step"]').getAttribute("href"), "#wiz-product");
  await drafts.getByRole("button", { name: "Retomar rascunho salvo" }).click();
  await drafts.getByRole("button", { name: "Abrir", exact: true }).click();
  await drafts.getByRole("group", { name: "Trocar de rascunho" }).getByRole("button", { name: "Continuar aqui" }).click();
  assert.equal(await drafts.getByRole("group", { name: "Trocar de rascunho" }).count(), 0);
  await drafts.getByRole("button", { name: "Fechar rascunhos" }).click();
  await page.locator("#wiz-title").fill("Kit de teste de fita floral");
  await page.getByLabel("Nome da flor *", { exact: true }).fill("Fita Floral");
  await page.locator("input[type=file]").setInputFiles({ name: "teste.png", mimeType: "image/png", buffer: Buffer.from("fixture") });
  await page.locator("#wiz-desc").fill("Kit de quatro rolos para artesanato com duas fitas verdes e duas fitas marrons.");
  await page.getByRole("link", { name: "Continuar para preço e envio" }).click();
  assert.equal(await page.locator("#wiz-product").isVisible(), false);
  assert.equal(await page.locator(".wiz-progress a[aria-current=step]").getAttribute("href"), "#wiz-offer");
  await page.getByRole("link", { name: "Continuar para revisão" }).click();
  assert.equal(await page.locator("#wiz-offer").isVisible(), false);
  assert.equal(await page.getByRole("button", { name: "Conferir com o Mercado Livre" }).isDisabled(), true);
  assert.equal(publications + validations, 0);
  await page.locator('.wiz-missing a[href="#wiz-cost"]').click();
  assert.equal(await page.locator("#wiz-publish").isVisible(), false);
  await page.waitForFunction(() => document.activeElement?.id === "wiz-cost");
  await page.locator("#wiz-cost").fill("3,42");
  await page.getByLabel("Unidades em cada venda").fill("4");
  await page.locator("#wiz-stock").fill("2");
  await page.getByText("Cada compra leva 4 unidades. O estoque tem 2 kits.").waitFor();
  assert.match(await page.locator(".wiz-kit-strip strong").textContent(), /13,68/);
  assert.equal(await page.getByLabel("Quantidade de flores").count(), 0);
  await page.locator("#wiz-sku").fill("FITA-FIXTURE");
  await page.getByLabel("Peso total (g)").fill("130");
  await page.getByLabel("Altura (cm)").fill("3");
  await page.getByLabel("Largura (cm)").fill("15");
  await page.getByLabel("Comprimento (cm)").fill("20");
  await page.getByLabel("Conferi peso e medidas", { exact: false }).check();
  assert.equal(await page.locator("#wiz-free-shipping").inputValue(), "buyer");
  await page.getByLabel("Preço de venda").fill("39,90");
  await page.getByRole("button", { name: "Ver lucro deste preço" }).click();
  await page.getByText("Neste preço, o Mercado Livre indicou frete grátis", { exact: false }).waitFor();
  assert.equal(await page.locator("#wiz-free-shipping").inputValue(), "buyer");
  assert.deepEqual(freightRequests, [false]);
  assert.deepEqual(quoteRequests[0].attributes, { FLOWER_NAME: "Fita Floral", SALE_FORMAT: "Pack", UNITS_PER_PACK: "4" });
  await page.getByText("Repasse estimado do Mercado Livre").waitFor();
  await page.getByText("Lucro estimado por venda").waitFor();
  await page.getByText("Tarifa e envio consultados na conta conectada", { exact: false }).waitFor();
  await page.getByRole("button", { name: "Salvar rascunho", exact: true }).click();
  await page.getByText(/Rascunho salvo. Você pode voltar/).waitFor();
  assert.equal(validations + publications, 0);
  assert.equal(saved.stock, 2);
  await page.getByRole("link", { name: "Continuar para revisão" }).click();
  await page.getByRole("button", { name: "Conferir com o Mercado Livre" }).click();
  await page.getByText("O Mercado Livre não confirmou o envio", { exact: true }).waitFor();
  await page.getByRole("button", { name: "Atualizar envios da conta", exact: true }).waitFor();
  assert.equal(await page.getByRole("link", { name: "Revisar peso e medidas" }).count(), 0);
  assert.equal(await page.getByRole("button", { name: /criar pausado por/i }).count(), 0);
  assert.equal(saved.attributes.UNITS_PER_PACK, "4");
  assert.equal(saved.kitQuantity, 4);
  assert.equal(saved.stock, 2);
  assert.equal(saved.costPerUnit, 3.42);
  assert.equal(await page.getByRole("link", { name: "Abrir o assistente avançado" }).getAttribute("href"), "/assistente-anuncios?modo=completo&rascunho=" + id);
  assert.equal(saved.freeShipping, true);
  if (artifacts) await page.screenshot({ path: resolve(artifacts, "listing-wizard-logistics-mobile.png"), fullPage: true });
  assert.equal(new URL(page.url()).searchParams.get("rascunho"), id);
  assert.equal(new URL(await catalog.getAttribute("href"), base).searchParams.get("rascunho"), id);
  await page.reload();
  await page.getByText("Rascunho recuperado.", { exact: false }).waitFor();
  assert.equal(await page.locator("#wiz-title").inputValue(), saved.title);
  assert.equal(await page.locator("#wiz-product").isVisible(), true);
  await page.getByRole("link", { name: "Continuar para preço e envio" }).click();
  assert.equal(await page.locator("#wiz-sku").inputValue(), "FITA-FIXTURE");
  assert.equal(await page.locator("#wiz-free-shipping").inputValue(), "seller");
  await page.getByRole("link", { name: "Continuar para revisão" }).click();
  assert.equal(await page.getByRole("button", { name: "Conferir com o Mercado Livre" }).isDisabled(), true);
  await page.getByRole("link", { name: "Voltar a preço e envio" }).click();
  await page.getByRole("button", { name: "Ver lucro deste preço" }).click();
  await page.getByRole("link", { name: "Continuar para revisão" }).click();
  await page.getByRole("button", { name: "Conferir com o Mercado Livre" }).click();
  await page.getByText("Conferência aprovada.", { exact: false }).waitFor();
  await page.getByRole("link", { name: "Voltar a preço e envio" }).click();
  await page.locator("#wiz-free-shipping").selectOption("buyer");
  await page.getByRole("link", { name: "Continuar para revisão" }).click();
  assert.equal(await page.getByRole("button", { name: "Conferir com o Mercado Livre" }).isDisabled(), true);
  await page.getByRole("link", { name: "Voltar a preço e envio" }).click();
  await page.getByRole("button", { name: "Ver lucro deste preço" }).click();
  await page.getByRole("link", { name: "Continuar para revisão" }).click();
  await page.getByRole("button", { name: "Conferir com o Mercado Livre" }).click();
  await page.getByText("Pré-validação não confirmada", { exact: true }).waitFor();
  const tryPaused = page.getByRole("button", { name: /tentar criar pausado por/i });
  assert.equal(await tryPaused.isDisabled(), true);
  assert.equal(await page.getByText("Conferência aprovada.", { exact: false }).count(), 0);
  assert.equal(publications, 0);
  if (artifacts) {
    await page.locator("#wiz-publish").screenshot({ path: resolve(artifacts, "listing-wizard-warning-mobile.png") });
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.locator("#wiz-offer").screenshot({ path: resolve(artifacts, "listing-wizard-offer-desktop.png") });
    await page.locator("#wiz-publish").screenshot({ path: resolve(artifacts, "listing-wizard-warning-desktop.png") });
  } else await page.setViewportSize({ width: 1280, height: 900 });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  assert.equal(await page.locator("#wiz-offer").isVisible(), true);
  assert.equal(await page.locator("#wiz-product").isVisible(), true);
  await page.getByRole("checkbox", { name: /Entendo que a pré-validação/ }).check();
  await tryPaused.click();
  await page.getByRole("button", { name: "Consultar situação do envio" }).click();
  await page.getByText("Envio precisa de revisão.", { exact: false }).waitFor();
  assert.equal(await page.getByRole("button", { name: "Ativar agora" }).count(), 0);
  await page.getByRole("button", { name: "Consultar situação no Mercado Livre", exact: true }).click();
  await page.getByText("Status ativo confirmado no Mercado Livre.", { exact: false }).waitFor();
  assert.equal(publications, 1);
  await page.setViewportSize({ width: 320, height: 720 });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  assert.deepEqual(errors, []);
  const aiPage = await browser.newPage({ ...devices["iPhone 13"], defaultBrowserType: "chromium", viewport: { width: 320, height: 720 } });
  aiPage.setDefaultTimeout(8000);
  const modelRequests = [];
  const writeRequests = [];
  let modelFails = false;
  let aiSaved;
  await aiPage.route("**/api/**", async (route) => {
    const url = new URL(route.request().url());
    const path = url.pathname;
    const respond = (json, status = 200) => route.fulfill({ status, json });
    if (path === "/api/ml/products") return respond({ products: [] });
    if (path === "/api/ml/seller-shipping") return respond({ choices: [], defaultType: null });
    if (path === "/api/ai/status") return respond({ configured: true });
    if (path === "/api/ml/category-predict") {
      assert.equal(route.request().postDataJSON().title, "Kit 4 fitas florais");
      return respond({ suggestions: [{ categoryId: "MLB1234", categoryName: "Fitas" }] });
    }
    if (path === "/api/ml/category-attributes") return respond({
      required: [{ id: "BRAND", name: "Marca", required: true, values: [{ id: "1", name: "Apenas exemplo" }] }],
      additional: [],
    });
    if (path === "/api/ai/listing-draft") {
      modelRequests.push(route.request().postDataJSON());
      if (modelFails) return respond({ error: "offline no fixture" }, 503);
      return respond({ title: "Kit 4 Fitas Florais", description: "O kit tem quatro fitas florais. Confira a composição e as medidas na sua embalagem.", missingFacts: ["Composição", "Medidas"] });
    }
    if (path === "/api/listing-drafts" && route.request().method() === "POST") {
      aiSaved = route.request().postDataJSON().data;
      return respond({ draft: { id } });
    }
    if (path === "/api/listing-drafts" && url.searchParams.get("id") === id) {
      return respond({ draft: { id, status: "DRAFT", data: aiSaved, mlItemId: null } });
    }
    writeRequests.push(path);
    return respond({ error: "unexpected write" }, 404);
  });
  const entry = base + "?origem=extensao&produto=Kit+4+fitas+florais&referencia=MLB123456";
  await aiPage.goto(entry);
  assert.equal(await aiPage.getByLabel("Nome do produto").inputValue(), "Kit 4 fitas florais");
  await aiPage.getByText(/Referência pública MLB123456/).waitFor();
  const extensionCatalog = new URL(await aiPage.getByRole("link", { name: /Encontrar produto no catálogo/ }).getAttribute("href"), base);
  assert.equal(extensionCatalog.searchParams.get("origem"), "extensao");
  assert.equal(extensionCatalog.searchParams.get("referencia"), "MLB123456");
  await aiPage.getByRole("button", { name: "Montar rascunho com IA" }).click();
  await aiPage.getByText(/Sugestões do que conferir: Composição; Medidas/).waitFor();
  assert.equal(await aiPage.locator("#wiz-title").inputValue(), "Kit 4 Fitas Florais");
  assert.match(await aiPage.locator("#wiz-desc").inputValue(), /quatro fitas florais/);
  assert.equal(await aiPage.locator("#wiz-attr-BRAND").inputValue(), "");
  await aiPage.getByRole("link", { name: "Continuar para preço e envio" }).click();
  assert.equal(await aiPage.locator("#wiz-stock").inputValue(), "");
  assert.equal(await aiPage.locator("#wiz-cost").inputValue(), "");
  assert.equal(await aiPage.getByLabel("Preço de venda").inputValue(), "");
  assert.equal(await aiPage.getByLabel("Peso total (g)").inputValue(), "");
  assert.deepEqual(modelRequests[0], { name: "Kit 4 fitas florais", brand: "", category: "Fitas", confirmedFacts: "" });
  const review = aiPage.getByRole("checkbox", { name: /Revisei o título e a descrição/ });
  await aiPage.getByRole("link", { name: "Continuar para revisão" }).click();
  await aiPage.getByRole("link", { name: "Revisar o texto sugerido pela IA" }).click();
  assert.equal(await review.isChecked(), false);
  await review.check();
  await aiPage.getByRole("link", { name: "Continuar para preço e envio" }).click();
  await aiPage.getByRole("link", { name: "Continuar para revisão" }).click();
  assert.equal(await aiPage.getByRole("link", { name: "Revisar o texto sugerido pela IA" }).count(), 0);
  await aiPage.locator('.wiz-progress a[href="#wiz-product"]').click();
  await aiPage.locator("#wiz-desc").fill("Mudei o texto e preciso revisá-lo novamente.");
  assert.equal(await review.isChecked(), false);
  assert.equal(await aiPage.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await aiPage.getByRole("button", { name: "Salvar rascunho" }).click();
  await aiPage.getByText(/Rascunho salvo. Você pode voltar/).waitFor();
  assert.equal(aiSaved.factsReviewed, false);
  assert.deepEqual(aiSaved.missingFacts, ["Composição", "Medidas"]);
  assert.equal(aiSaved.costPerUnit, null);
  assert.equal(aiSaved.stock, 0);
  assert.equal(aiSaved.suggestedPrice, null);
  await aiPage.reload();
  await aiPage.getByText(/Rascunho recuperado/).waitFor();
  assert.equal(await aiPage.locator("#wiz-desc").inputValue(), "Mudei o texto e preciso revisá-lo novamente.");
  assert.equal(await review.isChecked(), false);

  await aiPage.goto(entry);
  await aiPage.getByRole("button", { name: "Começar sem IA" }).click();
  assert.equal(await aiPage.locator("#wiz-title").inputValue(), "Kit 4 fitas florais");
  assert.equal(modelRequests.length, 1);

  modelFails = true;
  await aiPage.goto(entry);
  await aiPage.getByRole("button", { name: "Montar rascunho com IA" }).click();
  await aiPage.getByText(/A categoria está pronta. A IA não completou o texto/).waitFor();
  assert.equal(await aiPage.locator("#wiz-title").inputValue(), "Kit 4 fitas florais");
  assert.equal(await aiPage.locator("#wiz-desc").isEditable(), true);
  assert.equal(await aiPage.locator("#wiz-desc").inputValue(), "");
  assert.equal(modelRequests.length, 2);
  assert.deepEqual(writeRequests, []);
  console.log("Listing wizard browser fixture passed.");
} finally {
  await browser.close();
  server.close();
}
