/** Browser regression for the real seller health component using synthetic API responses. */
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
const account = bundleFile(resolve(root, "components/account-health.tsx"));
const js = `(() => {const process={env:{NODE_ENV:"production"}}, modules={${[...modules].map(([id, code]) => `${JSON.stringify(id)}:function(module,exports,require){\n${code}\n}`).join(",\n")}}, cache={}; function require(id){if(cache[id])return cache[id].exports;const m=cache[id]={exports:{}};modules[id](m,m.exports,require);return m.exports;}
const React=require(${JSON.stringify(react)}), Client=require(${JSON.stringify(dom)}), AccountHealth=require(${JSON.stringify(account)}).AccountHealth;
Client.createRoot(document.getElementById("app")).render(React.createElement(AccountHealth));})();`;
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


const { evaluateAccountHealth } = await (await import("./load-ts.mjs")).loadTs("../lib/account-health.ts");
const errors = [];
try {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  page.on("pageerror", (error) => errors.push(error.message));
  const source = {
    level_id: "5_green", transactions: { period: "historic", ratings: { positive: 1, neutral: 0, negative: 0 } },
    metrics: {
      sales: { completed: 23, period: "365 days" },
      claims: { period: "365 days", rate: 0, value: 0 },
      cancellations: { period: "365 days", rate: 0, value: 0 },
      delayed_handling_time: { period: "365 days", rate: 0.006, value: 1 },
    },
  };
  let scenario = "data";
  let resolveListings;
  const listingDelay = new Promise((resolve) => { resolveListings = resolve; });
  await page.route("**/api/ml/account-health**", async (route) => {
    if (new URL(route.request().url()).searchParams.get("view") === "listings") {
      await listingDelay;
      return scenario === "data" ? route.fulfill({ status: 200, json: {
        listings: { of: 3, checked: 2, atRisk: [
          { mlItemId: "MLB0101", title: "Produto de teste com problema", color: "orange", score: 60, label: "Média", pausedByReputation: false, problems: 1 },
        ] },
      } }) : route.fulfill({ status: 503, json: { error: "Produto indisponível" } });
    }
    const health = evaluateAccountHealth(scenario === "data" ? source : {
      level_id: "5_green", metrics: { claims: { rate: 0, value: 0 } },
    });
    return route.fulfill({ status: 200, json: { health } });
  });
  await page.goto(base + "/");
  await page.getByRole("heading", { name: "Reputação da loja Verde" }).waitFor();
  await page.getByText("100% de avaliações positivas").waitFor();
  await page.getByText("Conferindo os anúncios…").waitFor();
  assert.equal(await page.getByText("0%", { exact: true }).count(), 2);
  assert.equal(await page.getByText("0,6%", { exact: true }).count(), 1);
  assert.ok(await page.getByRole("link", { name: "Conferir no Mercado Livre" }).getAttribute("href") === "https://vendedores.mercadolivre.com.br/reputacao#from=seller-menu");
  resolveListings();
  await page.getByText("Produto de teste com problema").waitFor();
  await page.getByRole("heading", { name: "Experiência de compra por anúncio" }).waitFor();
  assert.equal(await page.getByRole("heading", { name: "Reputação da loja Verde" }).count(), 1);
  assert.doesNotMatch(await page.locator("main").innerText(), /mais 1|Fora do verde|\d de \d+ vendas/);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  if (artifacts) await page.screenshot({ path: resolve(artifacts, "reputacao-oficial-mobile.png"), fullPage: true });

  scenario = "partial";
  await page.reload();
  await page.getByText("O percentual de avaliações positivas não veio nesta consulta.").waitFor();
  await page.getByText("Não consegui ler a experiência dos anúncios agora.").waitFor();
  assert.equal(await page.getByText("100% de avaliações positivas").count(), 0);
  assert.equal(await page.getByText("Taxa não informada", { exact: true }).count(), 2);
  assert.equal(await page.getByRole("heading", { name: "Reputação da loja Verde" }).count(), 1);
  assert.deepEqual(errors, []);
  console.log("ACCOUNT_REPUTATION_BROWSER_OK: oficial, parcial, relógios independentes e 390px.");
} finally {
  await browser.close();
  server.close();
}
