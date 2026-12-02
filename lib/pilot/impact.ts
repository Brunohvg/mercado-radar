import { prisma } from "@/lib/prisma";
import { IMPACT_WINDOW_DAYS, measureImpact, type ImpactSale } from "@/lib/pilot/impact-rules";

const LABELS: Record<string, string> = {
  UPDATE_PRICE: "Mudou o preço",
  EDIT_LISTING: "Editou o anúncio",
  IMPROVE_LISTING: "Melhorou o anúncio",
  JOIN_PROMOTION: "Entrou numa promoção",
  ADS_PAUSE: "Pausou o anúncio pago",
  ADS_ACTIVATE: "Reativou o anúncio pago",
  ADS_ADD_TO_CAMPAIGN: "Começou a anunciar",
};

/** Ações aplicadas pelo Radar nos últimos 60 dias e o que aconteceu com as vendas de cada produto. */
export async function loadActionImpact(input: { workspaceId: string; sellerId: string }) {
  const now = new Date();
  const since = new Date(now.getTime() - 60 * 86_400_000);
  const actions = await prisma.pilotActionLog.findMany({
    where: { workspaceId: input.workspaceId, sellerId: input.sellerId, status: "DONE", createdAt: { gte: since }, kind: { in: Object.keys(LABELS) }, mlItemId: { startsWith: "MLB" } },
    orderBy: { createdAt: "desc" },
    take: 60,
  });
  // A ação mais recente de cada produto: ações antigas do mesmo produto se misturam no "depois".
  const latest = [...new Map(actions.map((a) => [a.mlItemId, a])).values()].slice(0, 12);
  if (!latest.length) return [];
  const ids = latest.map((a) => a.mlItemId);
  const from = new Date(Math.min(...latest.map((a) => a.createdAt.getTime())) - IMPACT_WINDOW_DAYS * 86_400_000);
  const [items, products] = await Promise.all([
    prisma.mercadoLivreOrderItem.findMany({
      where: { mlItemId: { in: ids }, order: { sellerUserId: input.sellerId, status: "paid", refundDetected: false, dateCreated: { gte: from } } },
      select: { mlItemId: true, quantity: true, unitPrice: true, order: { select: { dateCreated: true } } },
    }),
    prisma.mercadoLivreProduct.findMany({ where: { sellerUserId: input.sellerId, mlItemId: { in: ids } }, select: { mlItemId: true, title: true } }),
  ]);
  const titles = new Map(products.map((p) => [p.mlItemId, p.title]));
  const sales = new Map<string, ImpactSale[]>();
  for (const row of items)
    sales.set(row.mlItemId, [...(sales.get(row.mlItemId) ?? []), { at: row.order.dateCreated, quantity: row.quantity, revenue: Number(row.unitPrice) * row.quantity }]);
  return latest.map((a) => ({
    id: a.id,
    mlItemId: a.mlItemId,
    title: titles.get(a.mlItemId) ?? a.mlItemId,
    kind: a.kind,
    label: LABELS[a.kind] ?? a.kind,
    at: a.createdAt.toISOString(),
    before: a.before,
    after: a.after,
    impact: measureImpact({ actionAt: a.createdAt, now, sales: sales.get(a.mlItemId) ?? [] }),
  }));
}
