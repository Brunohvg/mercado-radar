import { ordersHistoryCoverage } from "@/lib/order-sync-coverage";
import { getSalesReport } from "@/lib/sales-report";
import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getMlSession } from "@/lib/mercado-livre";
import { syncMercadoLivreOrders } from "@/lib/ml-sync";
import { getWorkspaceSettings } from "@/lib/workspace-settings";
import { suggestCosts } from "@/lib/cost-family";
import { brDate, previousPeriod, resolvePeriod } from "@/lib/period";
import { ECONOMICS_VERSION } from "@/lib/sales-economics";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const refresh = url.searchParams.get("refresh") === "1";
    const period = resolvePeriod(url.searchParams);
    const days = period.syncDays;

    const session = await getMlSession();
    const sellerUserId = session.account.mercadoLivreUserId;
    const range = { gte: period.from, lt: period.to };

    const page = Math.max(1, Math.min(100000, Math.floor(Number(url.searchParams.get("page")) || 1)));
    const limit = 100;
    let count = await prisma.mercadoLivreOrder.count({
      where: {
        sellerUserId,
        dateCreated: range,
      },
    });
    // Sem nenhum pedido importado ainda (conta nova): importa antes de responder.
    const anyOrder = count > 0 || (await prisma.mercadoLivreOrder.count({ where: { sellerUserId } })) > 0;

    // Período escolhido ainda não importado (ex.: 90 dias com só 30 importados): importa,
    // mas no máximo uma vez a cada 30 minutos para não sincronizar a cada carregamento.
    const workspaceId = session.account.workspaceId;
    const coverageMaxAge = 36 * 60 * 60 * 1000;
    let needsHistory = false;
    if (!refresh && anyOrder) {
      const covered = await ordersHistoryCoverage({ workspaceId, sellerUserId, days, maxAgeMs: coverageMaxAge });
      if (!covered.complete) {
        const recent = await prisma.syncRun.findFirst({
          // Qualquer tentativa recente (inclusive com erro ou ainda rodando) segura uma nova.
          where: { workspaceId, kind: "ML_ORDERS", startedAt: { gte: new Date(Date.now() - 30 * 60 * 1000) } },
          select: { id: true },
        });
        needsHistory = !recent;
      }
    }

    let sync = null;
    if (refresh || !anyOrder || needsHistory) {
      sync = await syncMercadoLivreOrders(days);
      count = await prisma.mercadoLivreOrder.count({ where: { sellerUserId, dateCreated: range } });
    }

    const orders = await prisma.mercadoLivreOrder.findMany({
      where: {
        sellerUserId,
        dateCreated: range,
      },
      include: {
        items: {
          orderBy: { createdAt: "asc" },
        },
      },
      orderBy: { dateCreated: "desc" },
      skip: (page - 1) * limit,
      take: limit,
    });

    const before = previousPeriod(period);
    const paidBefore = { sellerUserId, status: "paid", refundDetected: false, currencyId: "BRL", dateCreated: { gte: before.from, lt: before.to } };
    const [report, settings, prevAll, prevProfit] = await Promise.all([
      getSalesReport(sellerUserId, { from: period.from, to: period.to }),
      getWorkspaceSettings(session.account.workspaceId),
      prisma.mercadoLivreOrder.aggregate({ where: paidBefore, _sum: { totalAmount: true }, _count: true }),
      prisma.mercadoLivreOrder.aggregate({ where: { ...paidBefore, profit: { not: null }, profitabilityStatus: "REALIZED", economicsVersion: ECONOMICS_VERSION }, _sum: { profit: true }, _count: true }),
    ]);
    // Vendas por dia do período (horário de Brasília), para o gráfico.
    const dailyRows = await prisma.$queryRaw<Array<{ day: string; revenue: number; orders: number; profit: number | null; profitOrders: number }>>`
      SELECT to_char(("dateCreated" AT TIME ZONE 'UTC') AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM-DD') AS day,
             COALESCE(SUM("totalAmount"), 0)::float AS revenue,
             COUNT(*)::int AS orders,
             SUM(CASE WHEN "profitabilityStatus" = 'REALIZED' AND "economicsVersion" = ${ECONOMICS_VERSION} THEN profit END)::float AS profit,
             COUNT(*) FILTER (WHERE "profitabilityStatus" = 'REALIZED' AND "economicsVersion" = ${ECONOMICS_VERSION} AND profit IS NOT NULL)::int AS "profitOrders"
      FROM "MercadoLivreOrder"
      WHERE "sellerUserId" = ${sellerUserId} AND status = 'paid' AND "refundDetected" = false AND "currencyId" = 'BRL'
        AND "dateCreated" >= ${period.from} AND "dateCreated" < ${period.to}
      GROUP BY 1 ORDER BY 1`;
    const byDay = new Map(dailyRows.map((r) => [r.day, r]));
    const daily: Array<{ date: string; revenue: number; orders: number; profit: number | null; partial?: boolean }> = [];
    // Janela móvel começa no meio de um dia: esse pedaço de dia some do gráfico para não parecer queda.
    const rolling = ["7", "30", "90"].includes(period.key);
    const firstDay = rolling ? new Date(new Date(period.fromDate + "T12:00:00Z").getTime() + 86_400_000).toISOString().slice(0, 10) : period.fromDate;
    const todayBr = brDate(new Date());
    for (let d = firstDay; d <= period.toDate && daily.length < 370; ) {
      const r = byDay.get(d);
      daily.push({ date: d, revenue: Math.round((r?.revenue ?? 0) * 100) / 100, orders: r?.orders ?? 0, profit: r && r.profitOrders ? Math.round((r.profit ?? 0) * 100) / 100 : null });
      // Hoje ainda não acabou: o gráfico mostra como parcial e não entra na média.
      if (d === todayBr && period.to.getTime() > Date.now()) daily[daily.length - 1].partial = true;
      const next = new Date(d + "T12:00:00Z");
      next.setUTCDate(next.getUTCDate() + 1);
      d = next.toISOString().slice(0, 10);
    }
    // Só compara se o período anterior também estiver importado.
    const beforeDays = Math.ceil((Date.now() - before.from.getTime()) / 86_400_000);
    const beforeCovered = (await ordersHistoryCoverage({ workspaceId, sellerUserId, days: beforeDays, maxAgeMs: 36 * 60 * 60 * 1000 })).complete;
    const previous = beforeCovered
      ? { grossRevenue: Number(prevAll._sum.totalAmount ?? 0), orders: prevAll._count, realizedProfit: prevProfit._count ? Number(prevProfit._sum.profit ?? 0) : null }
      : null;
    // Produto sem custo que é kit/pacote/cor de outro com custo: sugere o custo e mostra a origem.
    const catalog = await prisma.mercadoLivreProduct.findMany({
      where: { sellerUserId },
      select: { mlItemId: true, title: true, catalogProductId: true, userProductId: true, supplierPrice: true, discountPercent: true, currentPrice: true },
    });
    const listed = new Set(catalog.map((p) => p.mlItemId));
    const suggestions = suggestCosts([
      ...catalog.map((p) => ({ ...p, price: p.currentPrice == null ? null : Number(p.currentPrice), netCost: p.supplierPrice == null ? null : Number(p.supplierPrice) * (1 - Number(p.discountPercent) / 100) })),
      ...report.productRows.filter((r) => !listed.has(r.mlItemId)).map((r) => ({ mlItemId: r.mlItemId, title: r.title, netCost: r.unitCost, price: r.units ? r.revenue / r.units : null })),
    ]);
    const productRows = report.productRows.map((r) => ({ ...r, costSuggestion: r.unitCost == null ? suggestions.get(r.mlItemId) ?? null : null }));
    const lastSync = await prisma.syncRun.findFirst({ where: { workspaceId: session.account.workspaceId, kind: "ML_ORDERS", status: "SUCCESS" }, orderBy: { finishedAt: "desc" } });
    const coverage = await ordersHistoryCoverage({ workspaceId, sellerUserId, days, maxAgeMs: coverageMaxAge });
    return NextResponse.json({
      sellerUserId, nickname: session.account.nickname, days, sync,
      previous,
      daily,
      period: { key: period.key, label: period.label, fromDate: period.fromDate, toDate: period.toDate, lengthDays: period.lengthDays },
      summary: report.summary, topProducts: report.topProducts, missingCosts: report.missingCosts, productRows, targetMarginPercent: Number(settings.targetMarginPercent),
      pagination: { page, limit, total: count, pages: Math.ceil(count / limit) },
      dataQuality: { syncedAt: lastSync?.finishedAt ?? null, reportComplete: coverage.complete },
      orders: orders.map((order) => ({
        id: order.id,
        mlOrderId: order.mlOrderId,
        status: order.status,
        dateCreated: order.dateCreated,
        dateClosed: order.dateClosed,
        currencyId: order.currencyId,
        totalAmount: Number(order.totalAmount),
        paidAmount: Number(order.paidAmount),
        marketplaceFeeTotal:
          order.marketplaceFeeTotal == null
            ? null
            : Number(order.marketplaceFeeTotal),
        shippingId: order.shippingId,
        shippingCost:
          order.shippingCost == null ? null : Number(order.shippingCost),
        buyerNickname: order.buyerNickname,
        profit:
          order.economicsVersion !== 1 || order.status !== "paid" || order.refundDetected || order.profit == null ? null : Number(order.profit),
        marginPercent:
          order.marginPercent == null
            ? null
            : Number(order.marginPercent),
        profitabilityStatus: order.profitabilityStatus,
        items: order.items.map((item) => ({
          id: item.id,
          mlItemId: item.mlItemId,
          variationId: item.variationId,
          title: item.title,
          sku: item.sku,
          quantity: item.quantity,
          unitPrice: Number(item.unitPrice),
          saleFee:
            item.saleFee == null ? null : Number(item.saleFee),
          unitCost:
            item.unitCost == null ? null : Number(item.unitCost),
        })),
      })),
    });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Falha ao carregar vendas.";
    return NextResponse.json({ error: message }, { status: 502 });
  }
}
