// Junta os números do resumo diário de uma conta. Só leitura.

import { prisma } from "@/lib/prisma";
import { getUnansweredQuestions } from "@/lib/mercado-livre";
import { buildBriefing } from "@/lib/pilot/briefing";
import { loadPilotData, PILOT_DAYS } from "@/lib/pilot/load";
import { loadStockMoney } from "@/lib/stock-money-load";
import { loadMei } from "@/lib/mei-load";
import type { DigestData } from "@/lib/daily-digest";

const DAY = 86_400_000;
const BR_OFFSET = "-03:00"; // Brasília, sem horário de verão desde 2019.

/** Dia de hoje (AAAA-MM-DD) no horário de Brasília. */
export function todayInBrazil(now = new Date()) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

export async function loadDigestData(input: {
  accessToken: string;
  sellerUserId: string;
  workspaceId: string;
  storeName: string;
  appUrl: string;
  now?: Date;
}): Promise<DigestData> {
  const now = input.now ?? new Date();
  const today = todayInBrazil(now);
  const todayStart = new Date(`${today}T00:00:00${BR_OFFSET}`);
  const yStart = new Date(todayStart.getTime() - DAY);
  const weekStart = new Date(yStart.getTime() - 7 * DAY);
  const seller = input.sellerUserId;
  const paid = { sellerUserId: seller, status: "paid", refundDetected: false };

  const [yOrders, week, products, sold30, questions, pilot, stock, mei] = await Promise.all([
    prisma.mercadoLivreOrder.findMany({ where: { ...paid, dateCreated: { gte: yStart, lt: todayStart } }, select: { totalAmount: true, profit: true } }),
    prisma.mercadoLivreOrder.aggregate({ where: { ...paid, dateCreated: { gte: weekStart, lt: yStart } }, _sum: { totalAmount: true } }),
    prisma.mercadoLivreProduct.findMany({ where: { sellerUserId: seller, status: "active", availableQuantity: { gt: 0 } }, select: { mlItemId: true, title: true, availableQuantity: true } }),
    prisma.mercadoLivreOrderItem.groupBy({
      by: ["mlItemId"],
      where: { order: { ...paid, dateCreated: { gte: new Date(now.getTime() - 30 * DAY) } } },
      _sum: { quantity: true },
    }),
    getUnansweredQuestions({ accessToken: input.accessToken, sellerId: seller, limit: 50 }).catch(() => null),
    loadPilotData({ workspaceId: input.workspaceId, sellerId: seller }).catch(() => null),
    loadStockMoney(seller).catch(() => null),
    loadMei({ sellerUserId: seller, workspaceId: input.workspaceId }).catch(() => null),
  ]);

  const titleOf = new Map(products.map((p) => [p.mlItemId, p.title]));
  const missingTitles = (questions ?? []).slice(0, 3).map((q) => q.itemId).filter((id) => !titleOf.has(id));
  if (missingTitles.length)
    for (const p of await prisma.mercadoLivreProduct.findMany({ where: { mlItemId: { in: missingTitles } }, select: { mlItemId: true, title: true } })) titleOf.set(p.mlItemId, p.title);

  const unitsOf = new Map(sold30.map((s) => [s.mlItemId, s._sum.quantity ?? 0]));
  const lowStock = products
    .map((p) => {
      const daily = (unitsOf.get(p.mlItemId) ?? 0) / 30;
      return { title: p.title, stock: p.availableQuantity, days: daily > 0 ? Math.floor(p.availableQuantity / daily) : Infinity };
    })
    .filter((p) => p.days < 7)
    .sort((a, b) => a.days - b.days)
    .slice(0, 5);

  const actions = pilot
    ? buildBriefing({ ...pilot, questions: questions ?? [], days: PILOT_DAYS })
        .actions.filter((a) => a.kind !== "QUESTION")
        .slice(0, 3)
        .map((a) => ({ headline: a.headline, title: a.title, stakeLabel: a.stakeLabel }))
    : [];

  const revenue = yOrders.reduce((s, o) => s + Number(o.totalAmount), 0);
  const profitKnown = yOrders.length > 0 && yOrders.every((o) => o.profit != null);
  return {
    storeName: input.storeName,
    day: todayInBrazil(yStart),
    yesterday: { orders: yOrders.length, revenue: Math.round(revenue * 100) / 100, profit: profitKnown ? Math.round(yOrders.reduce((s, o) => s + Number(o.profit), 0) * 100) / 100 : null },
    weekAvgRevenue: Number(week._sum.totalAmount ?? 0) / 7,
    questions: {
      total: questions?.length ?? 0,
      oldest: (questions ?? []).slice(0, 3).map((q) => ({
        text: q.text.length > 140 ? q.text.slice(0, 137) + "…" : q.text,
        title: titleOf.get(q.itemId) ?? q.itemId,
        hours: Math.max(0, Math.round((now.getTime() - new Date(q.dateCreated).getTime()) / 3_600_000)),
      })),
    },
    lowStock,
    actions,
    stuckCapital: stock?.capital.stuck ?? 0,
    // Só com o ano todo importado: estimativa não vai para o e-mail.
    mei: mei?.fullYear ? { usedPercent: mei.usedPercent, remaining: mei.remaining } : null,
    appUrl: input.appUrl,
  };
}
