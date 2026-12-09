import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getMlSession } from "@/lib/mercado-livre";
import { ordersHistoryCoverage } from "@/lib/order-sync-coverage";
import { ECONOMICS_VERSION } from "@/lib/sales-economics";
import { todayInBrazil } from "@/lib/digest-data";

export const dynamic = "force-dynamic";

const DAY = 86_400_000;

// Só leitura: ontem e o período escolhido comparado com o anterior, para o topo do Início.
export async function GET(request: Request) {
  const raw = Number(new URL(request.url).searchParams.get("days") ?? 30);
  const days = [7, 30, 90].includes(raw) ? raw : 30;
  let session;
  try {
    session = await getMlSession();
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Conecte o Mercado Livre." }, { status: 409 });
  }
  const seller = session.account.mercadoLivreUserId;
  const now = Date.now();
  const todayStart = new Date(`${todayInBrazil()}T00:00:00-03:00`);
  const paid = { sellerUserId: seller, status: "paid", refundDetected: false, currencyId: "BRL" };
  const sum = async (from: Date, to: Date) => {
    const [all, withProfit] = await Promise.all([
      prisma.mercadoLivreOrder.aggregate({ where: { ...paid, dateCreated: { gte: from, lt: to } }, _sum: { totalAmount: true }, _count: true }),
      prisma.mercadoLivreOrder.aggregate({ where: { ...paid, dateCreated: { gte: from, lt: to }, profit: { not: null }, economicsVersion: ECONOMICS_VERSION, profitabilityStatus: "REALIZED" }, _sum: { profit: true }, _count: true }),
    ]);
    return {
      revenue: Number(all._sum.totalAmount ?? 0),
      orders: all._count,
      profit: withProfit._count ? Number(withProfit._sum.profit ?? 0) : null,
      profitOrders: withProfit._count,
    };
  };
  const end = new Date(now + 60_000);
  const coverage = (days: number) => ordersHistoryCoverage({
    workspaceId: session.account.workspaceId, sellerUserId: seller, days, maxAgeMs: 36 * 3_600_000,
  }).then((c) => c.complete).catch(() => false);
  const [current, previous, yesterday, today, dailyCovered, comparisonCovered] = await Promise.all([
    sum(new Date(now - days * DAY), end),
    sum(new Date(now - 2 * days * DAY), new Date(now - days * DAY)),
    sum(new Date(todayStart.getTime() - DAY), todayStart),
    sum(todayStart, end),
    coverage(2),
    coverage(days * 2),
  ]);
  return NextResponse.json({ days, current, previous, yesterday, today, dailyCovered, comparisonCovered }, { headers: { "cache-control": "private, no-store" } });
}
