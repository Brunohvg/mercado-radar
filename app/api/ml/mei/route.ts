import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getMlSession } from "@/lib/mercado-livre";
import { meiMeter, MEI_SOURCE, MEI_TOLERANCE } from "@/lib/mei";

export const dynamic = "force-dynamic";

const DAY = 86_400_000;

// Só leitura: vendas do ano a partir dos pedidos importados, comparadas com o teto do MEI.
export async function GET() {
  let session;
  try {
    session = await getMlSession();
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Conecte o Mercado Livre." }, { status: 401 });
  }
  const sellerUserId = session.account.mercadoLivreUserId;
  const now = new Date();
  const jan1 = new Date(now.getFullYear(), 0, 1);
  const month1 = new Date(now.getFullYear(), now.getMonth(), 1);
  const where = { sellerUserId, status: "paid", refundDetected: false };
  const [year, month, first, runs] = await Promise.all([
    prisma.mercadoLivreOrder.aggregate({ where: { ...where, dateCreated: { gte: jan1 } }, _sum: { totalAmount: true }, _count: true }),
    prisma.mercadoLivreOrder.aggregate({ where: { ...where, dateCreated: { gte: month1 } }, _sum: { totalAmount: true } }),
    prisma.mercadoLivreOrder.findFirst({ where: { sellerUserId }, orderBy: { dateCreated: "asc" }, select: { dateCreated: true } }),
    prisma.syncRun.findMany({
      where: { workspaceId: session.account.workspaceId, kind: "ML_ORDERS", status: "SUCCESS", metadata: { path: ["sellerUserId"], equals: sellerUserId } },
      orderBy: { finishedAt: "desc" },
      take: 50,
      select: { finishedAt: true, metadata: true },
    }),
  ]);
  // Desde quando o Radar buscou pedidos: a sincronização mais longa que terminou sem cortar.
  let coveredFrom = first?.dateCreated ?? now;
  for (const r of runs) {
    const meta = (r.metadata ?? {}) as { days?: number; truncated?: boolean };
    if (!r.finishedAt || meta.truncated === true || !meta.days) continue;
    const from = new Date(r.finishedAt.getTime() - Number(meta.days) * DAY);
    if (from < coveredFrom) coveredFrom = from;
  }
  const meter = meiMeter({ now, yearRevenue: Number(year._sum.totalAmount ?? 0), monthRevenue: Number(month._sum.totalAmount ?? 0), coveredFrom });
  return NextResponse.json({
    ...meter,
    orders: year._count,
    tolerancePercent: MEI_TOLERANCE * 100,
    source: MEI_SOURCE,
    daysSinceJan1: Math.ceil((now.getTime() - jan1.getTime()) / DAY) + 1,
  });
}
