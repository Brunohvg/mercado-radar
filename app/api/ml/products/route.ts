import { ordersHistoryCoverage } from "@/lib/order-sync-coverage";
import { getWorkspaceSettings } from "@/lib/workspace-settings";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import {
  getExistingItemShippingQuote,
  getListingPriceQuote,
  getMlSession,
} from "@/lib/mercado-livre";
import { syncMercadoLivreProducts } from "@/lib/ml-sync";
import { suggestCosts } from "@/lib/cost-family";
import { CATALOG_REFRESH_MS, catalogSyncView, confirmedListingLogistics } from "@/lib/ml-catalog-sync-quality";

export const dynamic = "force-dynamic";

function listingTypeFromId(value: string | null) {
  return value === "gold_pro" ? ("PREMIUM" as const) : ("CLASSIC" as const);
}

function clamp(value: number, min = 0, max = 100) {
  return Math.max(min, Math.min(max, value));
}

function listingScore(input: {
  status: string;
  unitCost: number | null;
  decisionMargin: number | null;
  recentUnits: number;
  coverageDays: number | null;
  visitsTotal: number | null;
}) {
  const statusScore = input.status === "active" ? 10 : input.status === "paused" ? 4 : 0;
  const costScore = input.unitCost == null ? 0 : 15;

  const marginScore =
    input.decisionMargin == null
      ? 0
      : input.decisionMargin >= 20
        ? 30
        : input.decisionMargin >= 15
          ? 23
          : input.decisionMargin > 0
            ? 10
            : 0;

  const salesScore =
    input.recentUnits <= 0
      ? 0
      : Math.round(clamp((Math.log10(input.recentUnits + 1) / Math.log10(31)) * 20, 0, 20));

  let inventoryScore = 5;
  if (input.recentUnits > 0 && input.coverageDays != null) {
    if (input.coverageDays >= 14 && input.coverageDays <= 45) inventoryScore = 15;
    else if (input.coverageDays >= 7 && input.coverageDays < 14) inventoryScore = 11;
    else if (input.coverageDays > 45 && input.coverageDays <= 75) inventoryScore = 10;
    else if (input.coverageDays < 7) inventoryScore = 6;
    else inventoryScore = 7;
  }

  const visits = Math.max(0, Number(input.visitsTotal ?? 0));
  const visibilityScore =
    visits <= 0
      ? 0
      : Math.round(clamp((Math.log10(visits + 1) / 5) * 10, 0, 10));

  const total = Math.round(
    statusScore +
      costScore +
      marginScore +
      salesScore +
      inventoryScore +
      visibilityScore,
  );

  return {
    total,
    breakdown: {
      status: statusScore,
      cost: costScore,
      margin: marginScore,
      sales: salesScore,
      inventory: inventoryScore,
      visibility: visibilityScore,
    },
  };
}


export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const refresh = url.searchParams.get("refresh") === "1";
    const session = await getMlSession();
    const settings = await getWorkspaceSettings(session.account.workspaceId);
    const sellerUserId = session.account.mercadoLivreUserId;

    const { workspaceId } = session.account;
    const syncScope = { workspaceId, kind: "ML_PRODUCTS", metadata: { path: ["sellerUserId"], equals: sellerUserId } };
    const latestAttempt = () => prisma.syncRun.findFirst({
      where: syncScope,
      orderBy: { startedAt: "desc" },
      select: { id: true, status: true, startedAt: true, finishedAt: true, itemsRead: true, itemsSaved: true, metadata: true },
    });
    const [history, previousAttempt, completeAttempt] = await Promise.all([
      ordersHistoryCoverage({ workspaceId, sellerUserId, days: 30, maxAgeMs: 36 * 60 * 60 * 1000 }),
      latestAttempt(),
      prisma.syncRun.findFirst({
        where: { ...syncScope, status: "SUCCESS", finishedAt: { not: null } },
        orderBy: { finishedAt: "desc" },
        select: { finishedAt: true },
      }),
    ]);
    const historyComplete = history.complete;

    let sync = null;
    let currentAttempt = previousAttempt;
    let lastCompleteAt = completeAttempt?.finishedAt ?? null;
    const initial = catalogSyncView(previousAttempt, lastCompleteAt);
    const stale = !previousAttempt || Date.now() - (previousAttempt.finishedAt ?? previousAttempt.startedAt).getTime() >= CATALOG_REFRESH_MS;
    if (initial.state !== "RUNNING" && (refresh || stale)) {
      const startedAt = new Date();
      // A falha da API não esconde o catálogo guardado. O estado vem junto
      // da lista e distingue uma leitura antiga de um catálogo realmente vazio.
      let refreshFailed = false;
      try {
        sync = await syncMercadoLivreProducts(session.account.id);
      } catch {
        refreshFailed = true;
      }
      currentAttempt = await latestAttempt();
      if (refreshFailed && (!currentAttempt || currentAttempt.id === previousAttempt?.id)) {
        // A tentativa pode ter parado antes de registrar o lote (ex.: renovação de sessão).
        currentAttempt = { id: "not-recorded", status: "ERROR", startedAt, finishedAt: new Date(), itemsRead: 0, itemsSaved: 0, metadata: null };
      }
      if (currentAttempt?.status === "SUCCESS") lastCompleteAt = currentAttempt.finishedAt;
    }
    const catalogSync = catalogSyncView(currentAttempt, lastCompleteAt);

    // Encerrados e apagados no Mercado Livre saem das listas; as vendas antigas continuam no histórico.
    const products = await prisma.mercadoLivreProduct.findMany({
      where: { sellerUserId, status: { not: "closed" } },
      orderBy: [
        { status: "asc" },
        { soldQuantity: "desc" },
        { updatedAt: "desc" },
      ],
    });

    const costSuggestions = suggestCosts(products.map((p) => ({
      mlItemId: p.mlItemId, title: p.title, catalogProductId: p.catalogProductId, userProductId: p.userProductId,
      price: p.currentPrice == null ? null : Number(p.currentPrice),
      netCost: p.supplierPrice == null ? null : Number(p.supplierPrice) * (1 - Number(p.discountPercent) / 100),
    })));

    // Decisões de estoque usam 30 dias; a coluna de vendas segue o período escolhido na tela.
    const periodParam = Number(url.searchParams.get("days") ?? 30);
    const periodDays = [7, 30, 90].includes(periodParam) ? periodParam : 30;
    const recentFrom = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
    const periodUnitsByItem = new Map<string, { units: number; revenue: number }>();
    if (periodDays !== 30) {
      const rows = await prisma.mercadoLivreOrderItem.groupBy({
        by: ["mlItemId"],
        where: { order: { sellerUserId, status: "paid", refundDetected: false, dateCreated: { gte: new Date(Date.now() - periodDays * 24 * 60 * 60 * 1000) } } },
        _sum: { quantity: true },
      });
      for (const r of rows) periodUnitsByItem.set(r.mlItemId, { units: Number(r._sum.quantity ?? 0), revenue: 0 });
    }
    // Avisa a tela quando o período escolhido ainda não está todo importado (a coluna pode vir menor).
    const periodComplete = periodDays === 30
      ? historyComplete
      : (await ordersHistoryCoverage({ workspaceId: session.account.workspaceId, sellerUserId, days: periodDays, maxAgeMs: 36 * 60 * 60 * 1000 })).complete;
    const recentItems = await prisma.mercadoLivreOrderItem.findMany({
      where: {
        order: {
          sellerUserId,
          status: "paid", refundDetected: false,
          dateCreated: { gte: recentFrom },
        },
      },
      include: {
        order: {
          select: {
            status: true,
            dateCreated: true, economicsVersion: true, profitabilityStatus: true,
          },
        },
      },
    });

    const skuValues = products
      .map((item) => item.sku)
      .filter((sku): sku is string => Boolean(sku));

    const localProducts = skuValues.length
      ? await prisma.product.findMany({
          where: { workspaceId: session.account.workspaceId, sku: { in: skuValues } },
          select: {
            sku: true,
            supplierPrice: true,
            discountPercent: true,
          },
        })
      : [];

    const costBySku = new Map(
      localProducts
        .filter((item) => item.sku)
        .map((item) => [
          item.sku as string,
          Number(item.supplierPrice) *
            (1 - Number(item.discountPercent) / 100),
        ]),
    );

    const salesByItem = new Map<
      string,
      {
        units: number;
        revenue: number;
        realizedProfit: number;
        profitKnownRevenue: number;
      }
    >();

    for (const row of recentItems) {
      const current = salesByItem.get(row.mlItemId) ?? {
        units: 0,
        revenue: 0,
        realizedProfit: 0,
        profitKnownRevenue: 0,
      };

      const revenue = Number(row.unitPrice) * row.quantity;
      current.units += row.quantity;
      current.revenue += revenue;

      if (row.profit != null && row.order.economicsVersion === 1 && row.order.profitabilityStatus === "REALIZED") {
        current.realizedProfit += Number(row.profit);
        current.profitKnownRevenue += revenue;
      }

      salesByItem.set(row.mlItemId, current);
    }

    const active = products.filter((item) => item.status === "active");
    const stockUnits = active.reduce(
      (sum, item) => sum + item.availableQuantity,
      0,
    );
    const soldUnits = products.reduce(
      (sum, item) => sum + item.soldQuantity,
      0,
    );

    const productRows = await Promise.all(
      products.map(async (item) => {
        const recent = salesByItem.get(item.mlItemId) ?? {
          units: 0,
          revenue: 0,
          realizedProfit: 0,
          profitKnownRevenue: 0,
        };
        const dailyVelocity = recent.units / 30;
        const coverageDays =
          dailyVelocity > 0
            ? item.availableQuantity / dailyVelocity
            : null;
        const realizedMargin =
          recent.profitKnownRevenue > 0
            ? (recent.realizedProfit / recent.profitKnownRevenue) * 100
            : null;
        const directUnitCost =
          item.supplierPrice == null
            ? null
            : Number(item.supplierPrice) *
              (1 - Number(item.discountPercent) / 100);
        const unitCost =
          directUnitCost ??
          (item.sku ? costBySku.get(item.sku) ?? null : null);

        let estimatedEconomics: {
          saleFee: number;
          shippingCost: number;
          estimatedProfit: number;
          estimatedMarginPercent: number;
          amountReceived: number;
        } | null = null;

        const currentPrice =
          item.currentPrice == null ? null : Number(item.currentPrice);

        if (
          url.searchParams.get("quote") === "1" &&
          unitCost != null &&
          currentPrice != null &&
          currentPrice > 0 &&
          item.categoryId && settings.taxPercent != null
        ) {
          const listingType = listingTypeFromId(item.listingTypeId);

          const logistics = confirmedListingLogistics(item.raw);
          const shippingQuote = logistics ? await getExistingItemShippingQuote({
              accessToken: session.accessToken,
              userId: sellerUserId,
              itemId: item.mlItemId,
              price: currentPrice,
              listingType,
              freeShipping: item.freeShipping,
            }).catch(() => null) : null;
          const feeQuote = logistics && shippingQuote ? await getListingPriceQuote({
            accessToken: session.accessToken,
            price: currentPrice,
            categoryId: item.categoryId,
            listingType,
            ...logistics,
            billableWeightGrams: shippingQuote.billableWeight || undefined,
          }).catch(() => null) : null;

          if (feeQuote && shippingQuote) {
            const saleFee = feeQuote.saleFeeAmount;
            const shippingCost = shippingQuote.shippingCost;
            const amountReceived = currentPrice - saleFee - shippingCost;
            const estimatedProfit = amountReceived - unitCost - Number(settings.operatingCostDefault) - currentPrice * Number(settings.taxPercent) / 100;
            const estimatedMarginPercent =
              currentPrice > 0
                ? (estimatedProfit / currentPrice) * 100
                : 0;

            estimatedEconomics = {
              saleFee,
              shippingCost,
              estimatedProfit,
              estimatedMarginPercent,
              amountReceived,
            };
          }
        }

        let healthAction:
          | "ADD_COST"
          | "STOP_BUYING"
          | "RESTOCK"
          | "WATCH"
          | "MAINTAIN"
          | "VALIDATE_PROFIT"
          | "OBSERVE" = "OBSERVE";

        const decisionMargin =
          estimatedEconomics?.estimatedMarginPercent ?? realizedMargin ?? null;

        if (unitCost == null) {
          healthAction = "ADD_COST";
        } else if (decisionMargin == null && recent.units === 0) {
          // Com custo e sem nenhuma venda em 30 dias não há lucro para validar: é estoque sem giro.
          healthAction = "OBSERVE";
        } else if (decisionMargin != null && decisionMargin < 10) {
          healthAction = "STOP_BUYING";
        } else if (decisionMargin == null || (!estimatedEconomics && recentItems.some((row) => row.mlItemId === item.mlItemId && row.unitCost != null && Math.abs(Number(row.unitCost) - unitCost) >= 0.01))) {
          healthAction = "VALIDATE_PROFIT";
        } else if (decisionMargin < Number(settings.targetMarginPercent)) {
          healthAction = "WATCH";
        } else if (!historyComplete) {
          healthAction = "VALIDATE_PROFIT";
        } else if (
          recent.units > 0 &&
          coverageDays != null &&
          coverageDays <= settings.leadTimeDays + settings.safetyStockDays
        ) {
          healthAction = "RESTOCK";
        } else if (
          recent.units > 0 &&
          coverageDays != null &&
          coverageDays <= settings.leadTimeDays + settings.safetyStockDays + 7
        ) {
          healthAction = "WATCH";
        } else if (recent.units > 0 && decisionMargin != null) {
          healthAction = "MAINTAIN";
        } else if (unitCost != null && decisionMargin == null) {
          healthAction = "VALIDATE_PROFIT";
        }

        const targetStock =
          dailyVelocity > 0 ? Math.ceil(dailyVelocity * Math.max(settings.stockCoverageDays, settings.leadTimeDays + settings.safetyStockDays)) : 0;
        const suggestedReorder = healthAction === "RESTOCK" && historyComplete ? Math.max(0, targetStock - item.availableQuantity) : 0;
        const capitalNeeded =
          unitCost != null && suggestedReorder > 0
            ? unitCost * suggestedReorder
            : null;
        const inventoryCapital =
          unitCost != null ? unitCost * item.availableQuantity : null;
        const grossMarkupPercent =
          unitCost != null &&
          currentPrice != null &&
          unitCost > 0
            ? ((currentPrice - unitCost) / unitCost) * 100
            : null;

        const score = listingScore({
          status: item.status,
          unitCost,
          decisionMargin,
          recentUnits: recent.units,
          coverageDays,
          visitsTotal: item.visitsTotal,
        });

        return {
          id: item.id,
          mlItemId: item.mlItemId,
          title: item.title,
          sku: item.sku,
          categoryId: item.categoryId,
          status: item.status,
          listingTypeId: item.listingTypeId,
          channel: item.catalogProductId ? "CATALOG" : "TRADITIONAL",
          catalogProductId: item.catalogProductId,
          userProductId: item.userProductId,
          listingCreatedAt: item.listingCreatedAt,
          currentPrice,
          availableQuantity: item.availableQuantity,
          soldQuantity: item.soldQuantity,
          visitsTotal: item.visitsTotal,
          permalink: item.permalink,
          thumbnail: item.thumbnail,
          freeShipping: item.freeShipping,
          supplier: item.supplier,
          supplierPrice:
            item.supplierPrice == null ? null : Number(item.supplierPrice),
          discountPercent: Number(item.discountPercent),
          netUnitCost: unitCost,
          costSuggestion: unitCost == null ? costSuggestions.get(item.mlItemId) ?? null : null,
          lastSyncedAt: item.lastSyncedAt,
          score,
          economics: estimatedEconomics,
          health: {
            periodDays: 30,
            unitsSold: recent.units,
            periodSalesDays: periodDays,
            periodUnitsSold: periodDays === 30 ? recent.units : periodUnitsByItem.get(item.mlItemId)?.units ?? 0,
            revenue: recent.revenue,
            dailyVelocity,
            coverageDays,
            realizedMarginPercent: realizedMargin,
            decisionMarginPercent: decisionMargin,
            unitCost,
            grossMarkupPercent,
            inventoryCapital,
            action: healthAction,
            suggestedReorder,
            capitalNeeded,
          },
        };
      }),
    );

    return NextResponse.json({
      sellerUserId,
      nickname: session.account.nickname,
      sync,
      catalogSync,
      periodComplete,
      summary: {
        total: products.length,
        active: active.length,
        paused: products.filter((item) => item.status === "paused").length,
        closed: await prisma.mercadoLivreProduct.count({ where: { sellerUserId, status: "closed" } }),
        stockUnits,
        soldUnits,
      },
      products: productRows,
    });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Falha ao carregar produtos.";
    return NextResponse.json({ error: message }, { status: 502 });
  }
}
