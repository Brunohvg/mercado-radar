import { NextResponse } from "next/server";
import { getCategory, getMlSession, getTrends } from "@/lib/mercado-livre";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";

/**
 * Tendências gerais do Mercado Livre e, de forma proativa, as das categorias
 * em que o lojista já vende (as três com mais anúncios ativos).
 */
export async function GET() {
  try {
    const session = await getMlSession();
    const [trends, groups] = await Promise.all([
      getTrends({ accessToken: session.accessToken }).catch(() => []),
      prisma.mercadoLivreProduct
        .groupBy({
          by: ["categoryId"],
          where: { sellerUserId: session.account.mercadoLivreUserId, status: "active", categoryId: { not: null } },
          _count: { _all: true },
          orderBy: { _count: { categoryId: "desc" } },
          take: 3,
        })
        .catch(() => []),
    ]);
    const categoryTrends = (
      await Promise.all(
        groups.map(async (g) => {
          const categoryId = g.categoryId!;
          const [list, category] = await Promise.all([
            getTrends({ accessToken: session.accessToken, categoryId }).catch(() => []),
            getCategory({ accessToken: session.accessToken, categoryId }).catch(() => null),
          ]);
          return { categoryId, name: category?.name ?? null, keywords: list.slice(0, 6).map((t) => t.keyword) };
        }),
      )
    ).filter((c, i, all) => c.keywords.length && all.findIndex((o) => (o.name ?? o.categoryId) === (c.name ?? c.categoryId)) === i);

    return NextResponse.json({
      generatedAt: new Date().toISOString(),
      trends: trends.slice(0, 16).map((trend, index) => ({ keyword: trend.keyword, position: index + 1 })),
      categoryTrends,
    });
  } catch {
    return NextResponse.json({ generatedAt: new Date().toISOString(), trends: [], categoryTrends: [] });
  }
}
