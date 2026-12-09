import { getMlSessionForAccount } from "@/lib/mercado-livre";
import { reviewAdsPortfolio } from "@/lib/ads-portfolio-review";
import { prisma } from "@/lib/prisma";
import { NextResponse } from "next/server";
import { refreshRadarWatchlist } from "@/lib/radar-monitoring";
import { syncMercadoLivreProducts, syncMercadoLivreOrders } from "@/lib/ml-sync";
import { pruneMarketSnapshots } from "@/lib/market-intel";

export const dynamic = "force-dynamic";

function authorized(request: Request) {
  const configured = process.env.RADAR_CRON_SECRET?.trim();

  if (!configured) {
    return process.env.NODE_ENV !== "production";
  }

  const authorization = request.headers.get("authorization") ?? "";
  const headerSecret = request.headers.get("x-radar-cron-secret") ?? "";

  if (authorization.startsWith("Bearer ")) {
    return authorization.slice(7).trim() === configured;
  }

  return headerSecret === configured;
}

async function runStage<T>(task: () => Promise<T>, incomplete: (value: T) => boolean = () => false) {
  try {
    const value = await task();
    return { status: incomplete(value) ? "PARTIAL" as const : "SUCCESS" as const, value };
  } catch {
    return { status: "FAILED" as const, value: null };
  }
}

async function run(request: Request) {
  if (!authorized(request)) {
    return NextResponse.json({ error: "Não autorizado." }, { status: 401 });
  }

  try {
    const after = new URL(request.url).searchParams.get("after");
    const accounts = await prisma.mercadoLivreAccount.findMany({ where: { workspace: { active: true }, ...(after ? { id: { gt: after } } : {}) }, orderBy: { id: "asc" }, take: 10 });
    const results = [];
    for (const account of accounts) {
      const products = await runStage(() => syncMercadoLivreProducts(account.id), r => r.partial || r.truncated);
      const orders = await runStage(() => syncMercadoLivreOrders(30, account.id), r => r.truncated || r.coveredDays < 30);
      const watchlist = await runStage(() => refreshRadarWatchlist({ limit: 200, accountId: account.id }), r => (r.unavailable ?? 0) > 0);
      // The Ads review consumes listing stock and order history, not watchlist data.
      const ads = products.status === "SUCCESS" && orders.status === "SUCCESS"
        ? await runStage(async () => (await reviewAdsPortfolio(await getMlSessionForAccount(account.id), 5 * 60000)).items.length)
        : { status: "SKIPPED" as const, value: null };
      const stages = { watchlist: watchlist.status, products: products.status, orders: orders.status, ads: ads.status };
      const ok = Object.values(stages).every(status => status === "SUCCESS");
      results.push({
        accountId: account.id, ok, stages, watchlist: watchlist.value,
        products: products.value, orders: orders.value, adsReviewed: ads.value,
        ...(ads.status === "SKIPPED" && { adsSkipReason: "IMPORTACAO_INCOMPLETA" }),
        ...(!ok && { error: "Uma ou mais etapas não concluíram. Consulte o estado de cada recurso." }),
      });
    }
    const snapshots = await runStage(() => pruneMarketSnapshots());
    const sessions = await runStage(() => prisma.radarUserSession.deleteMany({ where: { expiresAt: { lt: new Date() } } }));
    return NextResponse.json({
      ok: results.every(r => r.ok) && snapshots.status === "SUCCESS" && sessions.status === "SUCCESS",
      results, nextAfter: accounts.length === 10 ? accounts.at(-1)!.id : null,
      maintenance: { snapshots: snapshots.status, sessions: sessions.status },
      prunedSnapshots: snapshots.value, executedAt: new Date().toISOString(),
    });

  } catch (error) {
    const message =
      error instanceof Error
        ? error.message
        : "Falha no monitoramento automático.";

    return NextResponse.json({ error: message }, { status: 502 });
  }
}

export async function GET(request: Request) {
  return run(request);
}

export async function POST(request: Request) {
  return run(request);
}
