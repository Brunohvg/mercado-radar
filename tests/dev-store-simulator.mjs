// Simulador de loja do Mercado Livre só para testes locais e auditoria visual.
// Carregue com NODE_OPTIONS="--import ./tests/dev-store-simulator.mjs" em um banco isolado.
// Gera ~120 dias de pedidos, anúncios com variações, visitas, Ads, perguntas e reputação
// com o mesmo formato da API oficial. Nunca é carregado pela aplicação em produção.
import { appendFileSync } from "node:fs";

if (process.env.RADAR_TEST_DATABASE !== "1")
  throw new Error("O simulador exige RADAR_TEST_DATABASE=1 (banco isolado).");

const SELLER = Number(process.env.RADAR_SIM_SELLER || 175000001);
const LOG = process.env.RADAR_SIM_LOG || "";
const DAY = 86_400_000;
const original = globalThis.fetch;

function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rand = rng(20261203);
const poisson = (lambda) => {
  const l = Math.exp(-lambda);
  let k = 0, p = 1;
  do { k++; p *= rand(); } while (p > l);
  return k - 1;
};
const round2 = (v) => Math.round(v * 100) / 100;

// Anúncios: preço, estoque, vendas/dia, visitas/dia, idade, extras.
const LISTINGS = [
  { id: "MLB4100000001", title: "Kit 50 Ilhós Nº 54 Dourado com Aplicador", price: 39.9, stock: 84, rate: 2.4, visits: 95, age: 400, cat: "MLB269953", type: "gold_special", ads: true },
  { id: "MLB4100000002", title: "Kit 100 Ilhós Nº 54 Prata com Aplicador", price: 64.9, stock: 3, rate: 1.6, visits: 70, age: 380, cat: "MLB269953", type: "gold_special", ads: true },
  { id: "MLB4100000003", title: "Alicate Aplicador de Ilhós Profissional", price: 89.9, stock: 22, rate: 0.9, visits: 60, age: 300, cat: "MLB269954", type: "gold_pro", ads: true, catalog: "MLB19000001" },
  { id: "MLB4100000004", title: "Linha Encerada 1mm 100m Preta", price: 24.9, stock: 140, rate: 3.1, visits: 120, age: 500, cat: "MLB270100", type: "gold_special", family: "FAM-LINHA" , variant: "Preta" },
  { id: "MLB4100000005", title: "Linha Encerada 1mm 100m Marrom", price: 24.9, stock: 60, rate: 1.2, visits: 50, age: 500, cat: "MLB270100", type: "gold_special", family: "FAM-LINHA", variant: "Marrom" },
  { id: "MLB4100000006", title: "Linha Encerada 1mm 100m Branca", price: 24.9, stock: 0, rate: 0.6, visits: 25, age: 500, cat: "MLB270100", type: "gold_special", family: "FAM-LINHA", variant: "Branca" },
  { id: "MLB4100000007", title: "Kit Costura Couro 12 Peças Iniciante", price: 129.9, stock: 15, rate: 0.5, visits: 80, age: 200, cat: "MLB270200", type: "gold_pro", ads: true, drop: true },
  { id: "MLB4100000008", title: "Agulha para Couro Ponta Triangular 10un", price: 14.9, stock: 300, rate: 4.2, visits: 160, age: 700, cat: "MLB270201", type: "gold_special" },
  { id: "MLB4100000009", title: "Cola de Contato para Couro 750ml", price: 49.9, stock: 45, rate: 0, visits: 12, age: 260, cat: "MLB270202", type: "gold_special" },
  { id: "MLB4100000010", title: "Riscador Prateado para Couro", price: 19.9, stock: 70, rate: 0.05, visits: 8, age: 240, cat: "MLB270203", type: "gold_special" },
  { id: "MLB4100000011", title: "Bancada Riscadora de Couro Madeira", price: 189.9, stock: 6, rate: 0.25, visits: 40, age: 90, cat: "MLB270204", type: "gold_pro", status: "paused" },
  { id: "MLB4100000012", title: "Fivela Metal Niquelada 30mm 10un", price: 32.9, stock: 90, rate: 1.0, visits: 45, age: 20, cat: "MLB270205", type: "gold_special" },
  { id: "MLB4100000013", title: "Rebite Duplo 9mm Dourado 100un", price: 27.9, stock: 0, rate: 0.8, visits: 30, age: 600, cat: "MLB270206", type: "gold_special", status: "closed" },
  { id: "MLB4100000014", title: "Tinta para Borda de Couro 100ml Preta", price: 59.9, stock: 33, rate: 0.7, visits: 55, age: 150, cat: "MLB270207", type: "gold_special", ads: true },
];
const now = Date.now();
const byId = new Map(LISTINGS.map((l) => [l.id, l]));
const fee = (l) => round2(l.price * (l.type === "gold_pro" ? 0.17 : 0.12) + (l.price < 79 ? (l.price < 29 ? 6.25 : l.price < 50 ? 6.5 : 6.75) : 0));
const shipCost = (l, qty) => (l.price * qty >= 79 ? round2(18.9 + qty * 2) : round2(4.5 + qty));

// Pedidos de 120 dias.
const ORDERS = [];
let seq = 2000000000001;
for (let d = 120; d >= 0; d--) {
  for (const l of LISTINGS) {
    if (l.age < d) continue;
    let r = l.rate;
    if (l.drop && d < 8) r *= 0.15;
    if (l.status === "closed" && d < 25) r = 0;
    if (l.status === "paused" && d < 10) r = 0;
    const n = poisson(r);
    for (let i = 0; i < n; i++) {
      const created = new Date(now - d * DAY - Math.floor(rand() * DAY * 0.95));
      if (created.getTime() > now) continue;
      const qty = rand() < 0.82 ? 1 : rand() < 0.7 ? 2 : 3;
      const roll = rand();
      const status = roll < 0.04 ? "cancelled" : roll < 0.055 && d > 1 ? "paid" : "paid";
      const refunded = roll >= 0.04 && roll < 0.06 && d > 3;
      const id = seq++;
      const total = round2(l.price * qty);
      ORDERS.push({
        id,
        status,
        status_detail: null,
        date_created: created.toISOString(),
        date_closed: created.toISOString(),
        last_updated: created.toISOString(),
        currency_id: "BRL",
        total_amount: total,
        paid_amount: total,
        pack_id: null,
        buyer: { id: 900000 + (id % 7000), nickname: "COMPRADOR" + (id % 7000) },
        seller: { id: SELLER },
        shipping: { id: 4300000000000 + (id % 1e9) },
        tags: refunded ? ["paid", "not_delivered"] : ["paid", "delivered"],
        payments: [{
          id: id + 1, status: status === "cancelled" ? "cancelled" : refunded ? "refunded" : "approved",
          status_detail: refunded ? "refunded" : "accredited",
          transaction_amount: total, total_paid_amount: total, transaction_amount_refunded: refunded ? total : 0,
          date_approved: created.toISOString(),
        }],
        order_items: [{
          item: { id: l.id, title: l.title, seller_sku: "SKU-" + l.id.slice(-4), variation_id: null, category_id: l.cat },
          quantity: qty, unit_price: l.price, full_unit_price: l.price, sale_fee: fee(l), listing_type_id: l.type, currency_id: "BRL",
        }],
        _refunded: refunded,
        _ship: shipCost(l, qty),
        _listing: l.id,
      });
    }
  }
}
const ordersById = new Map(ORDERS.map((o) => [String(o.id), o]));
const shipToOrder = new Map(ORDERS.map((o) => [String(o.shipping.id), o]));

function soldOf(id) { return ORDERS.filter((o) => o._listing === id && o.status === "paid").reduce((s, o) => s + o.order_items[0].quantity, 0); }
function itemBody(l) {
  const created = new Date(now - l.age * DAY).toISOString();
  return {
    id: l.id, site_id: "MLB", title: l.title, seller_id: SELLER, category_id: l.cat, price: l.price, base_price: l.price,
    original_price: null, currency_id: "BRL", initial_quantity: l.stock + soldOf(l.id), available_quantity: l.stock,
    sold_quantity: soldOf(l.id) + 40, buying_mode: "buy_it_now", listing_type_id: l.type, condition: "new",
    permalink: `https://produto.mercadolivre.com.br/${l.id.replace("MLB", "MLB-")}-produto-_JM`,
    thumbnail: "http://http2.mlstatic.com/D_NQ_NP_000000-MLB0000000000_000000-I.jpg",
    pictures: [{ id: "p1", url: "http://http2.mlstatic.com/D_NQ_NP_000000-MLB0000000000_000000-O.jpg" }],
    status: l.status ?? (l.stock === 0 ? "paused" : "active"), sub_status: l.stock === 0 ? ["out_of_stock"] : [],
    date_created: created, last_updated: new Date(now - 3 * DAY).toISOString(),
    catalog_product_id: l.catalog ?? null, catalog_listing: Boolean(l.catalog),
    user_product_id: l.family ? "MLBU" + l.id.slice(-6) : null, family_id: l.family ?? null, family_name: l.family ? "Linha Encerada 1mm 100m" : null,
    seller_custom_field: "SKU-" + l.id.slice(-4), health: 0.8,
    shipping: { mode: "me2", free_shipping: l.price >= 79, logistic_type: "xd_drop_off", local_pick_up: false, dimensions: "12x10x8,300" },
    attributes: [
      { id: "BRAND", name: "Marca", value_name: "Vidalys" },
      { id: "MODEL", name: "Modelo", value_name: l.title.split(" ").slice(0, 3).join(" ") },
      { id: "SELLER_SKU", name: "SKU", value_name: "SKU-" + l.id.slice(-4) },
      ...(l.variant ? [{ id: "COLOR", name: "Cor", value_name: l.variant }] : []),
    ],
    variations: [], tags: ["good_quality_thumbnail"], warranty: "Garantia do vendedor: 30 dias",
  };
}
function visitsPerDay(l, d) {
  let v = l.visits;
  if (l.drop && d < 8) v *= 0.4;
  return Math.max(0, Math.round(v * (0.75 + rand() * 0.5)));
}
function adMetrics(l, days) {
  const clicks = Math.round(l.visits * 0.25 * days);
  const cost = round2(clicks * (l.price > 80 ? 0.85 : 0.42));
  const units = Math.round(l.rate * 0.35 * days);
  const amount = round2(units * l.price);
  return {
    clicks, prints: clicks * 38, ctr: 2.6, cost, cpc: clicks ? round2(cost / clicks) : 0, acos: amount ? round2((cost / amount) * 100) : 0,
    direct_amount: round2(amount * 0.8), indirect_amount: round2(amount * 0.2), total_amount: amount,
    direct_units_quantity: Math.round(units * 0.8), indirect_units_quantity: units - Math.round(units * 0.8), units_quantity: units,
    direct_items_quantity: Math.round(units * 0.8), indirect_items_quantity: units - Math.round(units * 0.8), advertising_items_quantity: units,
    organic_units_quantity: Math.round(l.rate * days * 0.65), organic_units_amount: round2(l.rate * days * 0.65 * l.price), organic_items_quantity: Math.round(l.rate * days * 0.65),
    cvr: clicks ? round2((units / clicks) * 100) : 0, roas: cost ? round2(amount / cost) : 0, sov: 12, tacos: 6,
  };
}
const daysBetween = (from, to) => Math.max(1, Math.round((Date.parse(to) - Date.parse(from)) / DAY) + 1);
const QUESTIONS = [
  { id: 13000000001, item_id: "MLB4100000001", text: "Serve para lona de caminhão?", hoursAgo: 3 },
  { id: 13000000002, item_id: "MLB4100000007", text: "Vem com manual? Nunca costurei couro.", hoursAgo: 20 },
  { id: 13000000003, item_id: "MLB4100000004", text: "Tem na cor azul marinho?", hoursAgo: 50 },
];

const json = (value, status = 200) => new Response(JSON.stringify(value), { status, headers: { "content-type": "application/json" } });
const notFound = (path) => {
  if (LOG) appendFileSync(LOG, "MISS " + path + "\n");
  return json({ message: "not_found", error: "not_found", status: 404 }, 404);
};

function handle(url, init) {
  const p = url.pathname;
  const q = url.searchParams;
  const method = (init?.method ?? "GET").toUpperCase();
  if (LOG) appendFileSync(LOG, method + " " + p + url.search + "\n");
  let m;
  if (p === "/oauth/token") return json({ access_token: "sim-access", refresh_token: "sim-refresh", expires_in: 21600, user_id: SELLER, scope: "offline_access read write" });
  if (p === "/users/me" || p === `/users/${SELLER}`)
    return json({
      id: SELLER, nickname: "LOJA_SIMULADA", registration_date: "2021-03-10T10:00:00.000-03:00", user_type: "normal", site_id: "MLB",
      address: { city: "Belo Horizonte", state: "BR-MG" }, tags: ["normal"], permalink: "http://perfil.mercadolivre.com.br/LOJA_SIMULADA",
      seller_reputation: {
        level_id: "4_light_green", power_seller_status: null,
        transactions: { total: 2140, completed: 2050, canceled: 90, period: "historic", ratings: { positive: 0.95, negative: 0.03, neutral: 0.02 } },
        metrics: {
          sales: { period: "60 days", completed: 410 },
          claims: { period: "60 days", rate: 0.012, value: 5 },
          delayed_handling_time: { period: "60 days", rate: 0.07, value: 29 },
          cancellations: { period: "60 days", rate: 0.004, value: 2 },
        },
      },
    });
  if ((m = p.match(/^\/users\/(\d+)\/items\/search$/))) {
    let ids = LISTINGS.map((l) => l.id);
    if (q.get("status")) ids = ids.filter((id) => itemBody(byId.get(id)).status === q.get("status"));
    const off = Number(q.get("offset") || 0), lim = Number(q.get("limit") || 50);
    return json({ seller_id: String(SELLER), paging: { total: ids.length, offset: off, limit: lim }, results: ids.slice(off, off + lim) });
  }
  if (p === "/items/bulk" || p === "/items") {
    const ids = (q.get("ids") || "").split(",").filter(Boolean);
    return json(ids.map((id) => byId.has(id) ? (p === "/items" ? { code: 200, body: itemBody(byId.get(id)) } : { id, status_code: 200, body: itemBody(byId.get(id)) }) : (p === "/items" ? { code: 404, body: { id } } : { id, status_code: 404 })));
  }
  if ((m = p.match(/^\/items\/(MLB\d+)$/))) {
    const l = byId.get(m[1]);
    if (!l) return notFound(p);
    if (method === "PUT") return json({ ...itemBody(l), ...JSON.parse(String(init?.body || "{}")) });
    return json(itemBody(l));
  }
  if ((m = p.match(/^\/items\/(MLB\d+)\/prices$/))) {
    const l = byId.get(m[1]);
    if (!l) return notFound(p);
    return json({ id: l.id, prices: [{ id: "1", type: "standard", amount: l.price, regular_amount: null, currency_id: "BRL", conditions: { context_restrictions: [], min_purchase_unit: 1 } }] });
  }
  if ((m = p.match(/^\/items\/(MLB\d+)\/description$/))) return json({ plain_text: "Produto de qualidade, pronta entrega." });
  if (p === "/visits/items") {
    const out = {};
    for (const id of (q.get("ids") || "").split(",")) { const l = byId.get(id); if (l) out[id] = Math.round(l.visits * Math.min(l.age, 365) * 0.9); }
    return json(out);
  }
  if ((m = p.match(/^\/items\/(MLB\d+)\/visits\/time_window$/))) {
    const l = byId.get(m[1]);
    if (!l) return notFound(p);
    const last = Number(q.get("last") || 30);
    const ending = q.get("ending") ? Date.parse(q.get("ending")) : now;
    const results = [];
    for (let d = last - 1; d >= 0; d--) {
      const day = new Date(ending - d * DAY);
      const ago = Math.round((now - day.getTime()) / DAY);
      results.push({ date: day.toISOString().slice(0, 10) + "T00:00:00Z", total: l.age < ago ? 0 : visitsPerDay(l, ago), visits_detail: [] });
    }
    const total = results.reduce((s, r) => s + r.total, 0);
    return json({ item_id: l.id, date_from: new Date(ending - last * DAY).toISOString(), date_to: new Date(ending).toISOString(), total_visits: total, last, unit: "day", results });
  }
  if ((m = p.match(/^\/users\/(\d+)\/items_visits\/time_window$/))) return json({ user_id: SELLER, total_visits: 800, results: [] });
  if (p === "/orders/search") {
    const from = q.get("order.date_created.from") ? Date.parse(q.get("order.date_created.from")) : 0;
    const to = q.get("order.date_created.to") ? Date.parse(q.get("order.date_created.to")) : Infinity;
    const all = ORDERS.filter((o) => { const t = Date.parse(o.date_created); return t >= from && t <= to; })
      .sort((a, b) => (q.get("sort") === "date_desc" ? Date.parse(b.date_created) - Date.parse(a.date_created) : Date.parse(a.date_created) - Date.parse(b.date_created)));
    const off = Number(q.get("offset") || 0), lim = Math.min(Number(q.get("limit") || 50), 51);
    return json({ query: "", results: all.slice(off, off + lim).map(publicOrder), paging: { total: all.length, offset: off, limit: lim } });
  }
  if ((m = p.match(/^\/orders\/(\d+)$/))) { const o = ordersById.get(m[1]); return o ? json(publicOrder(o)) : notFound(p); }
  if ((m = p.match(/^\/orders\/(\d+)\/shipments$/))) { const o = ordersById.get(m[1]); return o ? json({ id: o.shipping.id, status: "delivered", substatus: null, order_cost: o.total_amount, base_cost: o._ship }) : notFound(p); }
  if ((m = p.match(/^\/shipments\/(\d+)\/costs$/))) { const o = shipToOrder.get(m[1]); return o ? json({ gross_amount: o._ship, receiver: { cost: 0 }, senders: [{ id: SELLER, cost: o._ship, promoted_amount: 0 }] }) : notFound(p); }
  if ((m = p.match(/^\/shipments\/(\d+)\/items$/))) { const o = shipToOrder.get(m[1]); return o ? json([{ item_id: o._listing, quantity: 1, order_id: o.id, sender_id: SELLER }]) : notFound(p); }
  if ((m = p.match(/^\/shipments\/(\d+)$/))) { const o = shipToOrder.get(m[1]); return o ? json({ id: o.shipping.id, status: "delivered", order_id: o.id, logistic_type: "xd_drop_off" }) : notFound(p); }
  if (p === "/questions/search") {
    if (q.get("seller_id")) {
      const qs = QUESTIONS.map((x) => ({ id: x.id, item_id: x.item_id, seller_id: SELLER, text: x.text, status: "UNANSWERED", date_created: new Date(now - x.hoursAgo * 3600_000).toISOString() }));
      return json({ total: qs.length, limit: 50, questions: qs });
    }
    const item = q.get("item");
    return json({ total: 2, questions: [
      { id: 1, item_id: item, text: "Qual o tamanho?", status: "ANSWERED", date_created: new Date(now - 9 * DAY).toISOString(), answer: { text: "Medidas na descrição.", date_created: new Date(now - 9 * DAY).toISOString() } },
      { id: 2, item_id: item, text: "Chega rápido em SP?", status: "ANSWERED", date_created: new Date(now - 20 * DAY).toISOString(), answer: { text: "Sim, 2 dias.", date_created: new Date(now - 20 * DAY).toISOString() } },
    ] });
  }
  if ((m = p.match(/^\/questions\/(\d+)$/))) { const x = QUESTIONS.find((y) => String(y.id) === m[1]); return x ? json({ id: x.id, item_id: x.item_id, seller_id: SELLER, text: x.text, status: "UNANSWERED", date_created: new Date(now - x.hoursAgo * 3600_000).toISOString() }) : notFound(p); }
  if (p === "/answers" && method === "POST") return json({ id: 1, status: "ANSWERED" });
  if ((m = p.match(/^\/reviews\/item\/(MLB\d+)$/))) return json({ paging: { total: 12 }, rating_average: 4.6, rating_levels: { one_star: 0, two_star: 1, three_star: 1, four_star: 2, five_star: 8 }, reviews: [{ id: 1, rate: 2, title: "Veio faltando", content: "Veio faltando peça no kit", date_created: new Date(now - 10 * DAY).toISOString() }] });
  if (p === "/advertising/advertisers") return json({ advertisers: [{ advertiser_id: 77001, site_id: "MLB", advertiser_name: "LOJA_SIMULADA", account_name: "LOJA_SIMULADA" }] });
  if ((m = p.match(/^\/advertising\/MLB\/advertisers\/(\d+)\/product_ads\/campaigns\/search$/))) {
    const days = daysBetween(q.get("date_from"), q.get("date_to"));
    const sum = (k) => LISTINGS.filter((l) => l.ads).reduce((s, l) => s + adMetrics(l, days)[k], 0);
    return json({ paging: { total: 1, offset: 0, limit: 50 }, results: [{ id: 351001, name: "Campanha principal", status: "active", budget: 25, strategy: "profitability", acos_target: 15, metrics: { cost: round2(sum("cost")), clicks: sum("clicks"), prints: sum("prints"), total_amount: round2(sum("total_amount")), direct_amount: round2(sum("direct_amount")), units_quantity: sum("units_quantity"), direct_units_quantity: sum("direct_units_quantity"), acos: 14 } }], metrics_summary: { cost: round2(sum("cost")), clicks: sum("clicks"), total_amount: round2(sum("total_amount")) } });
  }
  if ((m = p.match(/^\/advertising\/MLB\/advertisers\/(\d+)\/product_ads\/ad_groups\/search$/))) {
    const days = daysBetween(q.get("date_from"), q.get("date_to"));
    const filter = q.get("filters[item_ids]");
    const rows = LISTINGS.filter((l) => l.ads && (!filter || filter.split(",").includes(l.id))).map((l, i) => ({ id: 880000 + i, ad_group_external_id: l.id, item_id: l.id, campaign_id: 351001, status: "active", title: l.title, metrics: adMetrics(l, days) }));
    return json({ paging: { total: rows.length, offset: 0, limit: 800 }, results: rows, metrics_summary: {} });
  }
  if ((m = p.match(/^\/advertising\/MLB\/product_ads\/ad_groups\/([^/]+)\/ads$/))) return json({ paging: { total: 0 }, results: [] });
  if (p.startsWith("/advertising/") || p.startsWith("/marketplace/advertising/")) return method === "PUT" ? json({ ok: true }) : notFound(p);
  if ((m = p.match(/^\/seller-promotions\/users\/(\d+)$/))) return json({ results: [{ id: "DEAL-SIM-1", type: "DEAL", status: "candidate", name: "Black Friday Casa e Hobby", start_date: new Date(now + 2 * DAY).toISOString(), finish_date: new Date(now + 9 * DAY).toISOString(), deadline_date: new Date(now + DAY).toISOString() }], paging: { total: 1 } });
  if ((m = p.match(/^\/seller-promotions\/promotions\/([^/]+)\/items$/))) return json({ results: LISTINGS.slice(0, 4).map((l) => ({ id: l.id, status: "candidate", price: l.price, original_price: l.price, max_discounted_price: round2(l.price * 0.95), min_discounted_price: round2(l.price * 0.7), suggested_discounted_price: round2(l.price * 0.85) })), paging: { total: 4 } });
  if ((m = p.match(/^\/seller-promotions\/items\/(MLB\d+)$/))) return json([]);
  if ((m = p.match(/^\/items\/(MLB\d+)\/price_to_win$/))) { const l = byId.get(m[1]); return l?.catalog ? json({ item_id: l.id, current_price: l.price, price_to_win: round2(l.price * 0.96), status: "competing", competitors_sharing_first_place: 0, visit_share: "medium", consistent: true, reason: [], winner: { item_id: "MLB5999999999", price: round2(l.price * 0.96) } }) : json({ message: "not catalog" }, 400); }
  if ((m = p.match(/^\/item\/(MLB\d+)\/performance$/))) return json({ entity_id: m[1], score: 72, level: "medium", level_wording: "Profissional", buckets: [] });
  if ((m = p.match(/^\/reputation\/items\/(MLB\d+)\/purchase_experience\/integrators$/))) return json({ item_id: m[1], reputation: { color: "green", text: "Boa", value: 88 }, metrics_details: { problems: [] }, freeze: null });
  if ((m = p.match(/^\/suggestions\/items\/(MLB\d+)\/details$/))) return json({ item_id: m[1], status: "no_suggestion" });
  if ((m = p.match(/^\/highlights\/MLB\/(item|category)\/(\w+)$/))) return json({ query_data: {}, content: [] });
  if (p === "/trends/MLB" || p.startsWith("/trends/MLB/")) return json([{ keyword: "ilhós", url: "" }, { keyword: "kit couro", url: "" }]);
  if ((m = p.match(/^\/categories\/(\w+)$/))) return json({ id: m[1], name: "Artesanato em Couro", path_from_root: [{ id: "MLB1574", name: "Casa, Móveis e Decoração" }, { id: m[1], name: "Artesanato em Couro" }], settings: {} });
  if ((m = p.match(/^\/categories\/(\w+)\/attributes$/))) return json([{ id: "BRAND", name: "Marca", tags: { required: true }, value_type: "string" }]);
  if (p.match(/^\/sites\/MLB\/listing_prices/)) { const price = Number(q.get("price") || 50); return json([{ listing_type_id: q.get("listing_type_id") || "gold_special", sale_fee_amount: round2(price * 0.12 + (price < 79 ? 6.5 : 0)), sale_fee_details: { percentage_fee: 12, fixed_fee: price < 79 ? 6.5 : 0 }, currency_id: "BRL" }]); }
  if (p === "/sites/MLB/domain_discovery/search") return json([{ category_id: "MLB269953", category_name: "Ilhoses", domain_id: "MLB-EYELETS", domain_name: "Ilhoses" }]);
  if (p === "/sites/MLB/search") return json({ message: "forbidden" }, 403);
  if (p === "/products/search") return json({ results: [], paging: { total: 0 } });
  if ((m = p.match(/^\/users\/(\d+)\/shipping_options\/free$/))) return json({ coverage: { all_country: { list_cost: 21.9, currency_id: "BRL" } } });
  if (p.startsWith("/post-purchase/") || p.startsWith("/v1/claims") || p.startsWith("/claims")) return json({ data: [], paging: { total: 0, offset: 0, limit: 50 } });
  if (p.startsWith("/billing/integration/monthly/periods")) return json({ results: [] });
  if (p.startsWith("/myfeeds") || p.startsWith("/missed_feeds")) return json({ messages: [] });
  return notFound(p + url.search);
}
function publicOrder(o) {
  const { _refunded, _ship, _listing, ...rest } = o;
  return rest;
}

globalThis.fetch = async (input, init) => {
  const url = new URL(typeof input === "string" ? input : (input.url ?? String(input)));
  if (url.hostname === "api.mercadolibre.com") return handle(url, init);
  if (url.hostname === "brasilapi.com.br" || url.hostname === "viacep.com.br") return json({}, 404);
  if (url.hostname.endsWith("googleapis.com") || url.hostname === "api.resend.com") return json({ error: "offline" }, 503);
  return original(input, init);
};
