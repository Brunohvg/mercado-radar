/** Seller advertising dashboard: synthetic data, no live account mutations. */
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
const wizard = bundleFile(resolve(root, "components/advertising-dashboard.tsx"));
const orders = bundleFile(resolve(root, "components/live-orders.tsx"));
const js = `(() => {const process={env:{NODE_ENV:"production"}}, modules={${[...modules].map(([id, code]) => `${JSON.stringify(id)}:function(module,exports,require){\n${code}\n}`).join(",\n")}}, cache={}; function require(id){if(cache[id])return cache[id].exports;const m=cache[id]={exports:{}};modules[id](m,m.exports,require);return m.exports;}
const React=require(${JSON.stringify(react)}), Client=require(${JSON.stringify(dom)});const Component=location.pathname === "/pedidos" ? require(${JSON.stringify(orders)}).LiveOrders : require(${JSON.stringify(wizard)}).AdvertisingDashboard;
Client.createRoot(document.getElementById("app")).render(React.createElement(Component, { initialItem: new URLSearchParams(location.search).get("produto") || undefined }));})();`;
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
  for (const width of [320, 390, 1280]) {
    const page = await browser.newPage({ viewport: { width, height: 920 } });
    page.setDefaultTimeout(6500);
    const errors = [];
    const writes = [];
    page.on("pageerror", (error) => errors.push(error.message));
    const campaign = { id: "123", name: "Artesanato", status: "active", budget: 8, metricsConfirmed: true,
      metrics: { cost: 8, totalAmount: 40, acos: 20 } };
    const item = { id: "MLB10001", title: "Base para chaveiro 100 unidades", action: "Pausar e revisar",
      orders: 4, stock: 12, visits: 200, reason: "Gasto sem vendas atribuídas.", perUnit: 5 };
    await page.route("**/api/**", async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      if (request.method() !== "GET") writes.push(url.pathname);
      const days = Number(url.searchParams.get("days"));
      if (url.pathname.endsWith("/orders/live")) return route.fulfill({ json: {
        checkedAt: "2026-12-09T20:26:00Z", today: { orders: 1, units: 1, revenue: 31.9, profit: 6.54, profitOrders: 1, usualRevenueByNow: 5 },
        orders: [{ id: "1", at: "2026-12-09T20:15:00Z", status: "paid", statusLabel: "Pago", shipment: "Aguardando", total: 31.9, profit: 6.54, saleOrigin: null,
          items: [{ id: "MLB100003", title: "Kit 4 Fitas Florais Verde e Marrom", quantity: 1 }] }],
      } });
      if (url.pathname.endsWith("/recommendations")) return route.fulfill({ json: { checkedAt: "2026-12-09T09:00:00Z", items: [item, { id: "MLB100003", title: "Kit 4 Fitas Florais Verde e Marrom", action: "Aguardar dados", reason: "Sem gasto informado.", adsLookup: "item", adsEvidence: { spent: 0, directUnits: 0, indirectUnits: null } }] } });
      if (url.pathname.endsWith("/daily") && url.searchParams.get("campanha") === "123") {
        return route.fulfill({ json: { status: "partial", dateFrom: "2026-12-03", dateTo: "2026-12-09",
          points: [{ date: "2026-12-07", cost: 3, revenue: 14 }] } });
      }
      if (url.pathname.endsWith("/daily") && url.searchParams.has("campanha")) return route.fulfill({ status: 502, json: {} });
      if (url.pathname.endsWith("/daily")) return route.fulfill({ json: { status: "partial", dateFrom: days === 7 ? "2026-12-03" : "2026-11-10", dateTo: "2026-12-09", points: [{ date: "2026-12-05", cost: 0, revenue: 0 }, { date: "2026-12-07", cost: 8, revenue: 40 }] } });
      return route.fulfill({ json: { days, enabled: true, dataStatus: width === 320 ? "PARTIAL" : "OK",
        summary: { saleOrigins: { withoutAds: days === 7 ? 2 : 9, direct: 3, indirect: days === 7 ? null : 0 }, cost: days === 7 ? 12 : 55, total_amount: 76, profitCoveragePercent: 80, realizedProfitAfterAds: 35 },
        campaigns: [campaign, { ...campaign, id: "456", name: "Sem métricas", metricsConfirmed: false }],
        adGroups: [{ id: "987", status: "active", product: { mlItemId: item.id, title: item.title }, metrics: { cost: 6, totalAmount: 0, units: 0 }, margin: {} }],
      } });
    });
    await page.goto(base);
    await page.getByRole("heading", { name: "Como os anúncios evoluíram" }).waitFor();
    await page.getByText("Série parcial.", { exact: false }).waitFor();
    const openOrigins = () => page.getByText("Origem das vendas", { exact: true }).click();
    await openOrigins();
    await page.getByText("Sem Product Ads", { exact: true }).waitFor();
    assert.equal(await page.locator(".pub-origin-bar").count(), 1);
    assert.equal(await page.locator(".pub-origin-values dd").filter({ hasText: /^0$/ }).count(), 1);
    await page.getByRole("button", { name: "7 dias", exact: true }).click();
    await page.getByRole("region", { name: "Resumo de 7 dias" }).getByText(/R\$\s*12,00/).waitFor();
    await page.getByText("Não informado", { exact: true }).waitFor();
    assert.equal(await page.locator(".pub-origin-bar").count(), 0);
    assert.equal(await page.getByText("A apurar").count(), 1, "80% de cobertura não é lucro integral");
    await page.getByText("Ver valores por dia", { exact: true }).click();
    assert.ok(await page.getByRole("cell", { name: "Sem dado", exact: true }).count() > 0);
    assert.ok(await page.getByRole("cell", { name: /R\$\s*0,00/ }).count() > 0, "zero verdadeiro deve ser visível");
    const fit = async () => assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), true, "sem rolagem lateral em " + width);
    await fit();
    if (artifacts && width === 390) await page.screenshot({ path: artifacts + "/publicidade-390.png", fullPage: true });
    await page.getByRole("button", { name: "Campanhas", exact: true }).click();
    await page.getByRole("heading", { name: "Artesanato" }).waitFor();
    assert.equal(await page.getByText("20%", { exact: true }).count(), 1);
    const cards = page.getByRole("region", {name:"Suas campanhas"});
    const select = (name) => cards.getByRole("listitem").filter({has: page.getByRole("heading", {name,exact:true})});
    await select("Artesanato").getByRole("button", { name: "Ver gráficos da campanha" }).click();
    const specific = page.getByRole("region", { name: "Evolução da campanha: Artesanato" });
    await specific.getByText("Ver valores por dia", { exact: true }).click();
    assert.equal(await specific.getByRole("cell", { name: /R\$\s*14,00/ }).count(), 1);
    assert.equal(await specific.getByRole("cell", { name: /R\$\s*40,00/ }).count(), 0);
    await fit();
    await select("Sem métricas").getByRole("button", { name: "Ver gráficos da campanha" }).click();
    await page.getByText("Não foi possível confirmar os dados diários desta campanha.", { exact:false }).waitFor();
    assert.equal(await specific.count(), 0);
    await fit();
    await page.getByRole("button", { name: /O que fazer/ }).click();
    await page.getByText("As sugestões sempre usam", { exact: false }).waitFor();
    const pause = page.getByRole("button", { name: "Pausar anúncio pago" });
    if (width === 320) {
      assert.equal(await pause.count(), 0, "dados parciais nunca oferecem pausa");
      await page.getByText("Os dados de publicidade não estão completos", { exact: false }).waitFor();
    } else {
      await pause.click();
      await page.getByRole("button", { name: "Cancelar", exact: true }).click();
    }
    await fit();
    assert.deepEqual(errors, []);
    assert.deepEqual(writes, [], "nenhuma gravação foi feita");
    await page.goto(base + "/pedidos");
    await page.getByText(/Kit 4 Fitas Florais/).waitFor();
    assert.equal(await page.getByText("Origem não confirmada", { exact: true }).count(), 0);
    await page.getByText(/não informa a origem de cada pedido/).waitFor();
    assert.equal(await page.getByText("Lucro antes de Ads", { exact: true }).count(), 1);
    await fit();
    await page.getByRole("link", { name: /Ver Ads de Kit 4 Fitas Florais/ }).click();
    assert.equal(new URL(page.url()).searchParams.get("produto"), "MLB100003");
    const context = page.getByRole("region", { name: "Publicidade deste produto" });
    await context.getByText(/R\$\s*0,00/).waitFor();
    await context.getByText("Não informado", { exact: true }).waitFor();
    await context.getByText(/são do anúncio, não do pedido/).waitFor();
    assert.equal(await page.getByRole("searchbox", { name: "Buscar produto" }).inputValue(), "MLB100003");
    await fit();
    assert.deepEqual(errors, []);
    await page.close();
  }
  console.log("Publicidade: visão geral, campanhas, decisões, série parcial e cancelamento em 320/390/1280px");
} finally {
  await browser.close();
  server.close();
}
