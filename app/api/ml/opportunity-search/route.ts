import { opportunitySalesEvidence } from "@/lib/opportunity-evidence";
import { NextResponse } from "next/server";
import { z } from "zod";
import {
  getCatalogProductDetails,
  getCatalogProductOffers,
  getCategoryHighlights,
  getItemsBulk,
  getItemsVisitTotals,
  getMlSessionForAccount,
  getWorkspaceMlAccount,
  MlApiError,
  predictCategory,
  searchCatalogProducts,
  searchMarketplaceDirect,
} from "@/lib/mercado-livre";
import { calculateSearchOpportunityScore } from "@/lib/opportunity-intelligence";
import { getWorkspaceId } from "@/lib/workspace-auth";
import { prisma } from "@/lib/prisma";
import { getMarketInsights } from "@/lib/market-intel";
import { opportunityTitleHints, matchesOpportunitySearch, opportunitySimilarity as similarity } from "@/lib/opportunity-relevance";
import { safeMlLink } from "@/lib/competitor-analysis";
import { bestSellerPriceBand, categoryBestSellers } from "@/lib/market-highlights";

export const dynamic = "force-dynamic";

const schema = z.object({
  query: z.string().trim().min(2).max(180),
  categoryId: z.string().trim().min(3).max(40).optional(),
  referenceIds: z.array(z.string().regex(/^MLB\d{6,20}$/)).max(8).default([]),
  limit: z.coerce.number().int().min(8).max(24).default(16),
});

function percentile(sorted: number[], p: number) {
  if (!sorted.length) return null;
  if (sorted.length === 1) return sorted[0];

  const index = (sorted.length - 1) * p;
  const lower = Math.floor(index);
  const upper = Math.ceil(index);
  const weight = index - lower;

  return sorted[lower] * (1 - weight) + sorted[upper] * weight;
}

function round2(value: number | null) {
  return value == null
    ? null
    : Math.round((value + Number.EPSILON) * 100) / 100;
}

function competitionLevel(uniqueSellers: number) {
  if (uniqueSellers >= 12) return "ALTA";
  if (uniqueSellers >= 6) return "MEDIA";
  return "BAIXA";
}

export async function POST(request: Request) {
  const parsed = schema.safeParse(await request.json().catch(() => null));

  if (!parsed.success) {
    return NextResponse.json(
      { error: "Informe um produto ou termo válido para pesquisar." },
      { status: 400 },
    );
  }

  try {
    const account = await getWorkspaceMlAccount(await getWorkspaceId());
    if (!account) throw new Error("Conta do Mercado Livre ainda não conectada.");
    const session = await getMlSessionForAccount(account.id).catch(() => null);
    const accessToken = session?.accessToken;
    const { query, limit } = parsed.data;
    const referenceIds = [...new Set(parsed.data.referenceIds)];

    let categoryId = parsed.data.categoryId ?? null;
    let categoryName: string | null = null;
    let categorySource: "USER" | "PREDICTED" | "CATALOG" = categoryId
      ? "USER"
      : "CATALOG";

    if (accessToken && !categoryId) {
      const predicted = await predictCategory({
        accessToken,
        title: query,
        limit: 3,
      }).catch(() => []);

      if (predicted[0]?.categoryId) {
        categoryId = predicted[0].categoryId;
        categoryName = predicted[0].categoryName;
        categorySource = "PREDICTED";
      }
    }

    // Capturas do próprio workspace continuam úteis quando o catálogo não expõe ofertas.
    const titleHints = opportunityTitleHints(query);
    const recent = new Date(Date.now() - 7 * 86400000);
    const priceObservation = { price: { gt: 0 }, observedAt: { gte: recent },
      source: { in: ["SEARCH_CARD", "PRODUCT_PAGE"] } };
    const observedRows = titleHints.length ? await prisma.marketItem.findMany({
      where: {
        workspaceId: account.workspaceId, isOwn: false,
        AND: [{ OR: [{ sellerId: null }, { sellerId: { not: account.mercadoLivreUserId } }] }],
        lastSeenAt: { gte: recent },
        snapshots: { some: priceObservation },
        OR: titleHints.map(word => ({ title: { contains: word, mode: "insensitive" as const } })),
      },
      select: {
        id: true, title: true, sellerName: true, permalink: true,
        snapshots: { where: priceObservation, select: { price: true, observedAt: true },
          orderBy: { observedAt: "desc" }, take: 1 },
      },
      orderBy: { lastSeenAt: "desc" }, take: 300,
    }) : [];
    const matches = observedRows.flatMap(row => {
      const reading = row.snapshots[0];
      if (!reading || !matchesOpportunitySearch(query, row.title)) return [];
      return [{ id: row.id, title: row.title, price: Number(reading.price),
        at: reading.observedAt, seller: row.sellerName, permalink: safeMlLink(row.permalink) }];
    });
    const [market, requested] = accessToken ? await Promise.all([
      searchMarketplaceDirect({accessToken, query, limit: 24})
        .then(items => ({items, status: "AVAILABLE" as const}))
        .catch((error: unknown) => ({items: [], status: error instanceof MlApiError && error.status === 403
          ? "RESTRICTED" as const : "UNAVAILABLE" as const})),
      getItemsBulk({accessToken, itemIds: referenceIds}).catch(() => []),
    ]) : [{ items: [], status: "UNAVAILABLE" as const }, []] as const;
    const references = new Map(matches.map(row => [row.id, {...row, source: "Captura do Radar"}]));
    const permalink = (id: string) => /^MLB\d{6,20}$/.test(id)
      ? `https://produto.mercadolivre.com.br/${id.replace(/^MLB/, "MLB-")}_JM` : null;
    for (const offer of market.items) {
      if (!matchesOpportunitySearch(query, offer.title) ||
          offer.currencyId !== "BRL" || !Number.isFinite(offer.price) || !(offer.price > 0) ||
          offer.sellerId === account.mercadoLivreUserId) continue;
      references.set(offer.id, {id:offer.id, title:offer.title, price:offer.price, at:new Date(), seller:offer.sellerId,
        permalink:safeMlLink(offer.permalink) ?? permalink(offer.id), source:"Busca do Mercado Livre"});
    }
    // Links são apenas IDs: nenhuma URL informada é acessada pelo servidor.
    for (const item of requested) {
      const currency = (item.raw as {body?: {currency_id?: string}} | null)?.body?.currency_id;
      if ((currency && currency !== "BRL") || !referenceIds.includes(item.id) || item.status !== "active" || !Number.isFinite(item.currentPrice) ||
          !(item.currentPrice > 0) || !item.sellerId || item.sellerId === account.mercadoLivreUserId ||
          !matchesOpportunitySearch(query, item.title)) continue;
      references.set(item.id, {id:item.id, title:item.title, price:item.currentPrice, at:new Date(), seller:item.sellerId,
        permalink:safeMlLink(item.permalink) ?? permalink(item.id), source:"Link conferido no Mercado Livre"});
    }
    const manual = {requested: referenceIds.length, accepted: referenceIds.filter(id => references.has(id)).length};
    const priority = (id: string) => Number(referenceIds.includes(id));
    const rows = [...references.values()].sort((a,b) => priority(b.id) - priority(a.id) || b.at.getTime() - a.at.getTime()).slice(0, limit);
    const sources = {
      captures: rows.filter(row => row.source === "Captura do Radar").length,
      direct: rows.filter(row => row.source === "Busca do Mercado Livre").length,
      links: rows.filter(row => row.source === "Link conferido no Mercado Livre").length,
      catalog: { status: "NOT_CHECKED", matching: 0, offers: 0 },
    };
    const histories = await getMarketInsights(account.workspaceId, rows.map(row => row.id)).catch(() => []);
    const rates = new Map(histories.filter(h => h.estimate.method === "HISTORICO").map(h => [h.id, h.estimate]));
    const observed = rows.map(row => ({
      ...row, permalink: row.permalink ?? permalink(row.id), daily: rates.get(row.id)?.salesPerDay.value ?? null, days: rates.get(row.id)?.windowDays ?? null,
    }));
    if (!accessToken) return NextResponse.json({
      generatedAt: new Date().toISOString(), query, source: "CATALOG_SEARCH", observed,
      marketStatus: market.status, manual, sources,
      category: { id: null, name: null, source: categorySource },
      summary: null, opportunities: [], extensionRecommended: true,
      message: "Não consegui consultar a conta do Mercado Livre agora. As ofertas já capturadas pela extensão continuam disponíveis.",
    });

    let catalogUnavailable = false;
    const catalog = await searchCatalogProducts({
      accessToken,
      query,
      limit: Math.min(20, Math.max(limit, 12)),
    }).catch(() => { catalogUnavailable = true; return []; });

    const rankedCatalog = catalog
      .map((product, index) => ({
        ...product,
        catalogPosition: index + 1,
        similarity: similarity(query, product.name),
      }))
      .filter((product) => matchesOpportunitySearch(query, product.name))
      .sort((a, b) => {
        const relevance = b.similarity - a.similarity;
        if (Math.abs(relevance) > 0.08) return relevance;
        return a.catalogPosition - b.catalogPosition;
      })
      .slice(0, Math.min(16, limit));

    sources.catalog = { status: catalogUnavailable ? "UNAVAILABLE" :
      rankedCatalog.length ? "NO_PRICED_OFFERS" : "NO_MATCHING_PRODUCTS", matching: rankedCatalog.length, offers: 0 };
    // A category prediction is a lookup hint, not a comparable offer. Never substitute a whole
    // category for the query; any fallback item must also match the buyer's search.
    const noResults = async (message: string) => {
      const grounded = categorySource === "USER" || observed.length > 0 || rankedCatalog.length > 0;
      const bestSellers = categoryId && grounded ? (await categoryBestSellers({
        accessToken, categoryId, limit: 12, sellerId: account.mercadoLivreUserId,
      }).catch(() => [])).filter((row) =>
        row.price != null && row.price > 0 && !row.own && matchesOpportunitySearch(query, row.title)) : [];
      return NextResponse.json({
        bestSellers, bestSellersBand: bestSellerPriceBand(bestSellers),
        generatedAt: new Date().toISOString(), query, source: "CATALOG_SEARCH", observed, marketStatus: market.status, manual, sources,
        category: {
          id: bestSellers.length ? categoryId : null,
          name: bestSellers.length ? categoryName : null,
          source: categorySource,
        },
        summary: null, opportunities: [], extensionRecommended: true, message,
      });
    };

    if (!rankedCatalog.length) {
      return noResults(catalogUnavailable
        ? "O catálogo do Mercado Livre não respondeu. Isso não significa que não existam ofertas para o produto."
        : "Não encontrei fichas de catálogo compatíveis com o termo. Isso não é sinal de baixa demanda.");
    }

    const productDetails = await Promise.all(
      rankedCatalog.map(async (product) => {
        const detail = await getCatalogProductDetails({
          accessToken,
          productId: product.id,
        }).catch(() => null);

        // Plano B documentado: sem buy_box_winner, usa a oferta mais barata
        // listada em GET /products/{id}/items.
        let fallback:
          | Awaited<ReturnType<typeof getCatalogProductOffers>>[number]
          | null = null;
        const winner = detail?.buy_box_winner;
        if (!/^MLB\d+$/i.test(String(winner?.item_id ?? "")) || !(Number(winner?.price) > 0) ||
            String(winner?.seller_id) === account.mercadoLivreUserId) {
          const offers = await getCatalogProductOffers({
            accessToken,
            productId: product.id,
            limit: 20,
          }).catch(() => []);
          fallback = offers.filter(offer => offer.sellerId !== account.mercadoLivreUserId).sort((a, b) => a.price - b.price)[0] ?? null;
        }

        return { product, detail, fallback };
      }),
    );

    const winnerCandidates = productDetails
      .map(({ product, detail, fallback }) => {
        const winner = detail?.buy_box_winner;
        const winnerId = winner?.item_id
          ? String(winner.item_id).toUpperCase()
          : null;
        const itemId =
          fallback?.itemId ?? (winnerId && /^MLB\d+$/i.test(winnerId) ? winnerId : null);

        if (!itemId || !/^MLB\d+$/i.test(itemId) || !matchesOpportunitySearch(query, detail?.name ?? product.name)) return null;
        const usingFallback = itemId !== winnerId;

        return {
          product,
          detail,
          itemId,
          title: detail?.name ?? product.name,
          price: Number(usingFallback ? fallback?.price : winner?.price) || 0,
          sellerId:
            (usingFallback ? fallback?.sellerId : winner?.seller_id) == null
              ? null
              : String(usingFallback ? fallback?.sellerId : winner?.seller_id),
          categoryId: winner?.category_id ?? categoryId,
          winnerItemId: winnerId,
          winnerSoldQuantity: winner?.sold_quantity ?? null,
          catalogSoldQuantity: detail?.sold_quantity ?? null,
          freeShipping: usingFallback
            ? Boolean(fallback?.freeShipping)
            : Boolean(winner?.shipping?.free_shipping),
          logisticType: usingFallback
            ? (fallback?.logisticType ?? null)
            : (winner?.shipping?.logistic_type ?? null),
        };
      })
      .filter((candidate): candidate is NonNullable<typeof candidate> =>
        Boolean(candidate),
      );

    if (!winnerCandidates.length) {
      return noResults("Achei fichas parecidas, mas não consegui confirmar anúncios e preços suficientes no catálogo.");
    }

    const itemIds = [...new Set(winnerCandidates.map((item) => item.itemId))];
    const [details, visits] = await Promise.all([
      getItemsBulk({
        accessToken,
        itemIds,
      }).catch(() => []),
      getItemsVisitTotals({
        accessToken,
        itemIds,
      }).catch(() => ({}) as Record<string, number>),
    ]);

    const detailById = new Map(details.map((item) => [item.id, item]));

    const seenCandidates = new Set<string>();
    const candidates = winnerCandidates
      .map((candidate, index) => {
        const item = detailById.get(candidate.itemId);
        const price =
          candidate.price > 0 ? candidate.price : (item?.currentPrice ?? 0);

        return {
          ...candidate,
          item,
          price,
          searchPosition: candidate.product.catalogPosition || index + 1,
          visits: visits[candidate.itemId] ?? null,
          similarity: candidate.product.similarity,
        };
      })
      .filter(
        (candidate) => Number.isFinite(candidate.price) && candidate.price > 0 &&
          (candidate.sellerId ?? candidate.item?.sellerId) !== account.mercadoLivreUserId &&
          (!candidate.item?.title || matchesOpportunitySearch(query, candidate.item.title)),
      ).filter((candidate) => {
        if (seenCandidates.has(candidate.itemId)) return false;
        seenCandidates.add(candidate.itemId);
        return true;
      });
    if (!candidates.length) return noResults("Achei fichas parecidas, mas ainda não tenho preços comparáveis confirmados.");

    sources.catalog = { status: "AVAILABLE", matching: rankedCatalog.length, offers: candidates.length };
    const prices = candidates.map((item) => item.price).sort((a, b) => a - b);

    const minimum = round2(prices[0] ?? null);
    const p25 = round2(percentile(prices, 0.25));
    const median = round2(percentile(prices, 0.5));
    const p75 = round2(percentile(prices, 0.75));
    const maximum = round2(prices[prices.length - 1] ?? null);
    const average = round2(
      prices.length
        ? prices.reduce((sum, price) => sum + price, 0) / prices.length
        : null,
    );

    const uniqueSellers = new Set(
      candidates.map((item) => item.sellerId).filter(Boolean),
    ).size;

    const effectiveCategoryId =
      categoryId ??
      candidates.find((item) => item.categoryId)?.categoryId ??
      null;

    const highlights = effectiveCategoryId
      ? await getCategoryHighlights({
          accessToken,
          categoryId: effectiveCategoryId,
        }).catch(() => null)
      : null;

    const highlightContent = highlights?.content ?? [];

    function bestSellerPosition(candidate: (typeof candidates)[number]) {
      const ids = [
        candidate.itemId,
        candidate.product.id,
        candidate.item?.userProductId ?? null,
      ].filter((value): value is string => Boolean(value));

      const matches = highlightContent.filter((entry) =>
        ids.includes(entry.id),
      );

      if (!matches.length) return null;
      return Math.min(...matches.map((entry) => entry.position));
    }

    // Ritmo medido pelo Radar (leituras da extensão / conta) para os mesmos
    // anúncios, quando existir. Falha do banco nunca derruba a busca.
    const measuredById = new Map<
      string,
      {
        salesPerDay: number;
        visitsPerDay: number | null;
        windowDays: number | null;
      }
    >();
    try {
      const insights = await getMarketInsights(
        account.workspaceId,
        candidates.map((c) => c.itemId),
      );
      for (const insight of insights) {
        const e = insight.estimate;
        if (
          (e.method === "HISTORICO" || e.method === "OFICIAL") &&
          e.salesPerDay.value != null
        ) {
          measuredById.set(insight.id, {
            salesPerDay: e.salesPerDay.value,
            visitsPerDay: e.visitsPerDay.value,
            windowDays: e.windowDays,
          });
        }
      }
    } catch {
      // sem banco ou sem histórico: segue só com os dados da API
    }

    const opportunities = candidates
      .map((candidate) => {
        const item = candidate.item;
        const sales = opportunitySalesEvidence({
          itemSoldQuantity: item?.soldQuantity,
          itemDateCreated: item?.dateCreated,
          chosenItemId: candidate.itemId,
          winnerItemId: candidate.winnerItemId,
          winnerSoldQuantity: candidate.winnerSoldQuantity,
          catalogSoldQuantity: candidate.catalogSoldQuantity,
        });
        const intelligence = calculateSearchOpportunityScore({
          price: candidate.price,
          medianPrice: median,
          searchPosition: candidate.searchPosition,
          soldQuantity: sales.quantity,
          visits: candidate.visits,
          dateCreated: sales.dateCreated,
          freeShipping: candidate.freeShipping || Boolean(item?.freeShipping),
          logisticType: item?.logisticType ?? candidate.logisticType,
          catalogProductId: candidate.product.id,
          listingTypeId: item?.listingTypeId ?? null,
          similarity: candidate.similarity,
          measuredSalesPerDay:
            measuredById.get(candidate.itemId)?.salesPerDay ?? null,
          measuredVisitsPerDay:
            measuredById.get(candidate.itemId)?.visitsPerDay ?? null,
        });

        const gapToMedian =
          median != null && median > 0
            ? round2(((candidate.price - median) / median) * 100)
            : null;

        return {
          id: candidate.itemId,
          title: candidate.title,
          price: round2(candidate.price),
          thumbnail: item?.thumbnail ?? null,
          permalink: item?.permalink ?? candidate.detail?.permalink ?? null,
          categoryId: candidate.categoryId ?? item?.categoryId ?? null,
          sellerId: candidate.sellerId ?? item?.sellerId ?? null,
          listingTypeId: item?.listingTypeId ?? null,
          freeShipping: candidate.freeShipping || Boolean(item?.freeShipping),
          logisticType: item?.logisticType ?? candidate.logisticType,
          shippingMode: item?.shippingMode ?? null,
          catalogProductId: candidate.product.id,
          userProductId: item?.userProductId ?? null,
          searchPosition: candidate.searchPosition,
          similarityPercent: Math.round(candidate.similarity * 100),
          soldQuantity: sales.quantity,
          visits: candidate.visits,
          dateCreated: item?.dateCreated ?? null,
          gapToMedian,
          score: intelligence.total,
          demandLabel: intelligence.demandLabel,
          scorePartial: intelligence.partial,
          rhythm: intelligence.rhythm,
          measurementDays:
            measuredById.get(candidate.itemId)?.windowDays ?? null,
          evidence: intelligence.evidence,
          salesPerDay: intelligence.salesPerDay,
          salesPerMonth: intelligence.salesPerMonth,
          visitsPerDay: intelligence.visitsPerDay,
          revenuePerDay: intelligence.revenuePerDay,
          revenuePerMonth: intelligence.revenuePerMonth,
          ageDays: intelligence.ageDays,
          scoreComponents: intelligence.components,
          bestSellerPosition: bestSellerPosition(candidate),
          sources: {
            discovery: "PRODUCTS_SEARCH",
            price: "CATALOG_BUY_BOX_WINNER",
            soldQuantity: sales.source,
            visits: candidate.visits != null ? "VISITS_API" : "UNAVAILABLE",
          },
        };
      })
      .sort((a, b) => b.score - a.score)
      .slice(0, limit);

    const knownMonthlySales = opportunities
      .map((item) => item.salesPerMonth)
      .filter((value): value is number => value != null);

    const knownRevenue = opportunities
      .map((item) => item.revenuePerMonth)
      .filter((value): value is number => value != null);

    const highEvidenceCount = opportunities.filter(
      (item) => item.evidence === "HIGH",
    ).length;

    return NextResponse.json({
      generatedAt: new Date().toISOString(),
      query,
      source: "CATALOG_SEARCH",
      observed, marketStatus: market.status, manual, sources,
      category: {
        id: effectiveCategoryId,
        name: categoryName,
        source: categorySource,
      },
      summary: {
        comparableCount: opportunities.length,
        uniqueSellers,
        competitionLevel: competitionLevel(uniqueSellers),
        minimum,
        p25,
        median,
        p75,
        maximum,
        average,
        freeShippingPercent:
          opportunities.length > 0
            ? Math.round(
                (opportunities.filter((item) => item.freeShipping).length /
                  opportunities.length) *
                  100,
              )
            : 0,
        fullPercent:
          opportunities.length > 0
            ? Math.round(
                (opportunities.filter(
                  (item) => item.logisticType === "fulfillment",
                ).length /
                  opportunities.length) *
                  100,
              )
            : 0,
        flexPercent:
          opportunities.length > 0
            ? Math.round(
                (opportunities.filter(
                  (item) => item.logisticType === "self_service",
                ).length /
                  opportunities.length) *
                  100,
              )
            : 0,
        catalogPercent: 100,
        highEvidenceCount,
        exactPricePercent: 100,
        medianEstimatedSalesPerMonth: round2(
          percentile(
            [...knownMonthlySales].sort((a, b) => a - b),
            0.5,
          ),
        ),
        medianEstimatedRevenuePerMonth: round2(
          percentile(
            [...knownRevenue].sort((a, b) => a - b),
            0.5,
          ),
        ),
      },
      opportunities,
      methodology: {
        exact:
          "A descoberta usa o buscador oficial de produtos do Mercado Livre. Preço e vendedor vêm da oferta vencedora do catálogo; sem ela, da oferta mais barata listada. Detalhes adicionais vêm da consulta em lote de anúncios.",
        estimated:
          "Ritmo medido usa leituras do mesmo anúncio em período conhecido. Média histórica exige vendas e idade da mesma oferta. Total do catálogo não é dividido pela idade do anúncio vencedor. Receita projetada usa o preço atual; não é valor recebido.",
        score:
          "O score combina demanda, vendas acumuladas, relevância do produto, posição de preço, logística e confiança dos dados. Sem nenhuma venda conhecida a nota é parcial e limitada a 60.",
      },
      extensionRecommended: true,
      extensionMessage:
        "A extensão complementa esta visão com todos os anúncios que aparecem na página de resultados, inclusive publicações tradicionais fora do catálogo.",
    });
  } catch (error) {
    const message =
      error instanceof Error
        ? error.message
        : "Falha ao pesquisar oportunidades.";

    return NextResponse.json({ error: message }, { status: 502 });
  }
}
