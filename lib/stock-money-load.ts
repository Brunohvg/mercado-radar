import { prisma } from "@/lib/prisma";
import { stockMoney, type StockSales } from "@/lib/stock-money";

const DAYS = 90;

/** Lê produtos e vendas de 90 dias do vendedor e calcula curva ABC e estoque parado. */
export async function loadStockMoney(sellerUserId: string) {
  const from = new Date(Date.now() - DAYS * 86_400_000);
  const [products, items] = await Promise.all([
    prisma.mercadoLivreProduct.findMany({
      where: { sellerUserId, status: { not: "closed" } },
      select: { mlItemId: true, title: true, status: true, currentPrice: true, availableQuantity: true, supplierPrice: true, discountPercent: true, listingCreatedAt: true, permalink: true, thumbnail: true },
    }),
    prisma.mercadoLivreOrderItem.findMany({
      where: { order: { sellerUserId, status: "paid", refundDetected: false, dateCreated: { gte: from } } },
      select: { mlItemId: true, quantity: true, unitPrice: true, profit: true, order: { select: { dateCreated: true } } },
    }),
  ]);
  const sales = new Map<string, StockSales>();
  for (const i of items) {
    const s = sales.get(i.mlItemId) ?? { mlItemId: i.mlItemId, units: 0, revenue: 0, profit: 0 as number | null, lastSaleAt: null as Date | null };
    s.units += i.quantity;
    s.revenue += Number(i.unitPrice) * i.quantity;
    s.profit = s.profit == null || i.profit == null ? null : s.profit + Number(i.profit);
    if (!s.lastSaleAt || i.order.dateCreated > s.lastSaleAt) s.lastSaleAt = i.order.dateCreated;
    sales.set(i.mlItemId, s);
  }
  const result = stockMoney(
    products.map((p) => ({
      mlItemId: p.mlItemId,
      title: p.title,
      status: p.status,
      price: p.currentPrice == null ? null : Number(p.currentPrice),
      stock: p.availableQuantity,
      netCost: p.supplierPrice == null ? null : Number(p.supplierPrice) * (1 - Number(p.discountPercent) / 100),
      listingCreatedAt: p.listingCreatedAt,
      permalink: p.permalink,
      thumbnail: p.thumbnail,
    })),
    [...sales.values()].filter((s) => products.some((p) => p.mlItemId === s.mlItemId)),
    new Date(),
    DAYS,
  );
  return result;
}
