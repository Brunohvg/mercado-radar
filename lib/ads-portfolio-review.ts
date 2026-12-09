import { prisma } from "@/lib/prisma";
import {
  assessSponsorship,
  type Portfolio,
  type PortfolioItem,
  type Sponsorship,
} from "@/lib/ads-portfolio";
import { comparableTitle, priceSample } from "@/lib/market-comparison";
import { ECONOMICS_VERSION } from "@/lib/sales-economics";
import { getWorkspaceSettings } from "@/lib/workspace-settings";
import { ordersHistoryCoverage } from "@/lib/order-sync-coverage";
import { suggestCosts } from "@/lib/cost-family";
import {
  getProductAdsAdvertisers,
  getProductAdsAdGroupAds,
  getProductAdsAdGroups,
  getItemVisitWindow,
  searchMarketplaceWithSource,
  type getMlSession,
} from "@/lib/mercado-livre";

type Session = Awaited<ReturnType<typeof getMlSession>>;
const EVIDENCE_VERSION = 3;
const DAY = 86400000;
const ranks = [
  "Pausar e revisar",
  "Testar Ads",
  "Revisar oferta",
  "Manter",
  "Sem aporte",
  "Aguardar dados",
];

async function sponsorship(
  session: Session,
  advertiser: string | null | undefined,
  itemId: string,
  from: string,
  to: string,
): Promise<Sponsorship> {
  if (advertiser === undefined) return "unknown";
  if (!advertiser) return "none";
  const page = await getProductAdsAdGroups({
    accessToken: session.accessToken,
    siteId: "MLB",
    advertiserId: advertiser,
    itemId,
    dateFrom: from,
    dateTo: to,
  });
  const rows = page.results;
  if (!rows || page.paging?.total !== rows.length) return "unknown";
  if (!rows.length) return "none";
  if (rows.length !== 1) return "group";
  let [row] = rows;
  // Grupo de família (variações juntas): busca o número do próprio item dentro do grupo.
  if (row.ad_group_external_id !== itemId && row.id != null) {
    const ads = await getProductAdsAdGroupAds({
      accessToken: session.accessToken,
      siteId: "MLB",
      adGroupId: String(row.id),
      dateFrom: from,
      dateTo: to,
    }).catch(() => null);
    const own = ads?.results?.filter((a) => String(a.item_id ?? "") === itemId) ?? [];
    if (own.length !== 1) return "group";
    row = { ...own[0], ad_group_external_id: itemId };
  }
  const cost = row.metrics?.cost;
  const direct = row.metrics?.direct_units_quantity;
  if (String(row.status ?? "").toUpperCase() === "PAUSED" && cost === 0) return "none";
  if (
    row.ad_group_external_id !== itemId ||
    !Number.isFinite(cost) ||
    cost < 0 ||
    !Number.isSafeInteger(direct) ||
    direct < 0
  )
    return "group";
  const indirect = row.metrics?.indirect_units_quantity;
  return {
    spent: cost, directUnits: direct,
    indirectUnits: typeof indirect === "number" && Number.isSafeInteger(indirect) && indirect >= 0 ? indirect : null,
  };
}

export async function reviewAdsPortfolio(
  session: Session,
  ttlMs: number,
): Promise<Portfolio> {
  const {
    id: accountId,
    workspaceId,
    mercadoLivreUserId: sellerUserId,
  } = session.account;
  const now = new Date();
  const cached = await prisma.adsPortfolioReview.findUnique({
    where: { accountId },
  });
  const previous = cached?.payload as unknown as Portfolio | undefined;
  if (cached && previous?.evidenceVersion === EVIDENCE_VERSION && now.getTime() - cached.checkedAt.getTime() < ttlMs) {
    // Vendas ou anúncios importados depois da última análise mudam a decisão:
    // não segura por 6 horas um "atualize as vendas" que já foi resolvido em outra tela.
    const newer = await prisma.syncRun.findFirst({
      where: { workspaceId, kind: { in: ["ML_ORDERS", "ML_PRODUCTS"] }, status: "SUCCESS", finishedAt: { gt: cached.checkedAt } },
      select: { id: true },
    });
    if (!newer) return previous;
  }
  const start = new Date(now.getTime() - 30 * DAY);
  const [settings, products, sales, coverage, advertisers, market] =
    await Promise.all([
      getWorkspaceSettings(workspaceId),
      prisma.mercadoLivreProduct.findMany({
        where: { sellerUserId, status: "active" },
        select: {
          mlItemId: true,
          title: true,
          currentPrice: true,
          supplierPrice: true,
          discountPercent: true,
          availableQuantity: true,
          lastSyncedAt: true,
          categoryId: true,
          freeShipping: true,
          catalogProductId: true,
          userProductId: true,
        },
      }),
      prisma.mercadoLivreOrderItem.findMany({
        where: {
          order: {
            sellerUserId,
            status: "paid",
            refundDetected: false,
            currencyId: "BRL",
            dateCreated: { gte: start, lte: now },
          },
        },
        select: {
          mlItemId: true,
          orderId: true,
          quantity: true,
          profit: true,
          unitCost: true,
          unitPrice: true,
          order: { select: { economicsVersion: true } },
        },
      }),
      ordersHistoryCoverage({
        workspaceId,
        sellerUserId,
        days: 30,
        maxAgeMs: DAY,
      }),
      getProductAdsAdvertisers({ accessToken: session.accessToken }).catch(
        () => null,
      ),
      prisma.marketItem.findMany({
        where: {
          workspaceId,
          isOwn: false,
          sellerId: { not: sellerUserId },
          lastSeenAt: { gte: new Date(now.getTime() - 7 * DAY) },
          lastPrice: { gt: 0 },
        },
        select: {
          id: true,
          sellerId: true,
          title: true,
          categoryId: true,
          lastPrice: true,
          freeShipping: true,
        },
      }),
    ]);
  const complete = coverage.complete;
  const brazil = advertisers?.filter((a) => a.siteId === "MLB");
  const advertiser =
    brazil?.length === 1
      ? brazil[0].advertiserId
      : brazil?.length === 0
        ? null
        : undefined;
  const byItem = new Map<string, typeof sales>();
  for (const sale of sales) {
    const rows = byItem.get(sale.mlItemId);
    if (rows) rows.push(sale);
    else byItem.set(sale.mlItemId, [sale]);
  }
  // Custo de kit, pacote ou cor do mesmo produto: só sugere; o lojista aplica com um clique.
  const costSuggestions = suggestCosts(
    products.map((p) => ({
      mlItemId: p.mlItemId,
      title: p.title,
      catalogProductId: p.catalogProductId,
      userProductId: p.userProductId,
      price: p.currentPrice == null ? null : Number(p.currentPrice),
      netCost:
        p.supplierPrice == null
          ? null
          : Number(p.supplierPrice) * (1 - Number(p.discountPercent) / 100),
    })),
  );
  const items: PortfolioItem[] = [];
  const targetMargin = Number(settings.targetMarginPercent);
  const dateTo = now.toISOString().slice(0, 10);
  for (let offset = 0; offset < products.length; offset += 3) {
    const batch = await Promise.all(
      products.slice(offset, offset + 3).map(async (p) => {
        const id = p.mlItemId;
        const rows = byItem.get(id) ?? [];
        const orders = new Set(rows.map((r) => r.orderId)).size;
        const units = rows.reduce((sum, r) => sum + r.quantity, 0);
        const price = Number(p.currentPrice);
        const fresh = now.getTime() - p.lastSyncedAt.getTime() <= DAY;
        const eligible = fresh && complete && p.availableQuantity > 0;
        const [window, ads] = eligible
          ? await Promise.all([
              getItemVisitWindow({
                accessToken: session.accessToken,
                itemId: id,
                ending: dateTo,
              }).catch(() => null),
              sponsorship(
                session,
                advertiser,
                id,
                start.toISOString().slice(0, 10),
                dateTo,
              ).catch(() => "unknown" as const),
            ])
          : [null, "unknown" as const];
        const prices = new Map<string, number>();
        for (const c of market) {
          if (
            c.sellerId &&
            c.id !== id &&
            p.categoryId &&
            c.categoryId === p.categoryId &&
            c.freeShipping === p.freeShipping &&
            comparableTitle(p.title, c.title).accepted
          )
            prices.set(c.id, Number(c.lastPrice));
        }
        if (eligible && prices.size < 3 && ads === "none" && p.categoryId) {
          const live = await searchMarketplaceWithSource({
            accessToken: session.accessToken,
            categoryId: p.categoryId,
            query: p.title,
            limit: 20,
          }).catch(() => null);
          for (const c of live?.items ?? []) {
            if (
              c.id !== id &&
              c.sellerId &&
              c.sellerId !== sellerUserId &&
              c.currencyId === "BRL" &&
              c.categoryId === p.categoryId &&
              c.freeShipping === p.freeShipping &&
              comparableTitle(p.title, c.title).accepted
            )
              prices.set(c.id, c.price);
          }
        }
        const sample = priceSample([...prices.values()], price);
        const median = sample?.median ?? null;
        const visits = window && window.days >= 29 ? window.total : null;
        const stock = p.availableQuantity;
        const currentCost =
          p.supplierPrice == null
            ? null
            : Number(p.supplierPrice) * (1 - Number(p.discountPercent) / 100);
        // Mesma regra de "Anúncios patrocinados": basta custo conhecido em 70% das unidades;
        // o lucro por unidade vem só das vendas com custo, sem inventar o resto.
        const known = rows.filter(
          (r) =>
            r.profit != null &&
            r.unitCost != null &&
            r.order.economicsVersion === ECONOMICS_VERSION,
        );
        const knownUnits = known.reduce((sum, r) => sum + r.quantity, 0);
        const knownProfit = known.reduce(
          (sum, r) =>
            sum +
            Number(r.profit) -
            Math.max(
              0,
              (currentCost ?? Number(r.unitCost)) - Number(r.unitCost),
            ) *
              r.quantity,
          0,
        );
        const profit =
          units > 0 && knownUnits >= units * 0.7
            ? (knownProfit / knownUnits) * units
            : null;
        const decision = assessSponsorship({
          units,
          orders,
          visits,
          price,
          stock,
          median,
          fresh,
          complete,
          offers: prices.size,
          sponsorship: ads,
          targetMargin,
          leadDays: settings.leadTimeDays,
          averagePrice: units
            ? rows.reduce((s, r) => s + r.quantity * Number(r.unitPrice), 0) /
              units
            : 0,
          profit,
        });
        return {
          id,
          title: p.title,
          orders,
          visits,
          stock,
          median,
          offers: prices.size,
          adsLookup: typeof ads === "object" ? "item" as const : ads === "none" ? "not_sponsored" as const : ads === "group" ? "inseparable" as const : "unavailable" as const,
          adsEvidence: typeof ads === "object" ? { directUnits: ads.directUnits, indirectUnits: ads.indirectUnits ?? null, spent: ads.spent } : null,
          costSuggestion:
            p.supplierPrice == null
              ? (() => {
                  const c = costSuggestions.get(id);
                  return c
                    ? { supplierPrice: c.supplierPrice, reason: c.reason }
                    : null;
                })()
              : null,
          ...decision,
        };
      }),
    );
    items.push(...batch);
  }
  items.sort(
    (a, b) =>
      ranks.indexOf(a.action) - ranks.indexOf(b.action) ||
      b.daily - a.daily ||
      a.title.localeCompare(b.title, "pt-BR"),
  );
  const review = { checkedAt: now.toISOString(), evidenceVersion: EVIDENCE_VERSION, items, targetMargin };
  await prisma.$transaction(async (tx) => {
    // Serialize writers for this account; a slow older computation cannot overwrite newer evidence.
    await tx.$queryRaw`SELECT id FROM "MercadoLivreAccount" WHERE id = ${accountId} FOR UPDATE`;
    const latest = await tx.adsPortfolioReview.findUnique({
      where: { accountId },
    });
    if (latest && latest.checkedAt >= now) return;
    const last = latest?.payload as unknown as Portfolio | undefined;
    const prior = new Map(last?.items.map((i) => [i.id, i.action]));
    await tx.adsPortfolioReview.upsert({
      where: { accountId },
      create: { accountId, checkedAt: now, payload: review },
      update: { checkedAt: now, payload: review },
    });
    const changes = items.filter(
      (i) => ranks.indexOf(i.action) < 3 && prior.get(i.id) !== i.action,
    );
    if (changes.length)
      await tx.radarAlert.create({
        data: {
          sellerUserId,
          kind: "ADS_REVIEW",
          severity: changes.some((i) => i.action === "Pausar e revisar")
            ? "WARNING"
            : "INFO",
          title: "Publicidade · " + changes.length + " nova(s) decisão(ões)",
          message: changes
            .slice(0, 3)
            .map((i) => i.action + " — " + i.title)
            .join(" • "),
          metadata: { href: "/publicidade" },
        },
      });
  });
  return review;
}
