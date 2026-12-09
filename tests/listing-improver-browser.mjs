/** Improve Listing regression, using synthetic fixtures without seller access. */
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
const improver = bundleFile(resolve(root, "components/listing-improver.tsx"));
modules.set("next-link-test", `module.exports = function Link(props) { return require(${JSON.stringify(react)}).createElement("a", props, props.children); };`);
const js = `(() => {const process={env:{NODE_ENV:"production"}}, modules={${[...modules].map(([id, code]) => `${JSON.stringify(id)}:function(module,exports,require){\n${code}\n}`).join(",\n")}}, cache={}; function require(id){if(cache[id])return cache[id].exports;const m=cache[id]={exports:{}};modules[id](m,m.exports,require);return m.exports;}
const React=require(${JSON.stringify(react)}), Client=require(${JSON.stringify(dom)});const Component=require(${JSON.stringify(improver)}).ListingImprover;
Client.createRoot(document.getElementById("app")).render(React.createElement(Component));})();`;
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
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  page.setDefaultTimeout(7000);
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const id = "MLB123456";
  const second = "MLB999998";
  const initialDescription = "Descrição registrada no anúncio do vendedor.";
  const staleDescription = "Descrição modificada no painel do Mercado Livre.";
  const manualDescription = "Minha atualização de descrição com embalagem conferida.";
  let currentDescription = initialDescription;
  let currentTitle = "Fitas florais, kit do vendedor";
  let listFail = true;
  let detailFail = true;
  let suggestions = 0;
  const writes = [];
  await page.route("**/api/**", async (route) => {
    const url = new URL(route.request().url());
    const target = url.searchParams.get("id");
    const respond = (json, status = 200) => route.fulfill({ status, json });
    if (url.pathname === "/api/ml/listing-quality") {
      if (!target) {
        if (listFail) { listFail = false; return respond({ error: "Lista temporariamente indisponível" }, 502); }
        return respond({ products: [
          { mlItemId: id, title: currentTitle, status: "active" },
          { mlItemId: second, title: "Outro anúncio", status: "paused" },
        ] });
      }
      if (detailFail) { detailFail = false; return respond({ error: "Falha temporária de leitura" }, 502); }
      return respond({
        item: { mlItemId: target, title: target === id ? currentTitle : "Outro anúncio", price: 31.9,
          availableQuantity: 2, status: target === id ? "active" : "paused", permalink: null, thumbnail: null,
          pictures: 4, description: target === id ? currentDescription : null, descriptionReadable: target === id,
          categoryName: "Flores de Tecido", attributes: [{ id: "BRAND", name: "Marca", value: "Marca realmente cadastrada" }] },
        diagnosis: { score: 67, checks: [], missingAttributes: [], titleMax: 60, competitorTerms: ["kit"] },
        ai: { configured: true, message: "" }, comparison: { date: "2026-12-09T00:00:00Z", source: null, items: [] },
        official: null, performance: { days: 30, unitsSold: 0, visits: 5, conversionPercent: 0 }, priceSuggestion: null,
      });
    }
    if (url.pathname === "/api/ml/listing-quality/suggest") {
      if (++suggestions === 2) return respond({ error: "IA temporariamente indisponível" }, 503);
      return respond({ title: "Kit de Fitas Florais para Artesanato", description: "Opção de descrição revisada com base na ficha do anúncio.", notes: [],
        evidence: { source: "MERCADO_LIVRE", checkedAt: "2026-12-09T00:00:00Z", confirmedAttributeCount: 1, descriptionStatus: "READ", keptCurrentDescription: false } });
    }
    if (url.pathname === "/api/ml/listing-quality/apply") {
      const body = route.request().postDataJSON();
      writes.push(body);
      if (body.field === "title") {
        assert.equal(body.expectedTitle, currentTitle);
        currentTitle = body.title;
      }
      if (body.field === "description") {
        if (body.expectedDescription !== currentDescription) return respond({ error: "A descrição mudou no Mercado Livre." }, 409);
        currentDescription = body.description;
      }
      return respond({ ok: true, field: body.field });
    }
    return respond({ error: "Fixture sem dados adicionais" }, 502);
  });

  await page.goto(base + "/melhorar-anuncio?item=" + id);
  await page.getByRole("button", { name: "Tentar carregar anúncios" }).click();
  await page.getByRole("button", { name: "Tentar ler novamente" }).click();
  await page.getByText("Ficha técnica lida do Mercado Livre (1)").click();
  await page.getByText("Marca realmente cadastrada").waitFor();
  await page.getByText("Ver descrição atual").click();
  await page.locator(".improve-read").getByText(initialDescription, { exact: true }).waitFor();

  const titleEditor = page.getByLabel("Título para editar");
  const descriptionEditor = page.getByLabel("Descrição para editar");
  await titleEditor.fill("Meu título original em edição");
  await descriptionEditor.fill(manualDescription);
  await page.getByRole("button", { name: "Sugerir melhorias com IA" }).click();
  await page.locator(".improve-proposal").getByText("Kit de Fitas Florais para Artesanato", { exact: true }).waitFor();
  assert.equal(await titleEditor.inputValue(), "Meu título original em edição");
  assert.equal(await descriptionEditor.inputValue(), manualDescription);
  assert.equal(writes.length, 0);

  await page.getByRole("button", { name: "Gerar novas sugestões" }).click();
  await page.getByText(/IA temporariamente indisponível/).waitFor();
  assert.equal(await descriptionEditor.inputValue(), manualDescription);
  await page.getByRole("button", { name: "Substituir título do editor" }).click();
  const titleSection = page.getByRole("region", { name: "Título", exact: true });
  await titleSection.getByRole("button", { name: "Revisar mudança de título" }).click();
  assert.equal(await titleSection.getByLabel("Título que será enviado").inputValue(), "Kit de Fitas Florais para Artesanato");
  assert.equal(writes.length, 0);
  await titleSection.getByRole("button", { name: "Continuar editando" }).click();
  assert.equal(writes.length, 0);
  await titleSection.getByRole("button", { name: "Revisar mudança de título" }).click();
  await titleSection.getByRole("button", { name: "Confirmar envio" }).click();
  await page.getByText("Título enviado ao Mercado Livre.").waitFor();
  assert.equal(await descriptionEditor.inputValue(), manualDescription);
  assert.equal(writes.length, 1);

  currentDescription = staleDescription;
  const descSection = page.getByRole("region", { name: "Descrição", exact: true });
  await descriptionEditor.fill("<b>" + manualDescription + "</b>");
  await descSection.getByRole("button", { name: "Revisar mudança de descrição" }).click();
  assert.equal(await descSection.getByLabel("Descrição que será enviada").inputValue(), manualDescription);
  await descSection.getByRole("button", { name: "Confirmar envio" }).click();
  await page.getByText("A descrição mudou no Mercado Livre.").waitFor();
  assert.equal(writes.at(-1).expectedDescription, initialDescription);
  assert.equal(writes.at(-1).description, manualDescription);

  await descSection.getByRole("button", { name: "Reler dados sem apagar minha edição" }).click();
  await descSection.getByText(/compare as versões antes de enviar/).waitFor();
  assert.equal(await descriptionEditor.inputValue(), "<b>" + manualDescription + "</b>");
  assert.equal(await descSection.getByRole("button", { name: "Revisar mudança de descrição" }).isDisabled(), true);
  await descSection.getByRole("button", { name: "Já comparei com o conteúdo atual" }).click();
  await descSection.getByRole("button", { name: "Revisar mudança de descrição" }).click();
  await descSection.getByRole("button", { name: "Confirmar envio" }).click();
  await page.getByText("Descrição enviada ao Mercado Livre.").waitFor();
  assert.equal(writes.at(-1).expectedDescription, staleDescription);
  assert.equal(writes.length, 3);

  for (const width of [320, 390, 1280]) {
    await page.setViewportSize({ width, height: 840 });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    if (artifacts) await page.locator(".improve-ai").screenshot({ path: resolve(artifacts, `melhorar-anuncio-${width}.png`) });
  }
  await page.getByLabel("Anúncio da sua conta").selectOption(second);
  await page.getByText(/Descrição atual indisponível/).waitFor();
  assert.equal(await descriptionEditor.count(), 0);
  assert.deepEqual(errors, []);
  console.log("Listing improver browser fixture passed.");
} finally {
  await browser.close();
  server.close();
}
