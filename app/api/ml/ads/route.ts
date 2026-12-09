import { readAdsOrigin } from "@/lib/ads-origin";
import { adsDate } from "@/lib/ads-daily";
import { ECONOMICS_VERSION } from "@/lib/sales-economics";
import { evaluateAdsMargin } from "@/lib/ads-margin";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { recommendAdsAction } from "@/lib/ads-strategy";
import {
  getMlSession,
  getProductAdsAdGroups,
  getProductAdsAdvertisers,
  getProductAdsCampaigns,
} from "@/lib/mercado-livre";

export const dynamic = "force-dynamic";

function numberValue(
  source: Record<string, any> | null | undefined,
  key: string,
) {
  const direct = source?.[key];
  const nested = source?.metrics?.[key];
  const value = direct ?? nested ?? 0;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function hasSpendAndRevenue(source: Record<string, any> | null | undefined) {
  return ["cost", "total_amount"].every((key) => {
    const value = source?.[key] ?? source?.metrics?.[key];
    return typeof value === "number" && Number.isFinite(value) && value >= 0;
  });
}

function summarizeRows(rows: Array<Record<string, any>>) {
  const sumKeys = [
    "clicks",
    "prints",
    "cost",
    "direct_amount",
    "indirect_amount",
    "total_amount",
    "direct_units_quantity",
    "indirect_units_quantity",
    "units_quantity",
    "advertising_items_quantity",
    "organic_units_quantity",
    "organic_units_amount",
    "organic_items_quantity",
  ];

  const summary: Record<string, number> = {};

  for (const key of sumKeys) {
    summary[key] = rows.reduce((sum, row) => sum + numberValue(row, key), 0);
  }

  const cost = summary.cost ?? 0;
  const totalAmount = summary.total_amount ?? 0;
  const clicks = summary.clicks ?? 0;
  const prints = summary.prints ?? 0;
  const units = summary.units_quantity ?? 0;

  summary.roas = cost > 0 ? totalAmount / cost : 0;
  summary.acos = totalAmount > 0 ? (cost / totalAmount) * 100 : 0;
  summary.ctr = prints > 0 ? (clicks / prints) * 100 : 0;
  summary.cvr = clicks > 0 ? (units / clicks) * 100 : 0;
  summary.cpc = clicks > 0 ? cost / clicks : 0;

  return summary;
}

function normalizeSummary(
  summary: Record<string, number | null> | undefined,
  rows: Array<Record<string, any>>,
) {
  const fallback = summarizeRows(rows);
  const keys = [
    "clicks",
    "prints",
    "ctr",
    "cost",
    "cpc",
    "acos",
    "tacos",
    "cvr",
    "roas",
    "sov",
    "direct_amount",
    "indirect_amount",
    "total_amount",
    "direct_units_quantity",
    "indirect_units_quantity",
    "units_quantity",
    "advertising_items_quantity",
    "organic_units_quantity",
    "organic_units_amount",
    "organic_items_quantity",
    "impression_share",
    "top_impression_share",
    "lost_impression_share_by_budget",
    "lost_impression_share_by_ad_rank",
    "acos_benchmark",
  ];

  return Object.fromEntries(
    keys.map((key) => {
      const raw = summary?.[key];
      const parsed = Number(raw);
      return [
        key,
        Number.isFinite(parsed) && raw != null
          ? parsed
          : Number(fallback[key] ?? 0),
      ];
    }),
  ) as Record<string, number>;
}

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const days = Math.min(
      Math.max(Math.floor(Number(url.searchParams.get("days") ?? 7)) || 7, 1),
      90,
    );

    const session = await getMlSession();
    const sellerUserId = session.account.mercadoLivreUserId;

    let advertisers;
    try {
      advertisers = await getProductAdsAdvertisers({
        accessToken: session.accessToken,
      });
    } catch (error) {
      return NextResponse.json({
        enabled: false,
        days,
        error:
          error instanceof Error
            ? error.message
            : "Product Ads não está disponível para esta conta.",
        advertisers: [],
        campaigns: [],
        adGroups: [],
      });
    }

    const advertiser =
      advertisers.find((item) => item.siteId === "MLB") ??
      advertisers[0] ??
      null;

    if (!advertiser) {
      return NextResponse.json({
        enabled: false,
        days,
        message:
          "Nenhum anunciante Product Ads foi encontrado para a conta conectada.",
        advertisers,
        campaigns: [],
        adGroups: [],
      });
    }

    const now = new Date();
    const dateFrom = adsDate(1 - days, now);
    const dateTo = adsDate(0, now);
    const from = new Date(dateFrom + "T00:00:00-03:00");

    const [campaignResult, adGroupResult, orders, orderItems, products] =
      await Promise.all([
        getProductAdsCampaigns({
          accessToken: session.accessToken,
          siteId: advertiser.siteId,
          advertiserId: advertiser.advertiserId,
          dateFrom,
          dateTo,
          limit: 50,
        })
          .then((payload) => ({ ok: true as const, payload, error: null }))
          .catch((error) => ({
            ok: false as const,
            payload: null,
            error:
              error instanceof Error
                ? error.message
                : "Falha ao carregar campanhas Product Ads.",
          })),
        getProductAdsAdGroups({
          accessToken: session.accessToken,
          siteId: advertiser.siteId,
          advertiserId: advertiser.advertiserId,
          dateFrom,
          dateTo,
          limit: 100,
        })
          .then((payload) => ({ ok: true as const, payload, error: null }))
          .catch((error) => ({
            ok: false as const,
            payload: null,
            error:
              error instanceof Error
                ? error.message
                : "Falha ao carregar Ad Groups Product Ads.",
          })),
        prisma.mercadoLivreOrder.findMany({
          where: {
            sellerUserId,
            status: "paid",
            refundDetected: false,
            currencyId: "BRL",
            dateCreated: { gte: from },
          },
          select: {
            totalAmount: true,
            profit: true,
            economicsVersion: true,
          },
        }),
        prisma.mercadoLivreOrderItem.findMany({
          where: {
            order: {
              sellerUserId,
              status: "paid",
              refundDetected: false,
              currencyId: "BRL",
              dateCreated: { gte: from },
            },
          },
          select: {
            mlItemId: true,
            quantity: true,
            order: {select:{economicsVersion:true}},
            unitPrice: true,
            profit: true,
          },
        }),
        prisma.mercadoLivreProduct.findMany({
          where: { sellerUserId },
          select: {
            mlItemId: true,
            userProductId: true,
            title: true,
            thumbnail: true,
          },

        }),
      ]);

    const campaignPayload = campaignResult.payload;
    const adGroupPayload = adGroupResult.payload;
    const campaignRows = campaignPayload?.results ?? [];
    const adGroupRows = adGroupPayload?.results ?? [];

    const issues = [
      !campaignResult.ok
        ? {
            source: "CAMPAIGNS",
            message: campaignResult.error,
          }
        : null,
      !adGroupResult.ok
        ? {
            source: "AD_GROUPS",
            message: adGroupResult.error,
          }
        : null,
    ].filter(
      (
        issue,
      ): issue is {
        source: string;
        message: string;
      } => Boolean(issue),
    );

    if ((campaignPayload?.paging?.total ?? 0) > campaignRows.length) {
      issues.push({ source: "CAMPAIGNS", message: "Lista de campanhas incompleta." });
    }
    if ((adGroupPayload?.paging?.total ?? 0) > adGroupRows.length) {
      issues.push({ source: "AD_GROUPS", message: "Lista de anúncios pagos incompleta." });
    }
    const aggregate = campaignPayload?.metrics_summary ?? adGroupPayload?.metrics_summary;
    const countedRows = campaignRows.length > 0 ? campaignRows : adGroupRows;
    if ((campaignResult.ok || adGroupResult.ok) && !hasSpendAndRevenue(aggregate) &&
        (!countedRows.length || !countedRows.every(hasSpendAndRevenue))) {
      issues.push({ source: "TOTALS", message: "Gasto ou vendas atribuídas não confirmados." });
    }
    const metrics = normalizeSummary(aggregate, countedRows);

    const validOrders = orders;
    const profitReadyOrders = validOrders.filter(
      (order) => order.profit != null && order.economicsVersion === ECONOMICS_VERSION,
    );
    const realizedProfitBeforeAds = profitReadyOrders.reduce(
      (sum, order) => sum + Number(order.profit ?? 0),
      0,
    );
    const profitReadyRevenue = profitReadyOrders.reduce(
      (sum, order) => sum + Number(order.totalAmount),
      0,
    );
    const adsCost = Number(metrics.cost ?? 0);
    const realizedProfitAfterAds =
      profitReadyOrders.length > 0 && issues.length === 0
        ? realizedProfitBeforeAds - adsCost
        : null;
    const realizedMarginAfterAds =
      profitReadyRevenue > 0 && realizedProfitAfterAds != null
        ? (realizedProfitAfterAds / profitReadyRevenue) * 100
        : null;

    const productByExternalId = new Map<
      string,
      {
        mlItemId: string;
        userProductId: string | null;
        title: string;
        thumbnail: string | null;
      }
    >();

    const seenUserProducts = new Set<string>();
    for (const product of products) {
      productByExternalId.set(product.mlItemId, product);
      if (product.userProductId) {
        if (seenUserProducts.has(product.userProductId)) productByExternalId.delete(product.userProductId);
        else productByExternalId.set(product.userProductId, product);
        seenUserProducts.add(product.userProductId);
      }
    }

    const realizedByItem = new Map<
      string,
      {
        profit: number;
        revenue: number;
        readyUnits: number;
        totalUnits: number;
      }
    >();

    for (const item of orderItems) {
      const current = realizedByItem.get(item.mlItemId) ?? {
        profit: 0,
        revenue: 0,
        readyUnits: 0,
        totalUnits: 0,
      };

      current.totalUnits += item.quantity;
      current.revenue += Number(item.unitPrice) * item.quantity;

      if (item.profit != null && item.order.economicsVersion === ECONOMICS_VERSION) {
        current.profit += Number(item.profit);
        current.readyUnits += item.quantity;
      }

      realizedByItem.set(item.mlItemId, current);
    }

    const campaigns = campaignRows.map((row) => ({
      id: row.id == null ? null : String(row.id),
      name: String(row.name ?? "Campanha"),
      status: String(row.status ?? "unknown").toLowerCase(),
      budget:
        row.budget == null && row.daily_budget == null
          ? null
          : Number(row.budget ?? row.daily_budget),
      roasTarget: row.roas_target == null ? null : Number(row.roas_target),
      metricsConfirmed: hasSpendAndRevenue(row),
      saleOrigins: readAdsOrigin(row),
      metrics: {
        cost: numberValue(row, "cost"),
        roas: numberValue(row, "roas"),
        acos: numberValue(row, "acos"),
        clicks: numberValue(row, "clicks"),
        prints: numberValue(row, "prints"),
        ctr: numberValue(row, "ctr"),
        cvr: numberValue(row, "cvr"),
        totalAmount: numberValue(row, "total_amount"),
        units: numberValue(row, "units_quantity"),
      },
    }));

    // A product appearing in multiple ad groups has no reliable per-group
    // attribution of its entire realized profit. Do not repeat that profit.
    const groupsPerProduct = new Map<string, number>();
    for (const row of adGroupRows) {
      const product = productByExternalId.get(
        String(row.ad_group_external_id ?? ""),
      );
      if (product)
        groupsPerProduct.set(
          product.mlItemId,
          (groupsPerProduct.get(product.mlItemId) ?? 0) + 1,
        );
    }

    const adGroups = adGroupRows
      .map((row) => {
        const externalId =
          row.ad_group_external_id == null
            ? null
            : String(row.ad_group_external_id);
        const product =
          externalId == null
            ? null
            : (productByExternalId.get(externalId) ?? null);
        const realized =
          product == null
            ? null
            : (realizedByItem.get(product.mlItemId) ?? null);
        const cost = numberValue(row, "cost");

        const realizedProfitBeforeAds =
          realized &&
          realized.readyUnits > 0 &&
          product &&
          groupsPerProduct.get(product.mlItemId) === 1
            ? realized.profit
            : null;
        const realizedProfitAfterAds =
          realizedProfitBeforeAds == null
            ? null
            : realizedProfitBeforeAds - cost;
        const realizedMarginAfterAds =
          realizedProfitAfterAds == null || !realized || realized.revenue <= 0
            ? null
            : (realizedProfitAfterAds / realized.revenue) * 100;
        const profitCoveragePercent =
          !realized ||
          realized.totalUnits <= 0 ||
          !product ||
          groupsPerProduct.get(product.mlItemId) !== 1
            ? 0
            : (realized.readyUnits / realized.totalUnits) * 100;

        const recommendation = recommendAdsAction({
          cost,
          attributedRevenue: numberValue(row, "total_amount"),
          roas: numberValue(row, "roas"),
          profitAfterAds: realizedProfitAfterAds,
          profitCoveragePercent,
          units: numberValue(row, "units_quantity"),
        });

        const single = !!product && groupsPerProduct.get(product.mlItemId) === 1;
        const margin = evaluateAdsMargin({
          cost,
          adsRevenue: numberValue(row, "total_amount"),
          adsUnits: numberValue(row, "units_quantity"),
          profitBeforeAds: single && realized ? realized.profit : null,
          readyUnits: single && realized ? realized.readyUnits : 0,
          totalUnits: realized?.totalUnits ?? 0,
          totalRevenue: realized?.revenue ?? 0,
        });

        return {
          id: row.id == null ? null : String(row.id),
          externalId,
          campaignId: row.campaign_id == null ? null : String(row.campaign_id),
          status: String(row.status ?? "unknown").toLowerCase(),
          title: row.title == null ? null : String(row.title),
          catalogListing:
            typeof row.catalog_listing === "boolean"
              ? row.catalog_listing
              : null,
          product:
            product == null
              ? null
              : {
                  mlItemId: product.mlItemId,
                  userProductId: product.userProductId,
                  title: product.title,
                  thumbnail: product.thumbnail,
                },
          metrics: {
            cost,
            roas: numberValue(row, "roas"),
            tacos: numberValue(row, "tacos"),
            clicks: numberValue(row, "clicks"),
            prints: numberValue(row, "prints"),
            totalAmount: numberValue(row, "total_amount"),
            units: numberValue(row, "units_quantity"),
            organicUnits: numberValue(row, "organic_units_quantity"),
          },
          profit: {
            realizedProfitBeforeAds,
            realizedProfitAfterAds,
            realizedMarginAfterAds,
            profitCoveragePercent,
          },
          recommendation,
          margin,
        };
      })
      .sort((a, b) => b.metrics.cost - a.metrics.cost)
      .slice(0, 50);

    const overallRecommendation = recommendAdsAction({
      cost: adsCost,
      attributedRevenue: Number(metrics.total_amount ?? 0),
      roas: Number(metrics.roas ?? 0),
      profitAfterAds: realizedProfitAfterAds,
      profitCoveragePercent:
        validOrders.length > 0
          ? (profitReadyOrders.length / validOrders.length) * 100
          : 0,
      units: Number(metrics.units_quantity ?? 0),
    });

    return NextResponse.json({
      enabled: true,
      days,
      dateFrom,
      dateTo,
      advertiser,
      advertisers,
      dataStatus:
        issues.length === 0 ? "OK" : !campaignResult.ok && !adGroupResult.ok ? "ERROR" : "PARTIAL",
      issues,
      totalsConfirmed: !issues.some((item) => item.source === "TOTALS"),
      summary: {
        ...metrics,
        // Only the provider’s campaign summary can speak for the account. Do not
        // add potentially overlapping groups or reuse the zero-filled metrics.
        saleOrigins: readAdsOrigin(campaignPayload?.metrics_summary),
        realizedProfitBeforeAds,
        realizedProfitAfterAds,
        realizedMarginAfterAds,
        profitCoveragePercent:
          validOrders.length > 0
            ? (profitReadyOrders.length / validOrders.length) * 100
            : 0,
        profitReadyOrders: profitReadyOrders.length,
        totalOrders: validOrders.length,
        recommendation: overallRecommendation,
      },
      campaigns,
      adGroups,
      freshness: {
        metricsWindowMaxDays: 90,
        note: "As métricas do Mercado Ads podem ter defasagem intradiária; trate o período atual como parcial.",
      },
    });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Falha ao carregar publicidade.";

    return NextResponse.json({ error: message }, { status: 502 });
  }
}
