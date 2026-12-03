import { prisma } from "@/lib/prisma";
import { getSalesReport } from "@/lib/sales-report";
import { reviewAdsPortfolio } from "@/lib/ads-portfolio-review";
import { getWorkspaceSettings } from "@/lib/workspace-settings";
import { ordersHistoryCoverage } from "@/lib/order-sync-coverage";
import { getPublicUser, type getMlSession } from "@/lib/mercado-livre";
import { evaluateAccountHealth } from "@/lib/account-health";
import type { StoreFacts } from "@/lib/assistant/answer";
import { resolvePeriod } from "@/lib/period";

type Session = Awaited<ReturnType<typeof getMlSession>>;

/** Junta, de uma vez, o que o assistente precisa saber da loja. Só leitura. */
export async function loadStoreFacts(session: Session): Promise<StoreFacts> {
  const seller = session.account.mercadoLivreUserId;
  const workspaceId = session.account.workspaceId;
  const calendarKeys = ["hoje", "ontem", "mes", "mes-passado"] as const;
  const calendarReports = Promise.all(
    calendarKeys.map((key) => {
      const p = resolvePeriod(new URLSearchParams({ periodo: key }));
      return getSalesReport(seller, { from: p.from, to: p.to });
    }),
  );
  const [products, r7, r30, r90, settings, coverage, ads, reputation] = await Promise.all([
    prisma.mercadoLivreProduct.findMany({
      where: { sellerUserId: seller, status: { in: ["active", "paused"] } },
      select: { mlItemId: true, title: true, currentPrice: true, availableQuantity: true, supplierPrice: true, discountPercent: true },
    }),
    getSalesReport(seller, 7),
    getSalesReport(seller, 30),
    getSalesReport(seller, 90),
    getWorkspaceSettings(workspaceId),
    ordersHistoryCoverage({ workspaceId, days: 30, maxAgeMs: 36 * 3_600_000 }),
    // Usa a análise guardada (até 6 h); não dispara chamadas novas a cada pergunta.
    reviewAdsPortfolio(session, 6 * 3_600_000).catch(() => null),
    // Perfil da conta fica em cache por 30 min no cliente do ML.
    getPublicUser({ accessToken: session.accessToken, userId: seller })
      .then((u) => evaluateAccountHealth(u.seller_reputation as never))
      .catch(() => null),
  ]);
  const rows = new Map(r30.productRows.map((r) => [r.mlItemId, r]));
  const adsById = new Map((ads?.items ?? []).map((i) => [i.id, i]));
  const totals = (r: typeof r30) => ({
    revenue: r.summary.grossRevenue,
    orders: r.summary.orders,
    units: r.summary.units,
    profit: r.summary.profitReadyCount ? r.summary.realizedProfit : null,
    profitCoverage: Math.round(r.summary.profitCoveragePercent ?? 0),
  });
  return {
    storeName: session.account.nickname ?? "sua loja",
    leadTimeDays: settings.leadTimeDays,
    historyComplete: coverage.complete,
    reputation,
    totals: { 7: totals(r7), 30: totals(r30), 90: totals(r90) },
    calendar: Object.fromEntries((await calendarReports).map((r, i) => [calendarKeys[i], totals(r)])),
    products: products.map((p) => {
      const row = rows.get(p.mlItemId);
      const ad = adsById.get(p.mlItemId);
      const known = row && row.profit != null && row.coveragePercent >= 70;
      return {
        id: p.mlItemId,
        title: p.title,
        price: p.currentPrice == null ? null : Number(p.currentPrice),
        stock: p.availableQuantity,
        units30: row?.units ?? 0,
        revenue30: row?.revenue ?? 0,
        // Lucro por unidade só das vendas com custo apurado.
        profitPerUnit: known && row.units - row.unitsWithoutCost > 0 ? Math.round((row.profit! / (row.units - row.unitsWithoutCost)) * 100) / 100 : null,
        cost: p.supplierPrice == null ? null : Number(p.supplierPrice) * (1 - Number(p.discountPercent) / 100),
        ads: ad ? { action: ad.action, reason: ad.reason, daily: ad.daily, perUnit: ad.perUnit, acosTarget: ad.acosTarget ?? null } : null,
      };
    }),
  };
}
