import { getCatalogCompetition, getItemDailyVisits } from "@/lib/mercado-livre";
import { ordersHistoryCoverage } from "@/lib/order-sync-coverage";
import { prisma } from "@/lib/prisma";
import {
  detectSalesDrop,
  diagnoseDrop,
  DROP_BASELINE_DAYS,
  DROP_RECENT_DAYS,
  parseCatalogCompetition,
  type CatalogSignal,
  type SalesDropSignal,
} from "@/lib/pilot/signals-rules";

const DAY = 86_400_000;
/** Limites de chamadas ao ML por briefing (o resto fica para a próxima leitura). */
const MAX_CATALOG_CHECKS = 25;
const MAX_DROP_VISIT_CHECKS = 8;

function isCatalogListing(raw: unknown) {
  const r = raw as { catalog_listing?: unknown; body?: { catalog_listing?: unknown } } | null;
  return r?.catalog_listing === true || r?.body?.catalog_listing === true;
}

/** Destaque no catálogo dos anúncios de catálogo ativos (GET /items/{id}/price_to_win). */
export async function loadCatalogSignals(input: { accessToken: string; sellerId: string }) {
  const rows = await prisma.mercadoLivreProduct.findMany({
    where: { sellerUserId: input.sellerId, status: "active" },
    orderBy: { soldQuantity: "desc" },
    select: { mlItemId: true, raw: true },
  });
  const ids = rows.filter((r) => isCatalogListing(r.raw)).map((r) => r.mlItemId);
  const checked = ids.slice(0, MAX_CATALOG_CHECKS);
  let failed = 0;
  const signals = await Promise.all(
    checked.map((itemId) =>
      getCatalogCompetition({ accessToken: input.accessToken, itemId })
        .then((raw) => parseCatalogCompetition(itemId, raw))
        .catch(() => {
          failed += 1;
          return null;
        }),
    ),
  );
  const notes: string[] = [];
  if (ids.length > checked.length) notes.push(`Destaque do catálogo conferido nos ${checked.length} anúncios de catálogo que mais vendem (de ${ids.length}).`);
  if (failed) notes.push(`Não consegui ler o destaque do catálogo de ${failed} anúncio(s) agora.`);
  return { catalog: signals.filter((s): s is CatalogSignal => s != null), notes };
}

/**
 * Pedidos dos últimos 7 dias contra o ritmo dos 28 anteriores, por anúncio.
 * Só os que caíram de verdade (teste de Poisson) têm as visitas lidas no ML.
 */
export async function loadSalesDropSignals(input: { accessToken: string; workspaceId: string; sellerId: string; now?: Date }) {
  const now = input.now ?? new Date();
  const totalDays = DROP_RECENT_DAYS + DROP_BASELINE_DAYS;
  const notes: string[] = [];
  const coverage = await ordersHistoryCoverage({ workspaceId: input.workspaceId, days: totalDays, maxAgeMs: 36 * 3_600_000 });
  if (!coverage.complete) {
    notes.push(`Queda de vendas só é avaliada com ${totalDays} dias de pedidos sincronizados.`);
    return { drops: [] as SalesDropSignal[], notes };
  }
  const from = new Date(now.getTime() - totalDays * DAY);
  const recentFrom = now.getTime() - DROP_RECENT_DAYS * DAY;
  const lines = await prisma.mercadoLivreOrderItem.findMany({
    where: { order: { sellerUserId: input.sellerId, status: "paid", refundDetected: false, dateCreated: { gte: from } } },
    select: { mlItemId: true, quantity: true, unitPrice: true, order: { select: { dateCreated: true } } },
  });
  const per = new Map<string, { recent: number; baseline: number; units: number; revenue: number }>();
  for (const line of lines) {
    const row = per.get(line.mlItemId) ?? { recent: 0, baseline: 0, units: 0, revenue: 0 };
    if (line.order.dateCreated.getTime() >= recentFrom) row.recent += 1;
    else {
      row.baseline += 1;
      row.units += line.quantity;
      row.revenue += Number(line.unitPrice) * line.quantity;
    }
    per.set(line.mlItemId, row);
  }
  const candidates = [...per.entries()]
    .map(([mlItemId, r]) => ({ mlItemId, r, drop: detectSalesDrop({ recentOrders: r.recent, baselineOrders: r.baseline }) }))
    .filter((c) => c.drop != null)
    .sort((a, b) => b.drop!.expected - b.drop!.observed - (a.drop!.expected - a.drop!.observed));
  const ending = now.toISOString().slice(0, 10);
  const drops = await Promise.all(
    candidates.map(async (c, index) => {
      let recentVisits: number | null = null;
      let baselineVisits: number | null = null;
      if (index < MAX_DROP_VISIT_CHECKS) {
        const days = await getItemDailyVisits({ accessToken: input.accessToken, itemId: c.mlItemId, last: totalDays, ending }).catch(() => null);
        if (days && days.length >= totalDays - 2) {
          const cut = recentFrom - DAY / 2;
          recentVisits = days.filter((d) => Date.parse(d.date) >= cut).reduce((s, d) => s + d.total, 0);
          baselineVisits = days.filter((d) => Date.parse(d.date) < cut).reduce((s, d) => s + d.total, 0);
        }
      }
      const signal: SalesDropSignal = {
        mlItemId: c.mlItemId,
        ...c.drop!,
        ...diagnoseDrop({ recentOrders: c.r.recent, baselineOrders: c.r.baseline, recentVisits, baselineVisits }),
        baselineAvgPrice: c.r.units ? Math.round((c.r.revenue / c.r.units) * 100) / 100 : null,
      };
      return signal;
    }),
  );
  return { drops, notes };
}
