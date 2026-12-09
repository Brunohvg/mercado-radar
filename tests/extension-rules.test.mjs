import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";
import { loadExtensionPackage } from "../lib/extension-package.mjs";
import { loadTs } from "./load-ts.mjs";
const estimates = await loadTs("../lib/market-estimates.ts");
const comparison = await loadTs("../lib/market-comparison.ts");
const permissions = await loadTs("../lib/ml-capabilities.ts");
const sandbox = {
  location: {
    href: "https://www.mercadolivre.com.br/produto/up/MLBU5074600649",
  },
  URL,
  URLSearchParams,
  setTimeout,
  clearTimeout,
};
vm.createContext(sandbox);
vm.runInContext(
  await readFile(new URL("../extension/selectors.js", import.meta.url), "utf8"),
  sandbox,
);
vm.runInContext(
  await readFile(
    new URL("../extension/panel-model.js", import.meta.url),
    "utf8",
  ),
  sandbox,
);
const S = sandbox.RadarSelectors,
  M = sandbox.RadarPanelModel;
vm.runInContext(
  await readFile(
    new URL("../extension/market-model.js", import.meta.url),
    "utf8",
  ),
  sandbox,
);
vm.runInContext(
  await readFile(
    new URL("../extension/product-analysis.js", import.meta.url),
    "utf8",
  ),
  sandbox,
);
const A = sandbox.RadarProductAnalysis;
test("modo público calcula lucro apenas com tarifas e frete manuais explicitamente informados", () => {
  const input = {
    salePrice: 100,
    supplierPrice: 20,
    kitQuantity: 2,
    discountPercent: 0,
    taxPercent: 5,
    operatingCost: 3,
    targetMarginPercent: 20,
    targetRoiPercent: 30,
    shippingCost: 12,
    manualFees: { commissionPercent: 10, fixedFee: 5 },
  };
  const response = M.manualProfitability(input);
  assert.equal(response.feeSource, "MANUAL");
  assert.equal(response.shippingSource, "MANUAL_ESTIMATE");
  assert.equal(response.shippingKnown, false);
  assert.equal(response.shippingEstimated, false);
  assert.equal(response.fees.saleFeeAmount, 15);
  assert.equal(response.result.profit, 25);
  assert.equal(response.result.marginPercent, 25);
  assert.equal(response.result.purchaseCost, 40);
  assert.equal(response.result.commissionAmount, 10);
  assert.ok(response.result.minimumSuggestedPrice > 0);
  assert.match(response.note, /sem login/);
  assert.throws(() => M.manualProfitability({ ...input, shippingCost: undefined }), /frete válidos/);
  assert.throws(() => M.manualProfitability({ ...input, manualFees: undefined }), /frete válidos/);
  const free = M.manualProfitability({ ...input, shippingCost: 0 });
  assert.equal(free.result.profit, 37);
  const withAds = M.manualProfitability({
    ...input, advertising: { roasTarget: 5, attributedSalesPercent: 100 },
  });
  assert.equal(withAds.adsSimulation.costPerSale, 20);
  assert.equal(withAds.adsSimulation.profitAfterAds, 5);
});

test("modo público não exige login e não envia operações privadas ao servidor", async () => {
  const panel = await readFile(new URL("../extension/sidepanel.js", import.meta.url), "utf8");
  const page = await readFile(new URL("../extension/product-analysis.js", import.meta.url), "utf8");
  assert.match(panel, /Modo público · sem login/);
  assert.match(panel, /M\.manualProfitability\(payload\)/);
  assert.match(panel, /guest \|\| r\.minimumSuggestedPrice == null/);
  assert.match(panel, /\$\("connectionCard"\)\.open = false/);
  assert.match(page, /state\.status = "public"/);
  assert.match(page, /form\.hidden = !s\.auth\?\.authenticated/);
});

test("instalador inclui os scripts executados pelo manifest e pelo painel", async () => {
  const paths = new Set((await loadExtensionPackage()).files.map((file) => file.name));
  const manifest = JSON.parse(
    await readFile(
      new URL("../extension/manifest.json", import.meta.url),
      "utf8",
    ),
  );
  const panel = await readFile(
    new URL("../extension/sidepanel.html", import.meta.url),
    "utf8",
  );
  const scripts = [
    ...manifest.content_scripts.flatMap((entry) => entry.js),
    ...[...panel.matchAll(/<script src="([^"]+)"/g)].map((match) => match[1]),
  ];
  for (const file of scripts)
    assert.ok(
      paths.has(file),
      `${file} ausente do instalador`,
    );
});
test("beta e versão de extensão são iguais no Chrome, painel e instalador", async () => {
  const read = (path) => readFile(new URL(path, import.meta.url), "utf8");
  const development = JSON.parse(await read("../extension/manifest.json"));
  const production = JSON.parse(await read("../extension/manifest.prod.json"));
  const panel = await read("../extension/sidepanel.html");
  const injected = await read("../extension/content.js");
  const installPage = await read("../app/extensao/page.tsx");
  assert.equal(production.version, development.version);
  assert.ok(panel.includes("Inteligência para revender · " + development.version));
  assert.ok(injected.includes("Vidalys Radar · " + development.version));
  assert.match(installPage, /Beta \{manifest.version\}/);
});
test("instalador da homologação serve os próprios arquivos e Docker inclui extensão", async () => {
  const docker = await readFile(new URL("../Dockerfile", import.meta.url), "utf8");
  const cmd = await readFile(new URL("../app/api/extension/dev-installer-cmd/route.ts", import.meta.url), "utf8");
  assert.match(docker, /\/app\/extension \.\/extension/);
  assert.match(cmd, /getInstallerOrigin\(request\)/);
  assert.match(cmd, /ErrorActionPreference.*Stop/);
  assert.match(cmd, /Test-Path -LiteralPath \$ps1/);
  assert.match(cmd, /finally.*Remove-Item -LiteralPath \$ps1/);
  assert.doesNotMatch(cmd, /set \\"URL=https:\/\/radar\.optarys\.com\.br/);
  const installer = await readFile(new URL("../app/api/extension/dev-installer/route.ts", import.meta.url), "utf8");
  assert.match(installer, /ExtensionBeta/);
  assert.match(installer, /loadExtensionPackage\(\{ origin \}\)/);
});
const measured = (rate, method = "HISTORICO", isOwn = false) => ({
  isOwn,
  estimate: { method, windowDays: 30, salesPerDay: { value: rate } },
});

test("demanda usa janela medida; faixas alta, média e baixa são explícitas", () => {
  for (const [rate, expected] of [
    [0, "BAIXA"],
    [0.69, "BAIXA"],
    [0.7, "MEDIA"],
    [3, "ALTA"],
    [10, "EXCELENTE"],
  ])
    assert.equal(A.demand(measured(rate)).level, expected);
  assert.equal(A.demand(measured(5, "OFICIAL", true)).level, "ALTA");
  assert.equal(A.demand(measured(5, "OFICIAL", false)).level, null);
  assert.equal(A.demand(measured(5, "PAGINA")).level, null);
  assert.equal(A.demand(null).level, null);
  const lifetime = measured(5, "VIDA");
  lifetime.estimate.ageDays = { value: 200, source: "API" };
  lifetime.estimate.sold = { exact: true };
  assert.match(A.demand(lifetime).title, /histórica/);
});
test("oportunidade separa alta demanda, margem ruim e dados insuficientes", () => {
  const good = { profit: 20, marginPercent: 25, verdict: "GOOD" };
  assert.equal(A.opportunity(measured(4), good).title, "Boa oportunidade");
  assert.equal(
    A.opportunity(measured(4), { ...good, profit: -1, verdict: "BAD" }).title,
    "Ruim para este custo",
  );
  assert.match(A.opportunity(measured(0.1), good).title, /pouco giro/);
  assert.match(A.opportunity(null, good).title, /demanda a confirmar/);
  assert.notEqual(A.opportunity(measured(4), null).title, "Boa oportunidade");
});
test("card aproveita o acumulado e o preço da página sem inventar faturamento histórico ou demanda diária", () => {
  const obs = {
    id: "MLB1234567890",
    price: 17.88,
    soldLower: 100,
    soldHasPlus: true,
  };
  const card = A.cardMetrics(obs, null);
  assert.equal(card.signal.text, "Média");
  assert.equal(card.label, "receita de referência");
  assert.equal(card.amount, "≥ R$ 1,7 mil");
  assert.match(card.detail, /vendas passadas e o período não são conhecidos/);
  assert.equal(A.demand(null).level, null);
  const changedPrice = A.cardMetrics({ ...obs, price: 20 }, null);
  assert.equal(changedPrice.amount, "≥ R$ 2 mil");
  assert.equal(
    A.cardMetrics({ ...obs, soldHasPlus: false }, null).amount,
    "R$ 1,8 mil",
  );
});
test("conclusão exige custos para viabilidade e considera perda após Ads", () => {
  const obs = { id: "MLB1234567890", soldLower: 100, soldHasPlus: true };
  const good = {
    profit: 25,
    marginPercent: 25,
    verdict: "GOOD",
    purchaseCost: 40,
    operatingCost: 0,
  };
  assert.equal(A.decision(obs, null, null).title, "Potencial moderado");
  assert.equal(
    A.decision(obs, null, good).title,
    "Margem boa · confirme o giro",
  );
  assert.equal(A.decision(obs, measured(4), good).title, "Boa oportunidade");
  assert.equal(A.decision(obs, measured(0.1), good).tone, "warn");
  const afterAds = A.decision(obs, measured(4), good, {
    profitAfterAds: -2,
    marginAfterAdsPercent: -2,
  });
  assert.equal(afterAds.title, "Não compensa neste custo");
  assert.match(afterAds.reason, /2,00.*após Ads/);
  assert.equal(
    A.decision(obs, measured(4), good, {
      profitAfterAds: 12,
      marginAfterAdsPercent: 12,
    }).tone,
    "warn",
  );
});
test("card diferencia zero explícito, dado ausente e avaliações sem quantidade vendida", () => {
  const obs = { id: "MLB1234567890", price: 17.88, reviews: 100 };
  assert.equal(A.cardMetrics(obs, null).kind, "missing");
  assert.equal(A.cardMetrics({ ...obs, soldLower: 0 }, null).amount, "R$ 0,00");
  assert.equal(
    A.cardMetrics({ ...obs, price: null, soldLower: 100 }, null).amount,
    "—",
  );
  for (const soldLower of [NaN, Infinity, -1, "100", 1.5])
    assert.equal(A.cardMetrics({ ...obs, soldLower }, null).kind, "missing");
  const best = A.cardMetrics({ ...obs, bestSellerLabel: "Mais vendido" }, null);
  assert.equal(best.signal.text, "Mais vendido");
  assert.equal(best.kind, "missing");
});
test("ritmo de uma referência não preenche outra e projeção diária acompanha o preço atual", () => {
  const obs = {
    id: "MLB1234567890",
    price: 20,
    soldLower: 100,
    soldHasPlus: true,
  };
  const insight = { ...measured(4), id: obs.id, price: 10 };
  assert.equal(A.cardMetrics(obs, insight).amount, "R$ 80,00");
  assert.equal(A.cardMetrics(obs, insight).kind, "daily");
  assert.equal(
    A.cardMetrics(obs, { ...insight, id: "MLB9999999999" }).kind,
    "reference",
  );
  assert.equal(
    A.cardMetrics(obs, { ...insight, ...measured(4, "OFICIAL", false) }).kind,
    "reference",
  );
});
test("repasse não esconde frete ausente nem chama saldo antes da compra de lucro", () => {
  const quote = {
    fees: { commissionAmount: 12, fixedFee: 4, shippingCost: null },
    shippingKnown: false,
  };
  assert.equal(A.receipt(quote, 100).value, 84);
  assert.match(A.receipt(quote, 100).label, /antes do frete/);
  quote.shippingKnown = true;
  quote.fees.shippingCost = 0;
  assert.equal(A.receipt(quote, 100).shippingKnown, true);
  quote.fees.shippingCost = 10;
  assert.equal(A.receipt(quote, 100).value, 74);
  assert.equal(A.receipt({}, 100), null);
  const estimated = {
    shippingEstimated: true,
    shippingSource: "MERCADO_LIVRE_PACKAGE_ESTIMATE",
    fees: { commissionAmount: 12, fixedFee: 4, shippingCost: 10 },
  };
  assert.equal(A.receipt(estimated, 100).value, 74);
  assert.match(A.receipt(estimated, 100).label, /estimado/);
  assert.equal(A.receipt(estimated, 100).shippingKnown, false);
  estimated.shippingEstimated = false;
  estimated.shippingSource = "MANUAL_ESTIMATE";
  assert.match(A.receipt(estimated, 100).label, /informado/);
});
test("métricas diferenciam visitas medidas, ofertas parciais e dados ausentes", () => {
  const result = A.marketMetrics({
    insight: measured(4.6),
    analytics: {
      catalog: {
        offersObserved: 5,
        totalReported: 52,
        fullOffersObserved: 2,
        visitsSample: {
          perDay: 76,
          offersMeasured: 3,
          days: 30,
          fullVisitSharePercent: 55,
        },
      },
    },
  });
  assert.equal(result[0].value, "76");
  assert.match(result[0].detail, /não visitantes únicos/);
  assert.equal(result[1].value, "4,6");
  assert.equal(result[2].value, "52");
  assert.match(result[2].detail, /5 ofertas carregadas/);
  assert.equal(result[3].value, "55%");
  const empty = A.marketMetrics({});
  assert.equal(empty[0].value, "Sem acesso");
  assert.equal(empty[1].value, "Sem período");
  assert.equal(empty[3].value, "Sem acesso");
});
test("resposta de produto anterior não sobrescreve anúncio novo nem aplica custo de terceiro", async () => {
  let finishOld, began;
  const started = new Promise((resolve) => {
    began = resolve;
  });
  const ctrl = A.createController({
    changed() {},
    preferences: async () => ({ radarTaxPercent: 0 }),
    send: async (m) => {
      if (m.type === "RADAR_AUTH_STATUS")
        return { authenticated: true, extensionProtocol: 2 };
      if (m.path.startsWith("/api/extension/item?")) {
        if (m.path.includes("MLBU11111111")) {
          began();
          return new Promise((resolve) => {
            finishOld = resolve;
          });
        }
        return {
          ok: true,
          body: {
            item: { id: "MLB22222222", isOwn: false },
            savedCost: { supplierPrice: 999, discountPercent: 0 },
          },
        };
      }
      return {
        ok: true,
        body: {
          items: [],
          competitors: [],
          fees: {
            commissionAmount: 1,
            commissionPercent: 12,
            fixedFee: 4,
            shippingCost: null,
          },
        },
      };
    },
  });
  const first = ctrl.load({
    id: "MLBU11111111",
    title: "Produto A",
    price: 10,
  });
  await started;
  await ctrl.load({ id: "MLBU22222222", title: "Produto B", price: 20 });
  finishOld({
    ok: true,
    body: {
      item: { id: "MLB11111111", isOwn: true },
      savedCost: { supplierPrice: 5, discountPercent: 0 },
    },
  });
  await first;
  assert.equal(ctrl.state.obs.id, "MLBU22222222");
  assert.equal(ctrl.state.item.id, "MLB22222222");
  assert.equal(ctrl.state.fields.cost, "");
  ctrl.clear();
});

test("UP, catálogo e anúncio são referências distintas", () => {
  assert.equal(
    S.idsFromHref("https://www.mercadolivre.com.br/fio/up/MLBU5074600649")
      .userProductId,
    "MLBU5074600649",
  );
  assert.equal(
    S.idsFromHref("https://www.mercadolivre.com.br/fio/p/MLB12345678").itemId,
    null,
  );
  assert.equal(
    S.idsFromHref(
      "https://www.mercadolivre.com.br/fio/p/MLB12345678?pdp_filters=item_id%3AMLB1234567890",
    ).itemId,
    "MLB1234567890",
  );
  assert.equal(
    S.idsFromHref("https://produto.mercadolivre.com.br/MLB-1234567890-fio-_JM")
      .itemId,
    "MLB1234567890",
  );
  assert.equal(S.currentReference(), "MLBU5074600649");
});
test("faixa pública não recebe teto inventado", () => {
  assert.deepEqual(estimates.soldRangeFromLabel(25, true), {
    lower: 25,
    upper: null,
  });
  assert.deepEqual(estimates.soldRangeFromLabel(25, false), {
    lower: 25,
    upper: 25,
  });
});
test("avaliações, acumulado e ID não viram vendas ou visitas privadas", () => {
  const estimate = estimates.estimateItem({
    price: 17.9,
    age: { days: 15, source: "ID_ESTIMADO" },
    now: new Date("2026-10-16"),
    observations: [
      { at: new Date("2026-10-01"), soldLower: 25, reviews: 1 },
      { at: new Date("2026-10-16"), soldLower: 25, reviews: 4 },
    ],
  });
  assert.equal(estimate.salesPerDay.value, null);
  assert.equal(estimate.visitsPerDay.value, null);
  assert.equal(estimate.revenuePerDay.value, null);
  assert.equal(estimate.ageDays.value, null);
  assert.equal(estimates.demandFrom(estimate), null);
  assert.equal(estimates.marketScore({ estimate }), null);
});
test("pedidos oficiais sem visitas não recebem conversão fictícia de tráfego", () => {
  const e = estimates.estimateItem({
    price: 100,
    age: null,
    observations: [],
    official: { unitsInWindow: 30, windowDays: 30 },
  });
  assert.equal(e.method, "OFICIAL");
  assert.equal(e.salesPerDay.value, 1);
  assert.equal(e.visitsPerDay.value, null);
});
test("histórico usa contador exato e uma janela datada", () => {
  const e = estimates.estimateItem({
    price: 20,
    age: null,
    now: new Date("2026-10-16"),
    observations: [
      { at: new Date("2026-10-01"), soldExact: 100 },
      { at: new Date("2026-10-16"), soldExact: 130 },
    ],
  });
  assert.equal(e.method, "HISTORICO");
  assert.equal(e.salesPerDay.value, 2);
  assert.equal(e.windowDays, 15);
  assert.equal(e.visitsPerDay.value, null);
});
test("queda de contador não é venda negativa nem velocidade confirmada", () => {
  const e = estimates.estimateItem({
    price: 20,
    age: null,
    now: new Date("2026-10-16"),
    observations: [
      { at: new Date("2026-10-01"), soldExact: 130 },
      { at: new Date("2026-10-16"), soldExact: 100 },
    ],
  });
  assert.equal(e.salesPerDay.value, null);
});
test("comparação rejeita quantidade e medida diferentes", () => {
  assert.equal(comparison.comparableTitle("Ilhós 54 Baxmann grafite 1.000 unidades", "Ilhós 54 Baxmann grafite 1000 unidades").accepted, true);
  assert.equal(comparison.comparableTitle("Ilhós 54 Baxmann grafite 1.000 unidades", "Ilhós 54 Baxmann grafite 100 unidades").accepted, false);
  assert.equal(
    comparison.comparableTitle(
      "Kit 1000 Ilhós Baxmann Nº54",
      "Kit 100 Ilhós Baxmann Nº54",
    ).accepted,
    false,
  );
  assert.equal(
    comparison.comparableTitle(
      "Fio encerado 165 metros 2mm",
      "Fio encerado 165m 2mm preto",
    ).accepted,
    true,
  );
  assert.equal(
    comparison.comparableTitle("Fio encerado 165m 2mm", "Fio encerado 165m 1mm")
      .accepted,
    false,
  );
  assert.equal(
    comparison.comparableTitle(
      "Kit tinta tecido Acrilex",
      "Tinta tecido Acrilex",
    ).accepted,
    false,
  );
});
test("faixa de preço exige três candidatos e preserva mediana", () => {
  assert.equal(comparison.priceSample([10, 20], 15), null);
  assert.equal(M.sample([10, 20], 15), null);
  assert.equal(comparison.priceSample([20, 10, 30], 25).median, 20);
  assert.equal(M.sample([20, 10, 30], 25).gap, 25);
});
test("valores brasileiros, zero explícito e ausência são distintos", () => {
  for (const [raw, expected] of [
    ["10,90", 10.9],
    ["1.234,56", 1234.56],
    ["0", 0],
    ["", null],
    ["-1", null],
    ["Infinity", null],
    ["12,345", null],
  ])
    assert.equal(M.money(raw), expected, raw);
});
test("403 não vira exigência automática de reconexão ou grant garantido", () => {
  assert.equal(permissions.capabilityState(403), "RESTRICTED");
  assert.equal(permissions.capabilityState(401), "RECONNECT");
  assert.equal(permissions.capabilityState(0, false), "NOT_TESTED");
  assert.equal(permissions.capabilityState(429), "RATE_LIMITED");
  assert.match(
    permissions.capabilityGuidance("RESTRICTED", true),
    /Reconectar não garante/,
  );
});

const backgroundSource = await readFile(
  new URL("../extension/background.js", import.meta.url),
  "utf8",
);
async function backgroundHarness() {
  let listener, externalListener,
    activeId = 1;
  const opened = [],
    sessionWrites = [],
    contexts = new Map([
      [1, { title: "A" }],
      [2, { title: "B" }],
    ]);
  const local = {},
    sync = {},
    session = {},
    removed = [],
    fetches = [];
  const scope = {
    URL,
    Uint8Array,
    TextEncoder,
    crypto: globalThis.crypto,
    btoa,
    AbortSignal,
    setTimeout,
    clearTimeout,
    fetch: async (...args) => {
      fetches.push(args);
      return new Response("{}", {
        status: 500,
        headers: { "content-type": "application/json" },
      });
    },
    chrome: {
      identity: {
        getRedirectURL: () => "https://" + "a".repeat(32) + ".chromiumapp.org/radar-auth",
      },
      runtime: {
        id: "a".repeat(32),
        onInstalled: { addListener() {} },
        onMessageExternal: { addListener(fn) { externalListener = fn; } },

        onMessage: {
          addListener(fn) {
            listener = fn;
          },
        },
      },
      sidePanel: {
        setPanelBehavior: async () => {},
        open: async (value) => {
          opened.push(value);
        },
      },
      tabs: {
        create: async ({ url }) => { opened.push({ url }); },
        query: async () => [{ id: activeId }],
        sendMessage: async (id) => {
          if (!contexts.has(id)) throw new Error("No content adapter");
          return contexts.get(id);
        },
        onRemoved: { addListener() {} },
      },
      storage: {
        sync: {
          get: async () => sync,
          set: async (value) => Object.assign(sync, value),
          remove: async (keys) => { for (const key of keys) delete sync[key]; },
        },
        local: {
          get: async () => local,
          set: async (value) => Object.assign(local, value),
          remove: async (keys) => {
            removed.push(...keys);
            for (const k of keys) delete local[k];
          },
        },
        session: {
          get: async () => session,
          set: async (value) => { sessionWrites.push(value); Object.assign(session, value); },
          remove: async (keys) => { for (const k of typeof keys === "string" ? [keys] : keys) delete session[k]; },
        },
      },
    },
  };
  vm.createContext(scope);
  vm.runInContext(backgroundSource, scope);
  return {
    scope,
    opened,
    sessionWrites,
    session,
    external: (message, sender) => new Promise(resolve => externalListener(message, sender, resolve)),
    local,
    sync,
    removed,
    fetches,
    activate: (id) => {
      activeId = id;
    },
    call: (message, sender = { id: "a".repeat(32) }) =>
      new Promise((resolve) => listener(message, sender, resolve)),
    listener: (...args) => listener(...args),
  };
}
test("background uses the active tab and never falls back to another tab's product", async () => {
  const h = await backgroundHarness();
  assert.equal((await h.call({ type: "RADAR_CONTEXT_GET" })).title, "A");
  h.activate(2);
  assert.equal((await h.call({ type: "RADAR_CONTEXT_GET" })).title, "B");
  h.activate(3);
  assert.equal(await h.call({ type: "RADAR_CONTEXT_GET" }), null);
});
test("native panel opening stays in the user gesture and page messages are origin scoped", async () => {
  const h = await backgroundHarness();
  const result = h.call(
    { type: "RADAR_OPEN_PANEL" },
    {
      id: "a".repeat(32),
      tab: { id: 1 },
      url: "https://www.mercadolivre.com.br/fio/up/MLBU5074600649",
    },
  );
  assert.equal(h.opened.length, 1);
  assert.equal((await result).ok, true);
  assert.equal(h.sessionWrites[0].radarPanelIntent.tabId, 1);
  assert.equal(h.sessionWrites[0].radarPanelIntent.tab, "summary");
  h.sessionWrites.length = 0;
  assert.equal(
    (
      await h.call(
        { type: "RADAR_CONTEXT_UPDATE", context: { title: "bad" } },
        { id: "a".repeat(32), tab: { id: 1 }, url: "https://other.test/" },
      )
    ).ok,
    false,
  );
  assert.equal(h.sessionWrites.length, 0);
  const r = await h.call({
    type: "RADAR_FETCH",
    path: "/api/workspace/clients",
    method: "POST",
  });
  assert.equal(r.ok, false);
  assert.equal(h.fetches.length, 0);
});
test("transient auth failure does not delete a refresh token", async () => {
  const h = await backgroundHarness();
  Object.assign(h.local, {
    radarAuthOrigin: "https://radar.optarys.com.br",
    radarRefreshToken: "refresh-still-valid",
    radarAccessTokenExpiresAt: 0,
  });
  await h.call({ type: "RADAR_AUTH_STATUS" });
  assert.equal(h.local.radarRefreshToken, "refresh-still-valid");
  assert.equal(h.removed.length, 0);
});
test("stale server override cannot redirect tokens and legacy tokens without origin are discarded", async () => {
  for (const origin of ["https://radar.optarys.com.br", undefined]) {
    const h = await backgroundHarness();
    h.sync.radarApiBase = "http://localhost:3000";
    Object.assign(h.local, {
      radarAuthOrigin: origin,
      radarRefreshToken: "prod-token",
      radarAccessToken: "prod-access",
      radarAccessTokenExpiresAt: Date.now() + 999999,
    });
    const result = await h.call({ type: "RADAR_AUTH_STATUS" });
    assert.equal(result.authenticated, false);
    assert.ok(h.fetches.every(([url]) => String(url).startsWith("https://radar.optarys.com.br/")));
    if (!origin) {
      assert.equal(h.fetches.length, 0);
      assert.equal(h.local.radarAccessToken, undefined);
    } else {
      assert.equal(h.fetches.length, 1);
    }
  }
});

test("vinculação abre aba oficial e nunca chama a janela OAuth do Chrome", async () => {
  const h = await backgroundHarness();
  const response = await h.call({ type: "RADAR_AUTH_LOGIN" });
  assert.equal(response.pending, true, JSON.stringify(response));
  const opened = h.opened[0].url;
  const page = new URL(opened);
  assert.equal(page.origin, "https://radar.optarys.com.br");
  assert.equal(page.pathname, "/extensao/conectar");
  assert.equal(page.searchParams.get("extension_id"), "a".repeat(32));
  assert.equal(page.searchParams.get("redirect_uri"), "https://" + "a".repeat(32) + ".chromiumapp.org/radar-auth");
  assert.ok(h.session.radarPendingLink.verifier.length >= 43);
  assert.ok(!backgroundSource.includes("launchWebAuthFlow("));
});

test("vinculação externa bloqueia origem errada e código não solicitado", async () => {
  const h = await backgroundHarness();
  const login = await h.call({ type: "RADAR_AUTH_LOGIN" });
  assert.equal(login.pending, true, JSON.stringify(login));
  const p = h.session.radarPendingLink;
  const attempt = { type: "RADAR_BROWSER_LINK", state: p.state, redirectUri: p.redirectUri, code: "Z".repeat(48) };
  const badOrigin = await h.external(attempt, { url: "https://evil.example/extensao/conectar" });
  assert.equal(badOrigin.ok, false);
  assert.equal(h.fetches.length, 0);
  const badState = await h.external({ ...attempt, state: "wrong" }, { url: "https://radar.optarys.com.br/extensao/conectar" });
  assert.equal(badState.ok, false);
  assert.equal(h.fetches.length, 0);
  const realAttempt = await h.external(attempt, { url: "https://radar.optarys.com.br/extensao/conectar" });
  assert.equal(realAttempt.ok, false); // Mocked API intentionally returns HTTP 500.
  assert.equal(h.fetches.length, 1);
  assert.equal(h.session.radarPendingLink, undefined);
  const replay = await h.external(attempt, { url: "https://radar.optarys.com.br/extensao/conectar" });
  assert.equal(replay.ok, false);
  assert.equal(h.fetches.length, 1);
});

test("manifestos e instaladores autorizam somente o site Radar para vinculação", async () => {
  const dev = JSON.parse(await readFile(new URL("../extension/manifest.json", import.meta.url), "utf8"));
  const prod = JSON.parse(await readFile(new URL("../extension/manifest.prod.json", import.meta.url), "utf8"));
  assert.deepEqual(dev.externally_connectable, { matches: ["https://radar.optarys.com.br/*"] });
  assert.deepEqual(prod.externally_connectable, { matches: ["https://radar.optarys.com.br/*"] });
  for (const installer of ["linux-installer", "dev-installer"]) {
    const src = await readFile(new URL("../app/api/extension/" + installer + "/route.ts", import.meta.url), "utf8");
    assert.ok(src.includes("loadExtensionPackage({ origin })"));
  }
});

test("o painel pode consultar compatibilidade do vendedor mas não possui rota de publicação", async () => {
  const h = await backgroundHarness();
  Object.assign(h.local, {
    radarAuthOrigin: "https://radar.optarys.com.br",
    radarAccessToken: "trusted-test-token",
    radarAccessTokenExpiresAt: Date.now() + 999999,
  });
  const check = await h.call({ type: "RADAR_FETCH", path: "/api/extension/publication-capabilities", method: "GET" });
  assert.equal(check.status, 500); // Mock reached the authorized backend URL.
  assert.equal(h.fetches.length, 1);
  assert.ok(String(h.fetches[0][0]).endsWith("/api/extension/publication-capabilities"));
  const publish = await h.call({ type: "RADAR_FETCH", path: "/api/listing-drafts/publication", method: "POST" });
  assert.equal(publish.ok, false);
  assert.equal(h.fetches.length, 1);
});


test("instalador usa domínio público do proxy, rejeita bind interno e preserva ambiente", async () => {
  const { getInstallerOrigin } = await loadTs("../lib/public-url.ts");
  const before = process.env.NEXT_PUBLIC_APP_URL;
  try {
    delete process.env.NEXT_PUBLIC_APP_URL;
    const proxied = new Request("https://0.0.0.0:3000/api/extension/dev-installer-cmd", {
      headers: { "x-forwarded-host": "radar.optarys.com.br", "x-forwarded-proto": "https" },
    });
    assert.equal(getInstallerOrigin(proxied), "https://radar.optarys.com.br");
    assert.equal(getInstallerOrigin(new Request("https://0.0.0.0:3000/api/extension/dev-installer-cmd")), null);
    assert.equal(getInstallerOrigin(new Request("https://0.0.0.0:3000/api/extension/dev-installer-cmd", {
      headers: { host: "radar.optarys.com.br" },
    })), "https://radar.optarys.com.br");
    process.env.NEXT_PUBLIC_APP_URL = "https://radar-homolog.example.com/";
    assert.equal(getInstallerOrigin(proxied), "https://radar-homolog.example.com");
    process.env.NEXT_PUBLIC_APP_URL = "http://127.0.0.1:3319";
    assert.equal(getInstallerOrigin(proxied), "http://127.0.0.1:3319");
    process.env.NEXT_PUBLIC_APP_URL = "https://0.0.0.0:3000";
    assert.equal(getInstallerOrigin(proxied), null);
    process.env.NEXT_PUBLIC_APP_URL = "https://user:password@radar.optarys.com.br";
    assert.equal(getInstallerOrigin(proxied), null);
  } finally {
    if (before === undefined) delete process.env.NEXT_PUBLIC_APP_URL;
    else process.env.NEXT_PUBLIC_APP_URL = before;
  }
});

test("logout clears workspace data offline without silently reconnecting", async () => {
  const h = await backgroundHarness();
  Object.assign(h.local, {
    radarAuthOrigin: "https://radar.optarys.com.br",
    radarAccessToken: "expired", radarAccessTokenExpiresAt: 1, radarRefreshToken: "refresh",
  });
  Object.assign(h.session, { radarPendingLink: {}, radarPanelIntent: {}, radarComparisonTarget: {} });
  Object.assign(h.sync, {
    radarTargetMarginPercent: 20, radarTargetRoiPercent: 30, radarInlineEnabled: true,
    radarPreferencesWorkspace: "previous",
  });
  h.scope.fetch = async () => { throw new Error("offline"); };
  const result = await h.call({ type: "RADAR_AUTH_LOGOUT" });
  assert.equal(result.authenticated, false);
  assert.equal(result.revokedRemotely, false);
  assert.deepEqual(h.local, {});
  assert.deepEqual(h.session, {});
  assert.deepEqual(h.sync, { radarInlineEnabled: true });
  assert.equal((await h.call({ type: "RADAR_AUTH_STATUS" })).authenticated, false);
});

test("a refresh started before logout cannot restore cleared credentials", async () => {
  const h = await backgroundHarness();
  Object.assign(h.local, {
    radarAuthOrigin: "https://radar.optarys.com.br",
    radarAccessToken: "expired", radarAccessTokenExpiresAt: 1, radarRefreshToken: "refresh",
  });
  let finishFetch, started;
  const ready = new Promise((resolve) => { started = resolve; });
  h.scope.fetch = () => new Promise((resolve) => { finishFetch = resolve; started(); });
  const pendingStatus = h.call({ type: "RADAR_AUTH_STATUS" });
  await ready;
  const logout = await h.call({ type: "RADAR_AUTH_LOGOUT" });
  assert.equal(logout.authenticated, false);
  finishFetch(new Response(JSON.stringify({ access_token: "rotated", expires_in: 600, refresh_token: "rotated-refresh" })));
  assert.equal((await pendingStatus).authenticated, false);
  assert.equal(h.local.radarAccessToken, undefined);
  assert.equal(h.local.radarRefreshToken, undefined);
});
