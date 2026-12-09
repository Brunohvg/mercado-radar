import assert from "node:assert/strict";
import {
  randomBytes,
  scryptSync,
  createCipheriv,
  createDecipheriv,
  createHash,
} from "node:crypto";
import { spawn } from "node:child_process";
import pg from "pg";
import { loadTs } from "./load-ts.mjs";
const { defaultKitScenario, generateKitCompositions } = await loadTs(
  "../lib/kit-optimizer.ts",
);

if (process.env.RADAR_TEST_DATABASE !== "1")
  throw new Error(
    "RADAR_TEST_DATABASE=1 is required. Use an isolated test database.",
  );
pg.defaults.parseInputDatesAsUTC = true;
const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
await db.connect();
const port = Number(process.env.RADAR_TEST_PORT || 3319),
  base = `http://127.0.0.1:${port}`;
const password = "Radar-Teste-2026-Only";
const salt = randomBytes(16);
const hash = `scrypt:${salt.toString("base64url")}:${scryptSync(password, salt, 64).toString("base64url")}`;
const prefix = "qa" + randomBytes(4).toString("hex");
const child = spawn(
  process.execPath,
  [
    "--import",
    "./tests/ml-fetch-stub.mjs",
    "node_modules/next/dist/bin/next",
    "start",
    "-p",
    String(port),
    "--hostname",
    "127.0.0.1",
  ],
  {
    cwd: process.cwd(),
    env: {
      ...process.env,
      RADAR_TEST_FIXTURE_PREFIX: prefix,
      RADAR_INTELLIGENCE_ENABLED: "1",
      MERCADO_LIVRE_CLIENT_ID: "radar-test-app",
      MERCADO_LIVRE_CLIENT_SECRET: "radar-test-secret",
      ADMIN_EMAIL: "operator@radar.test",
      ADMIN_PASSWORD_HASH: hash,
      APP_ENCRYPTION_KEY: "radar-testing-encryption-key-never-for-production",
      NEXT_PUBLIC_APP_URL: base,
    },
    stdio: ["ignore", "pipe", "pipe"],
  },
);
let logs = "";
child.stdout.on("data", (d) => {
  logs += d;
});
child.stderr.on("data", (d) => {
  logs += d;
});
let checks = 0;
async function check(name, fn) {
  await fn();
  checks++;
  console.log("PASS " + name);
}
async function req(path, cookie = "", method = "GET", body, extra = {}) {
  const response = await fetch(base + path, {
    method,
    headers: {
      ...(cookie ? { cookie } : {}),
      ...(body ? { "content-type": "application/json" } : {}),
      ...extra,
    },
    body: body ? JSON.stringify(body) : undefined,
    redirect: "manual",
  });
  const text = await response.text();
  let json;
  try {
    json = JSON.parse(text);
  } catch {}
  return {
    status: response.status,
    json,
    text,
    cookie: response.headers.get("set-cookie")?.split(";")[0],
    headers: response.headers,
  };
}
async function login(email, pw = password) {
  const r = await req("/api/auth/login", "", "POST", { email, password: pw });
  assert.equal(r.status, 200, r.text);
  assert.ok(r.cookie);
  return r.cookie;
}
async function insert(table, data) {
  const keys = Object.keys(data);
  await db.query(
    `INSERT INTO "${table}" (${keys.map((k) => '"' + k + '"').join(",")}) VALUES (${keys.map((_, i) => "$" + (i + 1)).join(",")})`,
    keys.map((k) => data[k]),
  );
}
function encrypt(value) {
  const key = createHash("sha256")
      .update("radar-testing-encryption-key-never-for-production")
      .digest(),
    iv = randomBytes(12),
    c = createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([c.update(value, "utf8"), c.final()]);
  return [
    "v1",
    iv.toString("base64url"),
    c.getAuthTag().toString("base64url"),
    encrypted.toString("base64url"),
  ].join(".");
}
const settings = {
  name: "Operação de teste A",
  taxPercent: 4,
  operatingCostDefault: 1,
  defaultDiscountPercent: 10,
  targetMarginPercent: 20,
  targetRoiPercent: 30,
  leadTimeDays: 7,
  safetyStockDays: 7,
  stockCoverageDays: 21,
};
try {
  for (let i = 0; i < 180; i++) {
    if (child.exitCode != null) throw new Error(logs);
    try {
      if ((await fetch(base + "/login")).status === 200) break;
    } catch {}
    await new Promise((r) => setTimeout(r, 500));
    if (i === 179) throw new Error("Server timeout: " + logs);
  }
  await check("anonymous APIs are protected", async () =>
    assert.equal((await req("/api/workspace")).status, 401),
  );
  await check("download serves the exact extension ZIP tested by Chromium", async () => {
    const version = JSON.parse(await import("node:fs/promises").then(fs => fs.readFile("extension/manifest.prod.json", "utf8"))).version;
    const r = await fetch(base + "/api/extension/download", { redirect: "manual" });
    assert.equal(r.status, 200);
    assert.equal(r.headers.get("content-type"), "application/zip");
    assert.match(r.headers.get("content-disposition"), new RegExp(version.replaceAll(".", "\\.")));
    const bytes = Buffer.from(await r.arrayBuffer());
    assert.equal(bytes.readUInt32LE(0), 0x04034b50);
    assert.equal(bytes.subarray(30, 30 + bytes.readUInt16LE(26)).toString(), "manifest.json");
  });
  const operator = await login("operator@radar.test");
  const emailA = prefix + "a@radar.test",
    emailB = prefix + "b@radar.test";
  await check("operator provisions individual clients", async () => {
    for (const [email, name] of [
      [emailA, "Operação A"],
      [emailB, "Operação B"],
    ])
      assert.equal(
        (
          await req("/api/workspace/clients", operator, "POST", {
            name,
            email,
            password,
            dailyRequestLimit: 500,
          })
        ).status,
        201,
      );
  });
  const cookieA = await login(emailA),
    cookieB = await login(emailB);
  const userA = (
      await db.query('SELECT * FROM "RadarUser" WHERE email=$1', [emailA])
    ).rows[0],
    userB = (
      await db.query('SELECT * FROM "RadarUser" WHERE email=$1', [emailB])
    ).rows[0];
  await check(
    "new client starts without invented profit or confirmed tax",
    async () => {
      const r = await req("/api/decisions", cookieA);
      assert.equal(r.json.connected, false);
      assert.equal(r.json.summary, null);
      assert.equal(r.json.configured, false);
    },
  );
  await check("clients cannot manage clients", async () =>
    assert.equal((await req("/api/workspace/clients", cookieA)).status, 403),
  );
  await check("client settings cannot elevate a plan", async () => {
    assert.equal(
      (
        await req("/api/workspace", cookieA, "PATCH", {
          ...settings,
          plan: "BUSINESS",
        })
      ).status,
      200,
    );
    assert.equal(
      (await req("/api/workspace", cookieA)).json.workspace.plan,
      "PILOT",
    );
  });
  await check("cross-origin mutations rejected", async () =>
    assert.equal(
      (
        await req("/api/workspace", cookieA, "PATCH", settings, {
          origin: "https://not-radar.test",
        })
      ).status,
      403,
    ),
  );
  const now = new Date(),
    future = new Date(Date.now() + 3600_000);
  const accounts = [];
  for (const [user, seller, label] of [
    [userA, prefix + "100", "A"],
    [userB, prefix + "200", "B"],
  ]) {
    const accountId = prefix + "account" + label;
    accounts.push(accountId);
    await insert("MercadoLivreAccount", {
      id: accountId,
      workspaceId: user.workspaceId,
      mercadoLivreUserId: seller,
      nickname: "Loja " + label,
      accessTokenEncrypted: encrypt("test-access"),
      refreshTokenEncrypted: encrypt("test-refresh"),
      tokenExpiresAt: future,
      updatedAt: now,
    });
    await insert("MercadoLivreProduct", {
      id: prefix + "product" + label,
      mlItemId: "MLB" + (label === "A" ? "999000001" : "999000002"),
      sellerUserId: seller,
      title:
        label === "A" ? "Kit ilhós nº54 dourado e prata" : "Produto privado B",
      status: "active",
      currentPrice: 100,
      availableQuantity: 5,
      supplierPrice: 40,
      raw: {},
      updatedAt: now,
    });
    await insert("MarketItem", {
      id: "MLB999000100",
      workspaceId: user.workspaceId,
      title: "Observação privada " + label,
      updatedAt: now,
    });
    await insert("Product", {
      id: prefix + "local" + label,
      workspaceId: user.workspaceId,
      name: "SKU privado " + label,
      sku: "SAME-SKU",
      supplierPrice: 40,
      updatedAt: now,
    });
    await insert("ProductAnalysis", {
      id: prefix + "analysis" + label,
      workspaceId: user.workspaceId,
      productName: "Análise privada " + label,
      supplierPrice: 40,
      discountPercent: 0,
      unitCost: 40,
      purchaseCost: 40,
      salePrice: 100,
      commissionPercent: 12,
      commissionAmount: 12,
      fixedFee: 0,
      shippingCost: 7,
      operatingCost: 1,
      amountReceived: 81,
      profit: 36,
      marginPercent: 36,
      roiPercent: 87.8,
      targetMarginPercent: 20,
      targetRoiPercent: 30,
      minimumSuggestedPrice: 80,
      verdict: "GOOD",
    });
    await insert("SyncRun", {
      id: prefix + "sync" + label,
      workspaceId: user.workspaceId,
      kind: "ML_ORDERS",
      status: "SUCCESS",
      finishedAt: now,
      metadata: { sellerUserId: seller, days: 90, truncated: false },
    });
  }
  // 205 paid orders prove totals cover all pages; other statuses never become revenue/profit.
  await db.query(
    `INSERT INTO "MercadoLivreOrder" (id,"mlOrderId","sellerUserId",status,"dateCreated","totalAmount","marketplaceFeeTotal","shippingCost",profit,"marginPercent","profitabilityStatus","economicsVersion","taxPercentApplied","operatingCostApplied",raw,"updatedAt")
 SELECT $1||n,$1||n,$2,'paid',NOW(),100,12,7,36,36,'REALIZED',1,4,1,'{}',NOW() FROM generate_series(1,205) n`,
    [prefix + "orderA", prefix + "100"],
  );
  await db.query(
    `INSERT INTO "MercadoLivreOrderItem" (id,"externalKey","orderId","mlItemId",title,quantity,"unitPrice","unitCost",profit,"updatedAt") SELECT id||'item',id||'key',id,'MLB999000001','Kit ilhós nº54 dourado e prata',1,100,40,36,NOW() FROM "MercadoLivreOrder" WHERE "sellerUserId"=$1`,
    [prefix + "100"],
  );
  await check("shop opportunities use only paid seller orders and keep the comparison URL compatible", async () => {
    const a = await req("/oportunidades", cookieA);
    const b = await req("/oportunidades", cookieB);
    assert.equal(a.status, 200, a.text.slice(0, 180));
    assert.equal(b.status, 200, b.text.slice(0, 180));
    assert.match(a.text, /Teste um kit de ilhós com matriz/);
    assert.match(a.text.replaceAll("<!-- -->", ""), /205 pedidos pagos/);
    assert.doesNotMatch(b.text.replaceAll("<!-- -->", ""), /Teste um kit de ilhós com matriz|205 pedidos pagos/);
    const compatibility = await req("/oportunidades?q=linha+encerada", cookieA);
    assert.equal(compatibility.status, 307);
    const target = new URL(compatibility.headers.get("location"), base);
    assert.equal(target.pathname, "/mercado/comparar");
    assert.equal(target.searchParams.get("q"), "linha encerada");
    const compare = await req(target.pathname + target.search, cookieA);
    assert.equal(compare.status, 200);
    assert.match(compare.text, /Comparar preços/);
    assert.equal((await req("/api/hunter", cookieA)).status, 404);
    assert.equal((await req("/api/ml/opportunities", cookieA)).status, 404);
    assert.equal((await req("/api/ml/opportunity-trends", cookieA)).status, 404);
  });
  await check("Ads portfolio isolates workspaces, protects the session and caches incomplete evidence", async () => {
    const a = await req("/api/ml/ads/recommendations", cookieA);
    const b = await req("/api/ml/ads/recommendations", cookieB);
    assert.equal(a.status, 200, a.text);
    assert.equal(b.status, 200, b.text);
    assert.deepEqual(a.json.items.map(i => i.id), ["MLB999000001"]);
    assert.deepEqual(b.json.items.map(i => i.id), ["MLB999000002"]);
    assert.equal(a.json.items[0].daily, 0);
    assert.equal(a.json.items[0].action, "Aguardar dados");
    assert.deepEqual((await req("/api/ml/ads/recommendations", cookieA)).json, a.json);
    assert.equal((await req("/api/ml/ads/recommendations")).status, 401);
  });
  await check("campaign metrics require the linked advertiser and never substitute account data", async () => {
    await db.query('UPDATE "MercadoLivreAccount" SET "accessTokenEncrypted"=$1 WHERE id=$2', [encrypt("test-campaign-detail-access"), accounts[0]]);
    try {
      assert.equal((await req("/api/ml/ads/daily?campanha=456")).status, 401);
      assert.equal((await req("/api/ml/ads/daily?campanha=invalid", cookieA)).status, 400);
      assert.equal((await req("/api/ml/ads/daily?campanha=999", cookieA)).status, 404);
      const result = await req("/api/ml/ads/daily?days=7&campanha=456", cookieA);
      assert.equal(result.status, 200, result.text);
      assert.equal(result.json.status, "partial");
      assert.deepEqual(result.json.points, [{date:result.json.dateTo,cost:12,revenue:30}]);
    } finally {
      await db.query('UPDATE "MercadoLivreAccount" SET "accessTokenEncrypted"=$1 WHERE id=$2', [encrypt("test-access"), accounts[0]]);
    }
  });
  await check("bookmarked drafts open the appropriate editor only in the current workspace", async () => {
    const draft = await req("/api/listing-drafts", cookieA, "POST", { data: { name: "Rascunho avançado QA", barcode: "1234567890123", categoryId: "MLB1234" } });
    assert.equal(draft.status, 200, draft.text);
    try {
      const path = "/assistente-anuncios?rascunho=" + encodeURIComponent(draft.json.draft.id);
      const view = await req(path, cookieA);
      const other = await req(path, cookieB);
      assert.equal(view.status, 200);
      assert.match(view.text, /Assistente avançado de anúncios/);
      assert.doesNotMatch(other.text, /Assistente avançado de anúncios/);
    } finally {
      await db.query('DELETE FROM "ListingDraft" WHERE id=$1 AND "workspaceId"=$2', [draft.json.draft.id, userA.workspaceId]);
    }
  });
  await check("opportunity search does not replace the query with the category's popular listings", async () => {
    const result = await req("/api/ml/opportunity-search", cookieA, "POST", { query: "fita floral", categoryId: "MLB1234" });
    assert.equal(result.status, 200, result.text);
    assert.deepEqual(result.json.bestSellers, []);
    assert.deepEqual(result.json.opportunities, []);
    assert.equal(result.json.summary, null);
    assert.equal(result.json.category.id, null);
  });
  await check("opportunities can compare verified links even when open search is denied", async () => {
    const result = await req("/api/ml/opportunity-search", cookieA, "POST", {
      query:"Kit ilhós", referenceIds:["MLB999000002", "MLB777000025", "MLB777000003", "MLB999000002"],
    });
    assert.equal(result.status, 200, result.text);
    assert.equal(result.json.marketStatus, "RESTRICTED");
    assert.deepEqual(result.json.manual, {requested:3, accepted:1});
    assert.deepEqual(result.json.observed.map(row => [row.id,row.price,row.source]), [
      ["MLB999000002",100,"Link conferido no Mercado Livre"],
    ]);
    const invalid = await req("/api/ml/opportunity-search", cookieA, "POST", {
      query:"Kit ilhós", referenceIds:["https://example.org/MLB999000002"],
    });
    assert.equal(invalid.status,400);
  });
  await check("market observations match the query and stay within the workspace when catalog offers are missing", async () => {
    for (const user of [userA, userB]) {
      await insert("MarketItem", {
        workspaceId:user.workspaceId, id:prefix+user.id, title:"Microfone condensador QA", lastPrice:87.5, updatedAt:now,
      });
      await insert("MarketItemSnapshot", {id:prefix+"opp"+user.id, workspaceId:user.workspaceId,
        itemId:prefix+user.id, source:"SEARCH_CARD", price:87.5, observedAt:now});
    }
    await insert("MarketItem", { workspaceId:userA.workspaceId, id:prefix+"stale", title:"Microfone condensador QA",
      lastPrice:93, updatedAt:now });
    await insert("MarketItemSnapshot", { id:prefix+"stale-observation", workspaceId:userA.workspaceId,
      itemId:prefix+"stale", source:"SEARCH_CARD", price:93, observedAt:new Date(Date.now()-8*86400000) });
    const r = await req("/api/ml/opportunity-search", cookieA, "POST", {query:"Microfone condensador QA"});
    assert.equal(r.status, 200, r.text);
    assert.deepEqual(r.json.observed.map(row => [row.id,row.price]), [[prefix+userA.id,87.5]]);
  });
  for (const [suffix, status, refund] of [
    ["pending", "confirmed", false],
    ["cancel", "cancelled", false],
    ["refund", "paid", true],
  ])
    await insert("MercadoLivreOrder", {
      id: prefix + suffix,
      mlOrderId: prefix + suffix,
      sellerUserId: prefix + "100",
      status,
      dateCreated: now,
      totalAmount: 999,
      profit: 999,
      refundDetected: refund,
      raw: {},
      updatedAt: now,
    });
  await insert("MercadoLivreOrder", {
    id: prefix + "orderB",
    mlOrderId: prefix + "orderB",
    sellerUserId: prefix + "200",
    status: "paid",
    dateCreated: now,
    totalAmount: 10000,
    raw: {},
    updatedAt: now,
  });
  await check(
    "financial summary covers every page and excludes unpaid/cancelled/refunded",
    async () => {
      const r = await req("/api/ml/sales?days=30", cookieA);
      assert.equal(r.status, 200, r.text);
      assert.equal(r.json.summary.orders, 205);
      assert.equal(r.json.summary.grossRevenue, 20500);
      assert.equal(r.json.summary.realizedProfit, 7380);
      assert.equal(r.json.orders.length, 100);
      assert.equal(r.json.pagination.pages, 3);
      assert.ok(Array.isArray(r.json.missingCosts));
      const pilot = await req("/api/pilot/briefing", cookieA);
      assert.equal(pilot.status, 200, pilot.text);
      assert.ok(Array.isArray(pilot.json.actions));
      assert.ok(pilot.json.actions.some((a) => a.kind === "QUESTION" && /atacado/.test(a.headline)), pilot.text.slice(0, 600));
      for (let i = 1; i < pilot.json.actions.length; i++)
        assert.ok(pilot.json.actions[i - 1].stake >= pilot.json.actions[i].stake);
      assert.equal((await req("/api/pilot/briefing", "")).status, 401);
      // Ações do Piloto: exigem confirmação, respeitam dono, contato e piso.
      assert.equal((await req("/api/pilot/questions/9001/answer", cookieA, "POST", { text: "Olá! Sim." })).status, 400);
      const contact = await req("/api/pilot/questions/9001/answer", cookieA, "POST", { text: "Chama no whats 31 99876-5432", confirm: true });
      assert.equal(contact.status, 422, contact.text);
      assert.equal((await req("/api/pilot/questions/9002/answer", cookieA, "POST", { text: "Olá! Sim, vendemos.", confirm: true })).status, 404);
      const answered = await req("/api/pilot/questions/9001/answer", cookieA, "POST", { text: "Olá! Sim, vendemos no atacado. Estamos à disposição.", confirm: true });
      assert.equal(answered.status, 200, answered.text);
      const below = await req("/api/pilot/price", cookieA, "POST", { mlItemId: "MLB999000001", price: 72, expectedCurrent: 100, confirm: true });
      assert.equal(below.status, 422, below.text);
      assert.match(below.json.error, /Abaixo do piso/);
      const stale = await req("/api/pilot/price", cookieA, "POST", { mlItemId: "MLB999000001", price: 95, expectedCurrent: 99, confirm: true });
      assert.equal(stale.status, 409, stale.text);
      assert.equal((await req("/api/pilot/price", cookieB, "POST", { mlItemId: "MLB999000001", price: 95, expectedCurrent: 100, confirm: true })).status >= 400, true);
      const changed = await req("/api/pilot/price", cookieA, "POST", { mlItemId: "MLB999000001", price: 95, expectedCurrent: 100, confirm: true });
      assert.equal(changed.status, 200, changed.text);
      assert.equal(changed.json.after, 95);
      const log = await db.query('SELECT kind, status FROM "PilotActionLog" ORDER BY "createdAt"');
      assert.deepEqual(log.rows.map((r) => r.kind + ":" + r.status), ["ANSWER_QUESTION:DONE", "UPDATE_PRICE:DONE"]);
      // Edição direta do anúncio: confere o que está no ML, exige confirmação, registra.
      const editBase = { mlItemId: "MLB999000001", expected: { price: 100, availableQuantity: 20, status: "active" } };
      assert.equal((await req("/api/ml/products/edit", cookieA, "POST", { ...editBase, status: "paused" })).status, 400);
      const staleEdit = await req("/api/ml/products/edit", cookieA, "POST", { ...editBase, expected: { ...editBase.expected, availableQuantity: 3 }, status: "paused", confirm: true });
      assert.equal(staleEdit.status, 409, staleEdit.text);
      const typo = await req("/api/ml/products/edit", cookieA, "POST", { ...editBase, price: 1000, confirm: true });
      assert.equal(typo.status, 422, typo.text);
      assert.equal((await req("/api/ml/products/edit", cookieB, "POST", { ...editBase, status: "paused", confirm: true })).status >= 400, true);
      const edited = await req("/api/ml/products/edit", cookieA, "POST", { ...editBase, availableQuantity: 12, status: "paused", confirm: true });
      assert.equal(edited.status, 200, edited.text);
      const editedRow = (await db.query('SELECT status, "availableQuantity" FROM "MercadoLivreProduct" WHERE "mlItemId"=$1', ["MLB999000001"])).rows[0];
      assert.deepEqual([editedRow.status, editedRow.availableQuantity], ["paused", 12]);
      assert.equal((await db.query(`SELECT count(*)::int AS n FROM "PilotActionLog" WHERE kind='EDIT_LISTING' AND status='DONE'`)).rows[0].n, 1);
      await db.query('UPDATE "MercadoLivreProduct" SET status = $2, "availableQuantity" = 5 WHERE "mlItemId" = $1', ["MLB999000001", "active"]);
      const po = await req("/api/purchase-order", cookieA);
      assert.equal(po.status, 200, po.text);
      assert.ok(Array.isArray(po.json.orders));
      assert.equal((await req("/api/purchase-order", "")).status, 401);
      // Promoções: lucro no preço da campanha, só anúncios próprios, aceite com confirmação.
      const promos = await req("/api/promotions", cookieA);
      assert.equal(promos.status, 200, promos.text);
      assert.deepEqual(promos.json.invites.map((i) => i.mlItemId), ["MLB999000001"]);
      const promo = promos.json.invites[0];
      assert.equal(promo.dealPrice, 92);
      assert.ok(["ACEITAR", "APERTADO", "RECUSAR", "SEM_DADOS"].includes(promo.verdict));
      const joinReq = { mlItemId: "MLB999000001", promotionId: "P-MLB1", promotionType: "DEAL" };
      assert.equal((await req("/api/promotions/join", cookieA, "POST", joinReq)).status, 400);
      assert.equal((await req("/api/promotions/join", cookieA, "POST", { ...joinReq, mlItemId: "MLB999000002", confirm: true })).status, 404);
      const join = await req("/api/promotions/join", cookieA, "POST", { ...joinReq, allowTight: true, confirm: true });
      if (promo.verdict === "ACEITAR" || promo.verdict === "APERTADO") {
        assert.equal(join.status, 200, join.text);
        assert.equal((await db.query(`SELECT count(*)::int AS n FROM "PilotActionLog" WHERE kind='JOIN_PROMOTION' AND status='DONE'`)).rows[0].n, 1);
      } else assert.equal(join.status, 422, join.text);
      // Melhorar anúncio: diagnóstico só leitura; título, descrição e ficha só com confirmação.
      const qList = await req("/api/ml/listing-quality", cookieA);
      assert.equal(qList.status, 200, qList.text);
      assert.ok(qList.json.products.some((p) => p.mlItemId === "MLB999000001"));
      const quality = await req("/api/ml/listing-quality?id=MLB999000001", cookieA);
      assert.equal(quality.status, 200, quality.text);
      assert.equal(typeof quality.json.diagnosis.score, "number");
      assert.ok(quality.json.diagnosis.checks.some((c) => c.id === "GTIN"));
      assert.equal(quality.json.item.description, "Ilhós dourado.");
      assert.equal((await req("/api/ml/listing-quality?id=MLB999000002", cookieA)).status, 404);
      assert.equal((await req("/api/ml/listing-quality?id=MLB999000001", "")).status, 401);
      assert.ok([503, 200].includes((await req("/api/ml/listing-quality/suggest", cookieA, "POST", { mlItemId: "MLB999000001" })).status));
      const apply = (body) => req("/api/ml/listing-quality/apply", cookieA, "POST", { mlItemId: "MLB999000001", confirm: true, ...body });
      const liveTitle = quality.json.item.title;
      assert.equal((await req("/api/ml/listing-quality/apply", cookieA, "POST", { mlItemId: "MLB999000001", field: "title", title: "Ilhós Nº54 Dourado Baxmann", expectedTitle: liveTitle })).status, 400);
      assert.equal((await apply({ field: "title", title: "Ilhós Nº54 Dourado Baxmann", expectedTitle: "outro" })).status, 409);
      const tOk = await apply({ field: "title", title: "Ilhós Nº54 Dourado Baxmann", expectedTitle: liveTitle });
      assert.equal(tOk.status, 200, tOk.text);
      const newDescription = "Ilhós nº54 dourado da Baxmann, para banner e lona.";
      const staleDescription = await apply({ field: "description", description: newDescription, expectedDescription: "Descrição antiga." });
      assert.equal(staleDescription.status, 409, staleDescription.text);
      const changedDescription = await apply({ field: "description", description: newDescription, expectedDescription: quality.json.item.description });
      assert.equal(changedDescription.status, 200, changedDescription.text);
      assert.equal((await apply({ field: "attributes", attributes: [{ id: "INVENTADO", valueName: "x" }] })).status, 422);
      assert.equal((await apply({ field: "attributes", attributes: [{ id: "BRAND", valueName: "Baxmann" }] })).status, 200);
      assert.equal((await req("/api/ml/listing-quality/apply", cookieA, "POST", { mlItemId: "MLB999000002", confirm: true, field: "description", description: "x".repeat(30), expectedDescription: "" })).status, 404);
      assert.equal((await db.query(`SELECT count(*)::int AS n FROM "PilotActionLog" WHERE kind='IMPROVE_LISTING' AND status='DONE'`)).rows[0].n, 3);
      await db.query('UPDATE "MercadoLivreProduct" SET "currentPrice" = 100 WHERE "mlItemId" = $1', ["MLB999000001"]);
      await db.query('UPDATE "MercadoLivreProduct" SET "categoryId" = $2 WHERE "mlItemId" = $1', ["MLB999000001", "MLB1234"]);
      for (const row of r.json.missingCosts) {
        assert.match(row.mlItemId, /^MLB/);
        assert.ok(row.units > 0);
      }
    },
  );
  await check("supplier preview is read-only; only explicit saving preserves its result", async () => {
    const options = await req("/api/sourcing/opportunities", cookieA);
    const query = "Matriz de teste para ilhós nº 54";
    const preview = await req("/api/sourcing/preview", cookieA, "POST", {title:query});
    assert.equal(preview.status,200,preview.text);
    assert.equal(preview.json.search.status,"DESLIGADO");
    assert.ok(preview.json.search.manualLinks.length > 0);
    assert.ok(preview.json.previewId);
    const manual = await req("/api/sourcing/preview", cookieA, "POST", {title:query, manual:true});
    assert.equal(manual.status,200);
    assert.match(manual.json.search.message, /Pesquisa manual/);
    assert.ok(manual.json.search.manualLinks.every(link=>link.url.startsWith("https://")));
    assert.equal((await req("/api/sourcing/opportunities", cookieA)).json.opportunities.length, options.json.opportunities.length);
    assert.equal((await req("/api/sourcing/preview","", "POST",{title:query})).status,401);
    assert.equal((await req("/api/sourcing/preview",cookieB,"POST",{title:"Anúncio MLBU888000012",mlItemId:"MLBU888000012"})).status,422);
    const foreign = await req("/api/sourcing/opportunities",cookieB,"POST",{title:query,previewId:preview.json.previewId});
    const saved = await req("/api/sourcing/opportunities",cookieA,"POST",{title:query,previewId:preview.json.previewId});
    assert.equal(foreign.status,201,foreign.text);
    assert.equal(saved.status,201,saved.text);
    try {
      const foreignStudy = await req("/api/sourcing/opportunities/" + foreign.json.opportunity.id,cookieB);
      const ownStudy = await req("/api/sourcing/opportunities/" + saved.json.opportunity.id,cookieA);
      assert.equal(foreignStudy.json.opportunity.searchSnapshot,null);
      assert.equal(ownStudy.json.opportunity.searchSnapshot.status,"DESLIGADO");
    } finally {
      await db.query('DELETE FROM "SourcingOpportunity" WHERE id=ANY($1::text[])',[ [foreign.json.opportunity.id,saved.json.opportunity.id] ]);
    }
  });
  await check(
    "sourcing journey: product, supplier, CNPJ, quote, viability and isolation",
    async () => {
      const created = await req("/api/sourcing/opportunities", cookieA, "POST", {
        title: "Ilhós nº 54 Baxmann 1000 unidades",
        brand: "Baxmann",
        referencePrice: 42.9,
        referenceSource: "MANUAL",
      });
      assert.equal(created.status, 201, created.text);
      const id = created.json.opportunity.id;
      assert.equal(created.json.opportunity.packQuantity, 1000);
      let view = (await req("/api/sourcing/opportunities/" + id, cookieA)).json;
      assert.equal(view.nextAction.title, "Encontrar fornecedores");
      const search = await req(`/api/sourcing/opportunities/${id}/search`, cookieA, "POST");
      assert.equal(search.status, 200, search.text);
      assert.equal(search.json.search.status, "DESLIGADO");
      assert.equal(search.json.search.candidates.length, 0);
      assert.ok(search.json.search.manualLinks.length >= 3);
      const bad = await req("/api/sourcing/suppliers", cookieA, "POST", {
        name: "CNPJ errado", cnpj: "00.000.000/0001-92",
      });
      assert.equal(bad.status, 400);
      const supplier = await req("/api/sourcing/suppliers", cookieA, "POST", {
        name: "Distribuidor Teste",
        kind: "DISTRIBUIDOR",
        cnpj: "00.000.000/0001-91",
        sellsToCpf: true,
        opportunityId: id,
      });
      assert.equal(supplier.status, 201, supplier.text);
      const supplierId = supplier.json.supplier.id;
      const checked = await req(`/api/sourcing/suppliers/${supplierId}/cnpj`, cookieA, "POST");
      assert.equal(checked.status, 200, checked.text);
      assert.equal(checked.json.supplier.cnpjCheck.status, "ATIVA");
      assert.equal(checked.json.supplier.state, "MG");
      // Cadastro completo: CNPJ preenche, campos novos voltam, outra conta não enxerga.
      const lookup = await req("/api/sourcing/cnpj?cnpj=00.000.000/0001-91", cookieA);
      assert.equal(lookup.status, 200, lookup.text);
      assert.equal(lookup.json.check.legalName, "FORNECEDOR TESTE SA");
      assert.equal((await req("/api/sourcing/cnpj?cnpj=123", cookieA)).status, 400);
      assert.equal((await req("/api/sourcing/cnpj?cnpj=00000000000191", "")).status, 401);
      const edited = await req(`/api/sourcing/suppliers/${supplierId}`, cookieA, "PATCH", { contactName: "Ana", paymentTerms: "Boleto 28 dias", address: "Rua A, 1", zipCode: "30180-100" });
      assert.equal(edited.status, 200, edited.text);
      assert.equal(edited.json.supplier.paymentTerms, "Boleto 28 dias");
      assert.equal(edited.json.supplier.contactName, "Ana");
      assert.equal((await req(`/api/sourcing/suppliers/${supplierId}`, cookieB, "PATCH", { contactName: "X" })).status, 404);
      view = (await req("/api/sourcing/opportunities/" + id, cookieA)).json;
      assert.equal(view.nextAction.title, "Solicitar cotação de atacado");
      assert.equal(
        view.suppliers[0].qualification.criteria.find((c) => c.key === "cnpj").state,
        "OK",
      );
      const quote = await req("/api/sourcing/quotes", cookieA, "POST", {
        opportunityId: id,
        supplierId,
        unitPrice: 0.018,
        unitsPerPack: 1000,
        minUnits: 5000,
        freightCost: 30,
        exactMatch: true,
        source: "COTACAO_RECEBIDA",
      });
      assert.equal(quote.status, 201, quote.text);
      assert.equal(quote.json.best.status, "FALTAM_DADOS");
      assert.equal(quote.json.nextAction.title, "Completar custos de venda");
      assert.equal(quote.json.nextAction.tab, "mercado");
      assert.ok(quote.json.best.missing.includes("frete do vendedor"));
      const history = await req(`/api/sourcing/opportunities/${id}/search`, cookieA, "POST");
      assert.equal(history.json.search.previousQuotes[0].name, "Distribuidor Teste");
      assert.equal(history.json.search.previousQuotes[0].unitPrice, 0.018);
      const quotePath = `/api/sourcing/quotes/${quote.json.quotes[0].id}`;
      const updatedQuote = { unitPrice: 0.01799, freightCost: null, source: "COTACAO_RECEBIDA" };
      assert.equal((await req(quotePath, cookieB, "PATCH", updatedQuote)).status, 404);
      const pending = await req(quotePath, cookieA, "PATCH", updatedQuote);
      assert.equal(pending.status, 200, pending.text);
      assert.equal(pending.json.quotes[0].unitPrice, 0.01799);
      assert.equal(pending.json.best.freightPending, true);
      assert.equal(pending.json.best.perSale, null);
      assert.equal((await req(quotePath, cookieA, "PATCH", { ...updatedQuote, freightCost: 30 })).status, 200);
      const filled = await req("/api/sourcing/opportunities/" + id, cookieA, "PATCH", {
        commissionPercent: 12,
        fixedFee: 6.25,
        shippingCost: 0,
        taxPercent: 6,
        operatingCost: 1,
        budget: 500,
      });
      assert.equal(filled.status, 200, filled.text);
      assert.equal(filled.json.best.status, "CALCULADO");
      assert.equal(filled.json.best.landedUnitCost < 0.03, true);
      assert.notEqual(filled.json.best.landedUnitCost, 0.02);
      assert.equal(filled.json.best.order.limitedBy, "ORCAMENTO");
      assert.ok(filled.json.best.order.capital <= 500);
      assert.ok(filled.json.best.perSale.profit > 0);
      const capital = await req("/api/sourcing/capital", cookieA, "POST", {
        capital: 200, profile: "CPF", minMarginPercent: 5,
      });
      assert.equal(capital.status, 200, capital.text);
      assert.equal(capital.json.matches.length, 1);
      const link = { supplierId, opportunityId: id };
      assert.equal((await req("/api/sourcing/suppliers", cookieB, "POST", link)).status, 404);
      assert.equal((await req("/api/sourcing/suppliers", cookieA, "POST", link)).status, 200);
      assert.equal((await req("/api/sourcing/suppliers", cookieA, "POST", link)).status, 200);
      const resumed = await req("/api/sourcing/opportunities/" + id, cookieA);
      assert.equal(resumed.json.suppliers.filter((entry) => entry.id === supplierId).length, 1);
      // Workspace B never sees or changes A's sourcing data.
      assert.equal((await req("/api/sourcing/opportunities/" + id, cookieB)).status, 404);
      assert.equal((await req("/api/sourcing/opportunities", cookieB)).json.opportunities.length, 0);
      assert.equal((await req("/api/sourcing/suppliers", cookieB)).json.suppliers.length, 0);
      assert.equal(
        (await req("/api/sourcing/quotes", cookieB, "POST", {
          opportunityId: id, supplierId, unitPrice: 1, source: "ESTIMATIVA_USUARIO",
        })).status,
        404,
      );
      assert.equal(
        (await req("/api/sourcing/opportunities/" + id, cookieB, "PATCH", { supplierIds: [supplierId] })).status,
        404,
      );
      assert.equal((await req(`/api/sourcing/suppliers/${supplierId}/cnpj`, cookieB, "POST")).status, 404);
      assert.equal((await req("/api/sourcing/opportunities")).status, 401);
    },
  );
  await check("market signals: quantity tiers, seller, questions and category from official API", async () => {
    const created = await req("/api/sourcing/opportunities", cookieA, "POST", {
      title: "Kit ilhós nº54 dourado e prata",
      mlItemId: "MLB999000001",
    });
    assert.equal(created.status, 201, created.text);
    const id = created.json.opportunity.id;
    const signals = created.json.opportunity.marketInsights;
    assert.equal(signals.marketplace, "MERCADO_LIVRE");
    assert.deepEqual(signals.price.data.tiers, [
      { minUnits: 10, unitPrice: 82, businessOnly: false },
      { minUnits: 50, unitPrice: 75, businessOnly: true },
    ]);
    assert.equal(signals.seller.data.state, "MG");
    assert.equal(signals.seller.data.medal, "MercadoLíder Gold");
    assert.equal(signals.questions.data.total, 31);
    assert.equal(signals.reviews.status, "SEM_DADOS", "no reviews must not become a zero rating");
    assert.deepEqual(signals.category.data.missingInReference.map((a) => a.id), ["GTIN"]);
    const refreshed = await req(`/api/sourcing/opportunities/${id}/insights`, cookieA, "POST");
    assert.equal(refreshed.status, 200, refreshed.text);
    assert.equal(refreshed.json.insights.price.data.consumerPrice, 100);
    assert.equal((await req(`/api/sourcing/opportunities/${id}/insights`, cookieB, "POST")).status, 404);
    const manual = await req("/api/sourcing/opportunities", cookieA, "POST", { title: "Produto sem anúncio" });
    assert.equal((await req(`/api/sourcing/opportunities/${manual.json.opportunity.id}/insights`, cookieA, "POST")).status, 422);
  });
  await check("sales never leak another client", async () => {
    const r = await req("/api/ml/sales?days=30", cookieB);
    assert.equal(r.json.summary.grossRevenue, 10000);
    assert.equal(r.json.orders.length, 1);
  });
  await check(
    "market observations are scoped even with identical item ID",
    async () => {
      const a = await req("/api/market/items?scope=all", cookieA),
        b = await req("/api/market/items?scope=all", cookieB);
      assert.equal(a.status, 200, a.text);
      assert.equal(a.json.items[0].title, "Observação privada A");
      assert.equal(b.json.items[0].title, "Observação privada B");
    },
  );
  await check(
    "intelligence endpoints require a session and reject arbitrary URL imports",
    async () => {
      assert.equal(
        (await req("/api/intelligence/competitors?q=Caneta")).status,
        401,
      );
      assert.equal((await req("/api/intelligence/drafts")).status, 401);
      for (const q of [
        "https://127.0.0.1/MLB777000000",
        "https://mercadolivre.com.br.evil.test/MLB777000000",
      ])
        assert.equal(
          (
            await req(
              "/api/intelligence/competitors?q=" + encodeURIComponent(q),
              cookieA,
            )
          ).status,
          400,
        );
    },
  );
  await check(
    "competitor API supports bulk status_code, pagination and absent versus zero sold",
    async () => {
      const first = await req(
        "/api/intelligence/competitors?q=Caneta",
        cookieA,
      );
      assert.equal(first.status, 200, first.text);
      const up = await req(
        "/api/intelligence/competitors?q=" +
          encodeURIComponent(
            "https://www.mercadolivre.com.br/kit-caneta/up/MLBU5074600649?pdp_filters=item_id:MLB777000000",
          ),
        cookieA,
      );
      assert.equal(up.status, 200, up.text);
      assert.equal(up.json.referenceId, "MLB777000000");
      assert.ok(up.json.items.some((i) => i.id === "MLB777000000"));
      assert.equal(first.json.items.length, 20);
      assert.equal(first.json.paging.nextOffset, 20);
      assert.equal(first.json.paging.total, 27);
      assert.equal(first.json.items[0].sold, 0);
      assert.equal(first.json.items[1].sold, null);
      assert.equal(first.json.items[0].unitPrice, 8.99);
      assert.equal(first.json.items[0].brand, "Montovani");
      const next = await req(
        "/api/intelligence/competitors?q=Caneta&offset=20",
        cookieA,
      );
      assert.equal(next.json.items.length, 7);
      assert.equal(
        next.json.items.find((i) => i.id === "MLB777000026").price,
        null,
      );
      assert.equal(
        next.json.items.find((i) => i.id === "MLB777000025").status,
        "paused",
      );
      assert.equal(next.json.paging.hasMore, false);
      assert.equal(
        first.json.items.some((i) => i.id === next.json.items[0].id),
        false,
      );
      assert.equal(JSON.stringify(first.json).includes("accessToken"), false);
      assert.equal(JSON.stringify(first.json).includes("supplierPrice"), false);
    },
  );
  await check(
    "competitor API retries transient failures and preserves permission diagnostics",
    async () => {
      for (const suffix of ["429", "500", "timeout"]) {
        const r = await req(
          "/api/intelligence/competitors?q=qa-research-" + suffix,
          cookieA,
        );
        assert.equal(r.status, 200, r.text);
        assert.equal(r.json.items.length, 20, suffix);
        assert.equal(r.json.apiSucceeded, true);
      }
      for (const [suffix, code] of [
        ["401", "UNAUTHORIZED"],
        ["403", "FORBIDDEN"],
      ]) {
        const r = await req(
          "/api/intelligence/competitors?q=qa-research-" + suffix,
          cookieA,
        );
        assert.equal(r.json.apiSucceeded, false);
        assert.equal(
          r.json.notices.some((n) => n.code === code),
          true,
        );
      }
      const blocked = await req("/api/intelligence/competitors?q=qa-research-403", cookieA);
      assert.match(blocked.json.notices.find((n) => n.code === "FORBIDDEN").message, /Fonte bloqueada/);
      const viaCatalog = await req("/api/intelligence/competitors?q=qa-research-403-catalogo", cookieA);
      assert.equal(viaCatalog.status, 200, viaCatalog.text);
      assert.equal(viaCatalog.json.apiSucceeded, true);
      assert.ok(viaCatalog.json.items.some((i) => i.id === "MLB880000001"), viaCatalog.text);
      assert.ok(viaCatalog.json.notices.some((n) => n.code === "SEARCH_CATALOGO"));
    },
  );
  await check(
    "saved competitor research and manual classifications cannot cross workspaces or accounts",
    async () => {
      const payload = {
        query: "Caneta",
        categoryId: "",
        referenceId: "MLB777000000",
        selectedIds: ["MLB777000000", "MLB777000001"],
        overrides: [{ id: "MLB777000001", level: "SIMILAR" }],
      };
      const saved = await req("/api/intelligence/drafts", cookieA, "POST", {
        kind: "RESEARCH",
        name: "Pesquisa privada A",
        payload,
      });
      assert.equal(saved.status, 201, saved.text);
      assert.equal(
        (await req("/api/intelligence/drafts", cookieB)).json.drafts.length,
        0,
      );
      assert.equal(
        (
          await req("/api/intelligence/drafts", cookieB, "POST", {
            id: saved.json.id,
            kind: "RESEARCH",
            name: "Ataque",
            payload,
          })
        ).status,
        404,
      );
      assert.equal(
        (
          await req(
            "/api/intelligence/drafts?id=" + saved.json.id,
            cookieB,
            "DELETE",
          )
        ).status,
        404,
      );
      const own = (await req("/api/intelligence/drafts", cookieA)).json.drafts;
      assert.deepEqual(own[0].payload, payload);
      await db.query(
        'UPDATE "RadarResearchDraft" SET "accountId"=$1 WHERE id=$2',
        [accounts[1], saved.json.id],
      );
      assert.equal(
        (await req("/api/intelligence/drafts", cookieA)).json.drafts.length,
        0,
      );
      await db.query(
        'UPDATE "RadarResearchDraft" SET "accountId"=$1 WHERE id=$2',
        [accounts[0], saved.json.id],
      );
      assert.equal(
        (
          await req(
            "/api/intelligence/drafts?id=" + saved.json.id,
            cookieA,
            "DELETE",
          )
        ).status,
        200,
      );
    },
  );
  await check(
    "monitoring a saved observation preserves its date and cannot read a foreign workspace",
    async () => {
      const at = new Date(Date.now() - 86400000 * 3);
      await db.query(
        'UPDATE "MarketItem" SET "lastSeenAt"=$1,"lastPrice"=42,"lastSoldLower"=100 WHERE "workspaceId"=$2 AND id=$3',
        [at, userA.workspaceId, "MLB999000100"],
      );
      // Monitoring uses the dated observation, including when the item summary is newer.
      await insert("MarketItemSnapshot", {
        id: prefix + "datedObservation", workspaceId: userA.workspaceId,
        itemId: "MLB999000100", observedAt: at, price: 42, soldLower: 100, source: "PAGE",
      });
      const r = await req(
        "/api/intelligence/competitors/watch",
        cookieA,
        "POST",
        { itemId: "MLB999000100" },
      );
      assert.equal(r.status, 200, r.text);
      assert.equal(r.json.trackingMode, "PAGE");
      const stored = (
        await db.query(
          'SELECT w."lastCheckedAt",s."capturedAt" FROM "RadarWatchItem" w JOIN "RadarWatchSnapshot" s ON s."watchItemId"=w.id WHERE w."sellerUserId"=$1 AND w."mlItemId"=$2',
          [prefix + "100", "MLB999000100"],
        )
      ).rows[0];
      assert.equal(new Date(stored.lastCheckedAt).getTime(), at.getTime());
      assert.equal(new Date(stored.capturedAt).getTime(), at.getTime());
      assert.equal(
        (
          await req("/api/intelligence/competitors/watch", cookieB, "POST", {
            itemId: "MLB777000000",
          })
        ).status,
        404,
      );
    },
  );
  const kitScenario = {
    ...defaultKitScenario(),
    productName: "Caneta Fantasminha Montovani",
    brand: "Montovani",
    model: "Fantasminha",
    categoryId: "MLB1234",
    unitCost: 4.5,
    variants: ["Azul", "Preta", "Vermelha", "Rosa"].map((label, i) => ({
      id: "v" + i,
      label,
      stock: 12,
      unitCost: null,
    })),
    packageCost: 1,
    operatingCost: 0.8,
    taxPercent: 4,
    commissionPercent: null,
    fixedFee: null,
    shippingCost: null,
    pricePerUnit: 10,
    unitWeightGrams: 10,
    packageWeightGrams: 20,
    dimensions: { heightCm: 5, widthCm: 10, lengthCm: 20 },
  };
  const kitBody = {
    quantity: 8,
    salePrice: 80,
    categoryId: "MLB1234",
    listingType: "CLASSIC",
    logisticType: "drop_off",
    freeShipping: true,
    shippingPackage: {
      weightGrams: 100,
      heightCm: 5,
      widthCm: 10,
      lengthCm: 20,
    },
  };
  await check(
    "kit context and quotes use only the current account and preserve missing costs",
    async () => {
      assert.equal((await req("/api/intelligence/kits/context")).status, 401);
      const a = await req("/api/intelligence/kits/context", cookieA),
        b = await req("/api/intelligence/kits/context", cookieB);
      assert.equal(a.json.accountId, accounts[0]);
      assert.equal(b.json.accountId, accounts[1]);
      assert.equal(b.json.defaults.taxPercent, null);
      const qa = await req(
          "/api/intelligence/kits/quote",
          cookieA,
          "POST",
          kitBody,
        ),
        qb = await req(
          "/api/intelligence/kits/quote",
          cookieB,
          "POST",
          kitBody,
        );
      assert.equal(qa.status, 200, qa.text);
      assert.equal(qb.status, 200, qb.text);
      assert.equal(qa.json.fee.saleFeeAmount, 13.6);
      assert.equal(qa.json.fee.fixedFee, 4);
      assert.equal(qa.json.shipping.shippingCost, 6.85);
      assert.equal(qb.json.shipping.shippingCost, 9.85);
      assert.equal(qa.json.accountId, accounts[0]);
      assert.equal(JSON.stringify(qa.json).includes("accessToken"), false);
      assert.equal(
        (
          await req("/api/intelligence/kits/quote", cookieA, "POST", {
            ...kitBody,
            accountId: accounts[1],
          })
        ).status,
        400,
      );
      const partial = await req(
        "/api/intelligence/kits/quote",
        cookieA,
        "POST",
        { ...kitBody, shippingPackage: null },
      );
      assert.equal(partial.json.shipping, null);
      assert.ok(
        partial.json.notices.some((n) => n.code === "PACKAGE_REQUIRED"),
      );
      const restricted = await req(
        "/api/intelligence/kits/quote",
        cookieA,
        "POST",
        {
          ...kitBody,
          shippingPackage: { ...kitBody.shippingPackage, weightGrams: 99999 },
        },
      );
      assert.equal(restricted.json.shipping, null);
      assert.ok(restricted.json.notices.some((n) => n.code === "FORBIDDEN"));
    },
  );
  await check(
    "kit quote cache preserves timestamp and re-quotes after price or listing change",
    async () => {
      const body = { ...kitBody, salePrice: 83.21 },
        a = await req("/api/intelligence/kits/quote", cookieA, "POST", body),
        b = await req("/api/intelligence/kits/quote", cookieA, "POST", body);
      assert.equal(a.json.quotedAt, b.json.quotedAt);
      assert.deepEqual(a.json.context, b.json.context);
      const changed = await req(
        "/api/intelligence/kits/quote",
        cookieA,
        "POST",
        { ...body, listingType: "PREMIUM" },
      );
      assert.equal(changed.json.fee.commissionPercent, 16.5);
      assert.notEqual(changed.json.fee.saleFeeAmount, a.json.fee.saleFeeAmount);
    },
  );
  await check(
    "kit drafts freeze server quote and canonical finances without creating an ML listing",
    async () => {
      const row = generateKitCompositions(kitScenario).find(
        (r) => r.label === "2 Azul + 2 Preta + 2 Vermelha + 2 Rosa",
      );
      const body = {
        kind: "KIT",
        name: "Kit privado A",
        payload: { scenario: kitScenario, selectedKitId: row.id },
      };
      const before = (
        await db.query('SELECT COUNT(*)::int AS count FROM "ProductAnalysis"')
      ).rows[0].count;
      const created = await req(
        "/api/intelligence/drafts",
        cookieA,
        "POST",
        body,
      );
      assert.equal(created.status, 201, created.text);
      const draft = (
        await req("/api/intelligence/drafts", cookieA)
      ).json.drafts.find((d) => d.id === created.json.id);
      assert.equal(draft.payload.snapshot.financial.profit, 18.55);
      assert.equal(
        draft.payload.snapshot.financial.minimumSuggestedPrice,
        76.02,
      );
      assert.equal(draft.payload.snapshot.quote.accountId, accounts[0]);
      assert.equal(draft.payload.snapshot.feeSource, "ML_API_ESTIMATE");
      assert.equal(draft.payload.snapshot.shippingSource, "ML_API_ESTIMATE");
      assert.equal(
        (await db.query('SELECT COUNT(*)::int AS count FROM "ProductAnalysis"'))
          .rows[0].count,
        before,
      );
      assert.ok(
        !(await req("/api/intelligence/drafts", cookieB)).json.drafts.some(
          (d) => d.id === created.json.id,
        ),
      );
      assert.equal(
        (
          await req("/api/intelligence/drafts", cookieB, "POST", {
            ...body,
            id: created.json.id,
          })
        ).status,
        404,
      );
      assert.equal(
        (
          await req("/api/intelligence/drafts", cookieA, "POST", {
            ...body,
            payload: { ...body.payload, snapshot: { profit: 999999 } },
          })
        ).status,
        400,
      );
      assert.equal(
        (
          await req("/api/intelligence/drafts", cookieA, "POST", {
            ...body,
            payload: {
              ...body.payload,
              scenario: {
                ...kitScenario,
                variants: kitScenario.variants.map((v) => ({ ...v, stock: 0 })),
              },
            },
          })
        ).status,
        400,
      );
      await req(
        "/api/intelligence/drafts?id=" + created.json.id,
        cookieA,
        "DELETE",
      );
    },
  );
  await check(
    "turning intelligence off blocks new modules and preserves existing workspace",
    async () => {
      const offPort = port + 1,
        offBase = `http://127.0.0.1:${offPort}`;
      const disabled = spawn(
        process.execPath,
        [
          "--import",
          "./tests/ml-fetch-stub.mjs",
          "node_modules/next/dist/bin/next",
          "start",
          "-p",
          String(offPort),
          "--hostname",
          "127.0.0.1",
        ],
        {
          env: {
            ...process.env,
            RADAR_INTELLIGENCE_ENABLED: "0",
            RADAR_TEST_FIXTURE_PREFIX: prefix,
            APP_ENCRYPTION_KEY:
              "radar-testing-encryption-key-never-for-production",
            NEXT_PUBLIC_APP_URL: offBase,
          },
          stdio: "ignore",
        },
      );
      try {
        let ready = false;
        for (let i = 0; i < 60; i++) {
          try {
            if ((await fetch(offBase + "/login")).status === 200) {
              ready = true;
              break;
            }
          } catch {}
          await new Promise((r) => setTimeout(r, 200));
        }
        assert.equal(ready, true);
        for (const path of [
          "/api/intelligence/kits/context",
          "/api/intelligence/drafts",
          "/api/intelligence/competitors?q=Caneta",
          "/kits",
          "/concorrentes",
        ])
          assert.equal(
            (await fetch(offBase + path, { headers: { cookie: cookieA } }))
              .status,
            404,
            path,
          );
        assert.equal(
          (
            await fetch(offBase + "/api/workspace", {
              headers: { cookie: cookieA },
            })
          ).status,
          200,
        );
      } finally {
        disabled.kill("SIGTERM");
      }
    },
  );
  await check("analysis history and deletion respect ownership", async () => {
    const r = await req("/api/analyses", cookieB);
    assert.equal(r.json.analyses.length, 1);
    assert.equal(r.json.analyses[0].productName, "Análise privada B");
    assert.equal(
      (await req("/api/analyses?id=" + prefix + "analysisA", cookieB, "DELETE"))
        .status,
      404,
    );
  });
  await check("foreign product cost cannot be updated", async () =>
    assert.equal(
      (
        await req("/api/ml/products/cost", cookieB, "PATCH", {
          mlItemId: "MLB999000001",
          supplierPrice: 1,
          discountPercent: 0,
        })
      ).status,
      404,
    ),
  );
  await check("new cost preserves established historical costs", async () => {
    const r = await req("/api/ml/products/cost", cookieA, "PATCH", {
      mlItemId: "MLB999000001",
      supplierPrice: 50,
      discountPercent: 0,
    });
    assert.equal(r.status, 200, r.text);
    const row = (
      await db.query(
        'SELECT "unitCost" FROM "MercadoLivreOrderItem" WHERE "orderId"=$1',
        [prefix + "orderA1"],
      )
    ).rows[0];
    assert.equal(Number(row.unitCost), 40);
  });
  await check("changed cost blocks a restock recommendation", async () => {
    const r = await req("/api/decisions?days=30", cookieA);
    assert.equal(r.json.decisions[0].action, "VALIDATE_PROFIT");
  });
  await req("/api/ml/products/cost", cookieA, "PATCH", {
    mlItemId: "MLB999000001",
    supplierPrice: 40,
    discountPercent: 0,
  });
  await check("supplier can be renamed and removed across products, scoped to the account", async () => {
    await req("/api/ml/products/cost", cookieA, "PATCH", { mlItemId: "MLB999000001", supplier: "Fornecedor Smoke", supplierPrice: 40, discountPercent: 0 });
    assert.equal((await req("/api/ml/products/supplier", cookieB, "PATCH", { from: "Fornecedor Smoke", to: "X" })).status, 404);
    const renamed = await req("/api/ml/products/supplier", cookieA, "PATCH", { from: "Fornecedor Smoke", to: "Fornecedor Novo" });
    assert.equal(renamed.status, 200, renamed.text);
    let row = (await db.query('SELECT supplier, "supplierPrice" FROM "MercadoLivreProduct" WHERE "mlItemId"=$1', ["MLB999000001"])).rows[0];
    assert.equal(row.supplier, "Fornecedor Novo");
    assert.equal((await req("/api/ml/products/supplier", cookieA, "PATCH", { from: "Fornecedor Novo", to: null })).status, 200);
    row = (await db.query('SELECT supplier, "supplierPrice" FROM "MercadoLivreProduct" WHERE "mlItemId"=$1', ["MLB999000001"])).rows[0];
    assert.equal(row.supplier, null);
    assert.equal(Number(row.supplierPrice), 40);
  });
  await check(
    "decision center sorts useful actions with known stock and history",
    async () => {
      const r = await req("/api/decisions?days=30", cookieA);
      assert.equal(r.status, 200, r.text);
      assert.equal(r.json.decisions.length, 1);
      assert.equal(r.json.reportComplete, true);
      assert.equal(r.json.decisions[0].action, "RESTOCK");
      assert.ok(r.json.decisions[0].suggestedReorder > 0);
    },
  );
  await check("CSV exports full period scoped to client", async () => {
    const r = await req("/api/ml/sales/export?days=30", cookieA);
    assert.equal(r.status, 200, r.text);
    assert.ok(r.text.includes(prefix + "orderA205"));
    assert.ok(!r.text.includes(prefix + "orderB"));
  });
  const verifier = "q".repeat(64),
    code = prefix + "authorization-code-sample",
    codeHash = createHash("sha256").update(code).digest("base64url"),
    challenge = createHash("sha256").update(verifier).digest("base64url");
  await insert("RadarExtensionAuthCode", {
    id: prefix + "authcode",
    codeHash,
    mercadoLivreAccountId: accounts[0],
    codeChallenge: challenge,
    redirectUri: "https://" + "a".repeat(32) + ".chromiumapp.org/radar-auth",
    deviceId: "test-device-123456",
    expiresAt: future,
  });
  let access;
  await check(
    "extension authorization code can only be consumed once",
    async () => {
      const payload = {
        code,
        code_verifier: verifier,
        redirect_uri:
          "https://" + "a".repeat(32) + ".chromiumapp.org/radar-auth",
        grant_type: "authorization_code",
      };
      const responses = await Promise.all([
        req("/api/extension/auth/token", "", "POST", payload),
        req("/api/extension/auth/token", "", "POST", payload),
      ]);
      const good = responses.filter((r) => r.status === 200);
      assert.equal(
        good.length,
        1,
        JSON.stringify(
          responses.map((r) => ({ status: r.status, body: r.json })),
        ),
      );
      access = good[0].json;
    },
  );
  await check(
    "extension refresh tokens rotate and old token is rejected",
    async () => {
      const body = {
        grant_type: "refresh_token",
        refresh_token: access.refresh_token,
        device_id: "test-device-123456",
      };
      const a = await req("/api/extension/auth/refresh", "", "POST", body);
      assert.equal(a.status, 200, a.text);
      assert.notEqual(
        (await req("/api/extension/auth/refresh", "", "POST", body)).status,
        200,
      );
      access = a.json;
    },
  );
  await check(
    "concurrent ML refresh is serialized in the database",
    async () => {
      await db.query(
        'UPDATE "MercadoLivreAccount" SET "tokenExpiresAt"=$2 WHERE id=$1',
        [accounts[0], new Date(Date.now() - 60000)],
      );
      const responses = await Promise.all(
        Array.from({ length: 4 }, () =>
          req("/api/extension/item?id=MLB999000001", "", "GET", undefined, {
            authorization: "Bearer " + access.access_token,
          }),
        ),
      );
      assert.ok(
        responses.every((r) => r.status === 200),
        JSON.stringify(responses.map((r) => r.text)),
      );
      const row = (
        await db.query(
          'SELECT "accessTokenEncrypted" FROM "MercadoLivreAccount" WHERE id=$1',
          [accounts[0]],
        )
      ).rows[0];
      const [, iv, tag, encrypted] = row.accessTokenEncrypted.split(".");
      const c = createDecipheriv(
        "aes-256-gcm",
        createHash("sha256")
          .update("radar-testing-encryption-key-never-for-production")
          .digest(),
        Buffer.from(iv, "base64url"),
      );
      c.setAuthTag(Buffer.from(tag, "base64url"));
      assert.equal(
        Buffer.concat([
          c.update(Buffer.from(encrypted, "base64url")),
          c.final(),
        ]).toString(),
        prefix + "ml-refresh-1",
      );
    },
  );
  const extensionHeaders = () => ({
    authorization: "Bearer " + access.access_token,
  });
  const pageReading = {
    id: "MLBU5074600649",
    referenceKind: "USER_PRODUCT",
    title: "Fio cordone encerado preto 165m 2mm",
    price: 17.9,
    soldLower: 25,
    soldHasPlus: true,
    soldLabel: "+25 vendidos",
    reviews: 100,
    rating: 4.8,
    permalink: "https://www.mercadolivre.com.br/fio/up/MLBU5074600649",
  };
  let extensionBToken;
  await check(
    "automatic analysis reuses only exact own listing or workspace SKU costs",
    async () => {
      const path = "/api/extension/item?id=MLB999000001&kind=ITEM";
      await db.query(
        'UPDATE "MercadoLivreProduct" SET "discountPercent"=10 WHERE "mlItemId"=$1',
        ["MLB999000001"],
      );
      const own = await req(path, "", "GET", undefined, extensionHeaders());
      assert.equal(own.status, 200, own.text);
      assert.equal(own.json.item.isOwn, true);
      assert.equal(own.json.savedCost.supplierPrice, 40);
      assert.equal(own.json.savedCost.discountPercent, 10);
      assert.equal(own.json.savedCost.source, "LISTING");
      await db.query(
        'UPDATE "MercadoLivreProduct" SET "supplierPrice"=NULL, sku=$2 WHERE "mlItemId"=$1',
        ["MLB999000001", "SAME-SKU"],
      );
      await db.query(
        'UPDATE "Product" SET "supplierPrice"=999 WHERE "workspaceId"=$1',
        [userB.workspaceId],
      );
      const sku = await req(path, "", "GET", undefined, extensionHeaders());
      assert.equal(sku.json.savedCost.supplierPrice, 40);
      assert.equal(sku.json.savedCost.source, "SKU");
      const codeB = prefix + "cost-isolation-code";
      await insert("RadarExtensionAuthCode", {
        id: prefix + "authcodeB",
        codeHash: createHash("sha256").update(codeB).digest("base64url"),
        mercadoLivreAccountId: accounts[1],
        codeChallenge: challenge,
        redirectUri:
          "https://" + "a".repeat(32) + ".chromiumapp.org/radar-auth",
        deviceId: "cost-isolation-device-b",
        expiresAt: future,
      });
      const tokenB = await req("/api/extension/auth/token", "", "POST", {
        grant_type: "authorization_code",
        code: codeB,
        code_verifier: verifier,
        redirect_uri:
          "https://" + "a".repeat(32) + ".chromiumapp.org/radar-auth",
      });
      assert.equal(tokenB.status, 200, tokenB.text);
      extensionBToken = tokenB.json.access_token;
      const other = await req(path, "", "GET", undefined, {
        authorization: "Bearer " + tokenB.json.access_token,
      });
      assert.equal(other.status, 200, other.text);
      assert.equal(other.json.item.isOwn, false);
      assert.equal(other.json.savedCost, null);
      await db.query(
        'UPDATE "MercadoLivreProduct" SET "supplierPrice"=40, "discountPercent"=0, sku=NULL WHERE "mlItemId"=$1',
        ["MLB999000001"],
      );
      await db.query(
        'UPDATE "Product" SET "supplierPrice"=40 WHERE "workspaceId"=$1',
        [userB.workspaceId],
      );
    },
  );
  await check(
    "restricted User Product keeps a useful page-only response",
    async () => {
      const r = await req(
        "/api/extension/item?id=" + pageReading.id,
        "",
        "GET",
        undefined,
        extensionHeaders(),
      );
      assert.equal(r.status, 200, r.text);
      assert.equal(r.json.availability, "PAGE_ONLY");
      assert.equal(r.json.item, null);
    },
  );
  await check(
    "observations accept MLBU and do not fabricate competitor velocity",
    async () => {
      const r = await req(
        "/api/extension/observations",
        "",
        "POST",
        { page: "product", items: [pageReading] },
        extensionHeaders(),
      );
      assert.equal(r.status, 200, r.text);
      assert.equal(r.json.items[0].id, pageReading.id);
      assert.equal(r.json.items[0].score, null);
      assert.equal(r.json.items[0].demand, null);
      assert.equal(r.json.items[0].estimate.visitsPerDay.value, null);
    },
  );
  await check("a Chrome search capture is visible in Opportunities even when ML OAuth is unavailable", async () => {
    const expired = new Date(Date.now() - 60000);
    const old = (await db.query('SELECT "tokenExpiresAt", "accessTokenEncrypted", "refreshTokenEncrypted" FROM "MercadoLivreAccount" WHERE id=$1', [accounts[0]])).rows[0];
    await db.query('UPDATE "MercadoLivreAccount" SET "tokenExpiresAt"=$2, "refreshTokenEncrypted"=$3 WHERE id=$1', [accounts[0], expired, "fixture-not-decryptable"]);
    try {
      const session = await req("/api/extension/auth/session", "", "GET", undefined, extensionHeaders());
      assert.equal(session.status, 200, session.text);
      const capture = await req("/api/extension/observations", "", "POST", {
        page:"search", query:"linha encerada loteqa", items:[
          {id:"MLB2663269027", title:"Linha Encerada Torcida Bege 100g LoteQA", price:30.79, position:1},
          {id:"MLB7412327376", title:"Fio Encerado Poliester 100g LoteQA", price:27.55, position:2},
          {id:"MLB222333444", title:"Disco LP antigo", price:10, position:3},
          {id:"MLB222333446", title:"Linha Encerada sem preço visível LoteQA", price:null, position:4},
        ],
      }, extensionHeaders());
      assert.equal(capture.status,200,capture.text);
      assert.equal(capture.json.captured,3);
      assert.equal(capture.json.comparable,2, "disco irrelevante não entra no recibo da busca");
      const r = await req("/api/ml/opportunity-search", cookieA, "POST", {query:"linha encerada loteqa"});
      assert.equal(r.status,200,r.text);
      assert.equal(r.json.marketStatus,"UNAVAILABLE");
      assert.equal(r.json.sources.captures,2);
      assert.deepEqual(r.json.observed.map(({id,price,source})=>[id,price,source]).sort(), [
        ["MLB2663269027",30.79,"Captura do Radar"],
        ["MLB7412327376",27.55,"Captura do Radar"],
      ]);
      const other = await req("/api/ml/opportunity-search", cookieB, "POST", {query:"linha encerada loteqa"});
      assert.ok(!other.json.observed?.some(row=>row.id==="MLB2663269027"));
    } finally {
      await db.query('UPDATE "MercadoLivreAccount" SET "tokenExpiresAt"=$2, "accessTokenEncrypted"=$3, "refreshTokenEncrypted"=$4 WHERE id=$1', [accounts[0], old.tokenExpiresAt, old.accessTokenEncrypted, old.refreshTokenEncrypted]);
    }
  });
  await check(
    "page monitoring saves without private API access and stays isolated",
    async () => {
      const r = await req(
        "/api/extension/watchlist",
        "",
        "POST",
        { itemId: pageReading.id, observation: pageReading },
        extensionHeaders(),
      );
      assert.equal(r.status, 200, r.text);
      assert.equal(r.json.trackingMode, "PAGE");
      const a = await req("/api/monitoring/watchlist", cookieA),
        b = await req("/api/monitoring/watchlist", cookieB);
      const item = a.json.items.find((i) => i.mlItemId === pageReading.id);
      assert.equal(item.soldQuantity, 25);
      assert.equal(item.soldIsLowerBound, true);
      assert.equal(item.score, null);
      assert.ok(!b.json.items.some((i) => i.mlItemId === pageReading.id));
      const bad = await req(
        "/api/extension/watchlist",
        "",
        "POST",
        { itemId: "MLBU12345678", observation: pageReading },
        extensionHeaders(),
      );
      assert.equal(bad.status, 400);
      await insert("RadarWatchItem", {
        id: prefix + "api-watch",
        sellerUserId: prefix + "100",
        mlItemId: "MLB999000001",
        title: "API existente",
        currentPrice: 100,
        score: 80,
        active: true,
        updatedAt: now,
      });
      const preserve = await req(
        "/api/extension/watchlist",
        "",
        "POST",
        {
          itemId: "MLB999000001",
          observation: {
            ...pageReading,
            id: "MLB999000001",
            referenceKind: "ITEM",
            price: 99,
          },
        },
        extensionHeaders(),
      );
      assert.equal(preserve.status, 200, preserve.text);
      assert.equal(preserve.json.trackingMode, "API");
      assert.equal(Number(preserve.json.watchItem.currentPrice), 100);
    },
  );
  await check(
    "revisiting a watched page updates price and marks missing counters unknown",
    async () => {
      const r = await req(
        "/api/extension/observations",
        "",
        "POST",
        {
          page: "product",
          items: [
            { ...pageReading, price: 19.9, soldLower: null, soldLabel: null },
          ],
        },
        extensionHeaders(),
      );
      assert.equal(r.status, 200, r.text);
      const list = await req(
        "/api/extension/watchlist",
        "",
        "GET",
        undefined,
        extensionHeaders(),
      );
      const item = list.json.items.find((i) => i.mlItemId === pageReading.id);
      assert.equal(item.currentPrice, 19.9);
      assert.equal(item.soldQuantity, null);
      assert.equal(item.trackingMode, "PAGE");
      assert.ok(item.snapshots.length >= 2);
    },
  );
  await check(
    "price range uses workspace observations when catalogue access is denied",
    async () => {
      const readings = [20, 30, 40].map((price, i) => ({
        ...pageReading,
        id: "MLBU800000000" + i,
        price,
      }));
      const obs = await req(
        "/api/extension/observations",
        "",
        "POST",
        { page: "search", query: "Fio cordone", items: readings },
        extensionHeaders(),
      );
      assert.equal(obs.status, 200, obs.text);
      const r = await req(
        "/api/extension/market?" +
          new URLSearchParams({
            title: pageReading.title,
            itemId: pageReading.id,
            currentPrice: "17.9",
          }),
        "",
        "GET",
        undefined,
        extensionHeaders(),
      );
      assert.equal(r.status, 200, r.text);
      assert.equal(r.json.apiStatus, 403);
      assert.equal(r.json.market.count, 3);
      assert.equal(r.json.market.median, 30);
      assert.ok(
        r.json.competitors.every(
          (i) => i.source === "OBSERVED_PAGE" && i.id !== "MLB999000001",
        ),
      );
      assert.equal(r.json.needsReview, true);
    },
  );
  const simulation = {
    itemId: pageReading.id,
    title: pageReading.title,
    salePrice: 17.9,
    supplierPrice: 10.9,
    listingType: "PREMIUM",
  };
  await check(
    "catalog analytics measures a dated sample and never calls it unique catalog visitors",
    async () => {
      const response = await req(
        "/api/extension/item?id=MLB999000001&kind=ITEM&catalogProductId=MLB88800001&analyticsOnly=1",
        "",
        "GET",
        undefined,
        extensionHeaders(),
      );
      assert.equal(response.status, 200, response.text);
      const analytics = response.json.analytics,
        c = analytics.catalog;
      assert.equal(analytics.itemVisits.perDay, 20);
      assert.deepEqual(analytics.visitSales.salesPer30Days, { low: 7, high: 30 });
      assert.match(analytics.visitSales.formula, /visitas em 30 dias/);
      assert.equal(c.offersObserved, 5);
      assert.equal(c.totalReported, 52);
      assert.equal(c.fullOffersObserved, 2);
      assert.equal(c.visitsSample.offersMeasured, 5);
      assert.equal(c.visitsSample.perDay, 76);
      assert.ok(Math.abs(c.visitsSample.fullVisitSharePercent - 55) < 1e-8);
      assert.match(c.note, /não são visitantes únicos/);
      const unavailable = await req(
        "/api/extension/item?id=MLB777777777&kind=ITEM&catalogProductId=MLB7777777&analyticsOnly=1",
        "",
        "GET",
        undefined,
        extensionHeaders(),
      );
      assert.equal(unavailable.json.analytics.itemVisits, null);
      assert.equal(unavailable.json.analytics.catalog.offersObserved, null);
      assert.equal(unavailable.json.analytics.catalog.visitsSample, null);
    },
  );
  const shippingPackage = {
    weightGrams: 500,
    heightCm: 10,
    widthCm: 15,
    lengthCm: 20,
    freeShipping: true,
  };
  await check(
    "package shipping quotes use each client's account and remain estimates",
    async () => {
      const payload = {
        ...simulation,
        salePrice: 100,
        supplierPrice: 40,
        taxPercent: 6,
        listingType: "CLASSIC",
        shippingPackage,
        logisticType: "drop_off",
      };
      const response = await req(
        "/api/extension/profitability",
        "",
        "POST",
        payload,
        extensionHeaders(),
      );
      assert.equal(response.status, 200, response.text);
      assert.equal(response.json.fees.shippingCost, 6.85);
      assert.deepEqual(response.json.shippingDiscount, {
        rate: 0.5,
        baseAmount: 13.7,
      });
      assert.equal(
        response.json.shippingSource,
        "MERCADO_LIVRE_PACKAGE_ESTIMATE",
      );
      assert.equal(response.json.shippingKnown, false);
      assert.equal(response.json.shippingEstimated, true);
      assert.equal(response.json.result.profit, 31.15);
      assert.equal(response.json.availability, "ASSUMED");
      const automatic = await req(
        "/api/extension/profitability",
        "",
        "POST",
        { ...payload, itemId: "MLB999000002", shippingPackage: undefined },
        extensionHeaders(),
      );
      assert.equal(automatic.status, 200, automatic.text);
      assert.equal(automatic.json.shippingEstimated, true);
      assert.equal(automatic.json.shippingPackageSource, "ITEM_API");
      assert.equal(automatic.json.fees.shippingCost, 6.85);
      const other = await req(
        "/api/extension/profitability",
        "",
        "POST",
        payload,
        { authorization: "Bearer " + extensionBToken },
      );
      assert.equal(other.status, 200, other.text);
      assert.equal(other.json.fees.shippingCost, 9.85);
      const missing = await req(
        "/api/extension/profitability",
        "",
        "POST",
        {
          ...payload,
          shippingPackage: { ...shippingPackage, weightGrams: 99999 },
        },
        extensionHeaders(),
      );
      // Sem cotação de frete, o custo fica desconhecido e bloqueia resultado final.
      assert.equal(missing.json.shippingSource, "UNAVAILABLE");
      assert.equal(missing.json.fees.shippingCost, null);
      assert.equal(missing.json.shippingPending, true);
      assert.equal(missing.json.availability, "PARTIAL");
      assert.ok(missing.json.assumptions.some((a) => a.field === "shippingCost" && a.material));
      assert.equal(missing.json.result, null);
      const invalid = await req(
        "/api/extension/profitability",
        "",
        "POST",
        {
          ...payload,
          shippingPackage: { ...shippingPackage, weightGrams: 0.5 },
        },
        extensionHeaders(),
      );
      assert.equal(invalid.status, 400);
    },
  );
  await check(
    "reviewed snapshots preserve supplier and Ads assumptions without becoming realized profit or crossing clients",
    async () => {
      const payload = {
        ...simulation,
        itemId: "MLB999000002",
        salePrice: 100,
        supplierPrice: 40,
        taxPercent: 6,
        listingType: "CLASSIC",
        shippingPackage,
        advertising: { roasTarget: 5, attributedSalesPercent: 20 },
      };
      const response = await req(
        "/api/extension/profitability",
        "",
        "POST",
        payload,
        extensionHeaders(),
      );
      assert.equal(response.json.adsSimulation.costPerSale, 4);
      assert.equal(response.json.adsSimulation.profitAfterAds, 27.15);
      const changed = await req(
        "/api/extension/profitability",
        "",
        "POST",
        { ...payload, save: true, saveMode: "SNAPSHOT", expectedProfit: 1 },
        extensionHeaders(),
      );
      assert.equal(changed.status, 409);
      const saved = await req(
        "/api/extension/profitability",
        "",
        "POST",
        {
          ...payload,
          save: true,
          saveMode: "SNAPSHOT",
          expectedProfit: 31.15,
          supplierName: "Fornecedor teste",
        },
        extensionHeaders(),
      );
      assert.equal(saved.status, 200, saved.text);
      assert.ok(saved.json.savedAnalysisId);
      const list = await req("/api/analyses", cookieA);
      const row = list.json.analyses.find(
        (item) => item.id === saved.json.savedAnalysisId,
      );
      assert.equal(row.source, "EXTENSION_SIMULATION");
      assert.equal(row.productId, null);
      assert.equal(row.supplier, "Fornecedor teste");
      assert.equal(row.profit, 31.15);
      assert.equal(
        row.metadata.shippingSource,
        "MERCADO_LIVRE_PACKAGE_ESTIMATE",
      );
      assert.equal(row.metadata.adsSimulation.profitAfterAds, 27.15);
      const other = await req("/api/analyses", cookieB);
      assert.ok(other.json.analyses.every((item) => item.id !== row.id));
      const removed = await req(
        "/api/analyses?id=" + row.id,
        cookieB,
        "DELETE",
      );
      assert.equal(removed.status, 404);
    },
  );
  await check(
    "missing tax or freight stays unknown and blocks reverse profitability until confirmed",
    async () => {
      const r = await req(
        "/api/extension/profitability",
        "",
        "POST",
        { ...simulation, quoteOnly: true },
        extensionHeaders(),
      );
      assert.equal(r.status, 200, r.text);
      assert.equal(r.json.result, null);
      assert.ok(r.json.needs.includes("shippingCost"));
      assert.equal(r.json.feeSource, "MERCADO_LIVRE_API");
      const fields = r.json.assumptions.map((a) => a.field).sort();
      assert.deepEqual(fields, ["shippingCost", "taxPercent"]);
      assert.match(r.json.assumptions.find((a) => a.field === "shippingCost").text, /não confirmam frete zero/);
      const { supplierPrice, ...withoutCost } = simulation;
      assert.ok(supplierPrice > 0);
      const incompleteReverse = await req("/api/extension/profitability", "", "POST", withoutCost, extensionHeaders());
      assert.equal(incompleteReverse.json.availability, "PARTIAL");
      assert.equal(incompleteReverse.json.reverse, null);
      const completeReversePayload = { ...withoutCost, shippingCost: 0, taxPercent: 4 };
      const reverse = await req("/api/extension/profitability", "", "POST", completeReversePayload, extensionHeaders());
      assert.equal(reverse.status, 200, reverse.text);
      assert.equal(reverse.json.availability, "REVERSE");
      assert.equal(reverse.json.result, null);
      assert.ok(reverse.json.reverse.breakEven >= reverse.json.reverse.forTargetMargin);
      assert.equal(reverse.json.reverse.targetMarginPercent, 20);
      assert.equal(reverse.json.reverse.targetRoiPercent, 30);
      assert.ok(reverse.json.reverse.maximumSupplierCost <= reverse.json.reverse.forTargetMargin);
      assert.ok(reverse.json.reverse.maximumSupplierCost <= reverse.json.reverse.forTargetRoi);
      const saveReverse = await req("/api/extension/profitability", "", "POST", { ...completeReversePayload, save: true }, extensionHeaders());
      assert.equal(saveReverse.status, 422);
      // A calculadora do site usa a mesma regra da extensão.
      assert.equal((await req("/api/calculator", "", "POST", withoutCost)).status, 401);
      const web = await req("/api/calculator", cookieA, "POST", completeReversePayload);
      assert.equal(web.status, 200, web.text);
      assert.equal(web.json.availability, "REVERSE");
      assert.deepEqual(web.json.reverse, reverse.json.reverse);
    },
  );
  await check(
    "manual fees and explicit zero freight calculate correctly without competitor API",
    async () => {
      const r = await req(
        "/api/extension/profitability",
        "",
        "POST",
        {
          ...simulation,
          taxPercent: 0,
          shippingCost: 0,
          manualFees: { commissionPercent: 16.5, fixedFee: 0 },
        },
        extensionHeaders(),
      );
      assert.equal(r.status, 200, r.text);
      assert.equal(r.json.result.profit, 4.05);
      assert.equal(r.json.feeSource, "MANUAL");
      assert.equal(r.json.shippingKnown, false);
      const save = await req(
        "/api/extension/profitability",
        "",
        "POST",
        {
          ...simulation,
          taxPercent: 0,
          shippingCost: 0,
          manualFees: { commissionPercent: 16.5, fixedFee: 0 },
          save: true,
        },
        extensionHeaders(),
      );
      assert.equal(save.status, 422);
    },
  );
  await check(
    "simulated modality overrides the original listing modality",
    async () => {
      const r = await req(
        "/api/extension/profitability",
        "",
        "POST",
        {
          ...simulation,
          itemId: "MLB999000001",
          salePrice: 100,
          taxPercent: 0,
          shippingCost: 0,
          listingType: "PREMIUM",
        },
        extensionHeaders(),
      );
      assert.equal(r.status, 200, r.text);
      assert.equal(r.json.result.commissionPercent, 16.5);
      assert.equal(r.json.item.listingType, "PREMIUM");
    },
  );
  await check(
    "optional API restrictions do not mark core integration unhealthy",
    async () => {
      const r = await req(
        "/api/integrations/mercadolivre/diagnostics",
        cookieA,
      );
      assert.equal(r.status, 200, r.text);
      assert.equal(r.json.summary.healthy, true);
      assert.equal(
        r.json.checks.find((c) => c.key === "productAds").state,
        "RESTRICTED",
      );
      assert.ok(!r.json.checks.some((c) => c.key === "application"));
      const state = (key) => r.json.checks.find((c) => c.key === key)?.state;
      assert.equal(state("itemPrices"), "AVAILABLE");
      assert.equal(state("questions"), "AVAILABLE");
      assert.equal(state("publicUser"), "AVAILABLE");
      assert.match(r.json.checks.find((c) => c.key === "questions").grant, /Comunicações pré e pós-venda/);
    },
  );
  let secondDeviceToken;
  await check(
    "workspace quota is shared across extension devices",
    async () => {
      const code2 = prefix + "second-authorization-code";
      await insert("RadarExtensionAuthCode", {
        id: prefix + "authcode2",
        codeHash: createHash("sha256").update(code2).digest("base64url"),
        mercadoLivreAccountId: accounts[0],
        codeChallenge: challenge,
        redirectUri:
          "https://" + "a".repeat(32) + ".chromiumapp.org/radar-auth",
        deviceId: "second-device-123456",
        expiresAt: future,
      });
      const token = await req("/api/extension/auth/token", "", "POST", {
        grant_type: "authorization_code",
        code: code2,
        code_verifier: verifier,
        redirect_uri:
          "https://" + "a".repeat(32) + ".chromiumapp.org/radar-auth",
      });
      assert.equal(token.status, 200, token.text);
      secondDeviceToken = token.json.access_token;
      await db.query(
        'UPDATE "RadarWorkspace" SET "dailyRequestLimit"=2 WHERE id=$1',
        [userA.workspaceId],
      );
      await db.query(
        'DELETE FROM "RadarWorkspaceUsage" WHERE "workspaceId"=$1',
        [userA.workspaceId],
      );
      for (const value of [access.access_token, token.json.access_token])
        assert.equal(
          (
            await req("/api/extension/auth/session", "", "GET", undefined, {
              authorization: "Bearer " + value,
            })
          ).status,
          200,
        );
      assert.equal(
        (
          await req("/api/extension/auth/session", "", "GET", undefined, {
            authorization: "Bearer " + access.access_token,
          })
        ).status,
        429,
      );
    },
  );
  await check("concurrent calls respect the shared daily cap", async () => {
    await db.query('DELETE FROM "RadarWorkspaceUsage" WHERE "workspaceId"=$1', [
      userA.workspaceId,
    ]);
    const results = await Promise.all(
      Array.from({ length: 8 }, (_, index) =>
        req("/api/extension/auth/session", "", "GET", undefined, {
          authorization:
            "Bearer " + (index % 2 ? secondDeviceToken : access.access_token),
        }),
      ),
    );
    assert.equal(
      results.filter((r) => r.status === 200).length,
      2,
      JSON.stringify(results.map((r) => r.text)),
    );
    assert.equal(results.filter((r) => r.status === 429).length, 6);
    const used = (
      await db.query(
        'SELECT requests FROM "RadarWorkspaceUsage" WHERE "workspaceId"=$1',
        [userA.workspaceId],
      )
    ).rows;
    assert.equal(used.length, 1);
    assert.equal(used[0].requests, 2);
  });
  await check(
    "suspension immediately revokes web and extension access",
    async () => {
      assert.equal(
        (
          await req("/api/workspace/clients", operator, "PATCH", {
            id: userA.id,
            active: false,
          })
        ).status,
        200,
      );
      assert.equal((await req("/api/workspace", cookieA)).status, 401);
      assert.equal(
        (
          await req("/api/extension/auth/session", "", "GET", undefined, {
            authorization: "Bearer " + access.access_token,
          })
        ).status,
        401,
      );
    },
  );
  await check("logout revokes a copied cookie", async () => {
    assert.equal((await req("/api/auth/logout", cookieB, "POST")).status, 200);
    assert.equal((await req("/api/workspace", cookieB)).status, 401);
  });
  if (process.env.RADAR_QA_SCREENSHOTS) {
    await req("/api/workspace/clients", operator, "PATCH", {
      id: userA.id,
      active: true,
    });
    const fresh = await login(emailA);
    await db.query(
      'UPDATE "RadarWorkspace" SET "dailyRequestLimit"=500 WHERE id=$1',
      [userA.workspaceId],
    );
    await db.query('DELETE FROM "RadarWorkspaceUsage" WHERE "workspaceId"=$1', [
      userA.workspaceId,
    ]);
    await import(
      process.env.RADAR_QA_BROWSER_MODULE ?? "./intelligence-app-browser.mjs"
    ).then(async ({ runBrowserChecks }) =>
      runBrowserChecks({ base, cookie: fresh, operatorCookie: operator }),
    );
  }
  await check(
    "order sync allocates a shared shipment once and preserves unknown shipping",
    async () => {
      const activated = await req("/api/workspace/clients", operator, "PATCH", {
        id: userA.id,
        active: true,
      });
      assert.equal(activated.status, 200, activated.text);
      const fresh = await login(emailA);
      const r = await req("/api/ml/sales?days=30&refresh=1", fresh);
      assert.equal(r.status, 200, r.text);
      const rows = (
        await db.query(
          'SELECT "mlOrderId",profit,"shippingCost","profitabilityStatus" FROM "MercadoLivreOrder" WHERE "mlOrderId"=ANY($1::text[])',
          [
            [
              prefix + "pack-a",
              prefix + "pack-b",
              prefix + "missing-shipping",
              prefix + "cancelled",
            ],
          ],
        )
      ).rows;
      assert.equal(rows.length, 4);
      const packed = rows.filter((o) => o.mlOrderId.includes("pack-"));
      assert.equal(
        packed.reduce((s, o) => s + Number(o.shippingCost), 0),
        20,
      );
      assert.equal(
        packed.reduce((s, o) => s + Number(o.profit), 0),
        150,
      );
      assert.equal(
        rows.find((o) => o.mlOrderId === prefix + "missing-shipping").profit,
        null,
      );
      assert.equal(
        rows.find((o) => o.mlOrderId === prefix + "cancelled").profit,
        null,
      );
    },
  );
  console.log(`HTTP_SMOKE_OK ${checks} checks`);
} catch (error) {
  console.error(logs.slice(-5000));
  throw error;
} finally {
  child.kill("SIGTERM");
  await db.end();
}
