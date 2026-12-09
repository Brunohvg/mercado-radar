import { getWorkspaceMlAccount } from "@/lib/mercado-livre";
import { ordersHistoryCoverage } from "@/lib/order-sync-coverage";
import { prisma } from "@/lib/prisma";
import { buildStoreIdeas, OPPORTUNITY_DAYS } from "@/lib/store-opportunities";

export async function loadStoreOpportunities(workspaceId: string) {
  const account = await getWorkspaceMlAccount(workspaceId);
  if (!account) return null;
  const sellerUserId = account.mercadoLivreUserId;
  const to = new Date();
  const from = new Date(to.getTime() - OPPORTUNITY_DAYS * 86_400_000);
  const [orders, products, settings, coverage] = await Promise.all([
    prisma.mercadoLivreOrderItem.groupBy({
      by: ["orderId", "mlItemId"],
      where: {
        quantity: { gt: 0 },
        order: { sellerUserId, dateCreated: { gte: from, lte: to }, currencyId: "BRL",
          status: "paid", refundDetected: false },
      },
      _sum: { quantity: true },
    }),
    prisma.mercadoLivreProduct.findMany({
      where: { sellerUserId, status: "active" },
      select: { mlItemId: true, title: true, status: true, availableQuantity: true,
        supplierPrice: true, discountPercent: true },
    }),
    prisma.appSettings.findUnique({
      where: { id: workspaceId }, select: { taxPercent: true, operatingCostDefault: true, targetMarginPercent: true },
    }),
    ordersHistoryCoverage({ workspaceId, sellerUserId, days: OPPORTUNITY_DAYS, maxAgeMs: 36 * 3_600_000 }),
  ]);
  const ideas = buildStoreIdeas(products.map(p => ({
    id:p.mlItemId, title:p.title, status:p.status, stock:p.availableQuantity,
    cost:p.supplierPrice == null ? null : Number(p.supplierPrice) * (1 - Number(p.discountPercent)/100),
  })), orders.map(row => ({ itemId:row.mlItemId, orderId:row.orderId, units:row._sum.quantity ?? 0 })));
  return {
    ideas, orderCount: new Set(orders.map(o => o.orderId)).size, coverage,
    settings: { tax: settings?.taxPercent == null ? null : Number(settings.taxPercent),
      operating: settings ? Number(settings.operatingCostDefault) : null,
      margin: settings ? Number(settings.targetMarginPercent) : null },
  };
}
