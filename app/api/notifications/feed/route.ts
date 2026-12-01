import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getUnansweredQuestions } from "@/lib/mercado-livre";
import { pilotSession } from "@/lib/pilot/actions";
import { buildFeed } from "@/lib/notification-feed";
import { getPublicOrigin } from "@/lib/public-url";

export const dynamic = "force-dynamic";

// Só leitura: o que o Mercado Livre avisou nas últimas 48 horas (via webhook), em frases simples.
export async function GET(request: Request) {
  let s;
  try {
    s = await pilotSession();
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Sessão inválida." }, { status: 401 });
  }
  const since = new Date(Date.now() - 48 * 60 * 60 * 1000);
  const [rows, ever, unanswered] = await Promise.all([
    prisma.mercadoLivreNotification.findMany({
      where: { userId: s.sellerId, createdAt: { gte: since } },
      orderBy: { createdAt: "desc" },
      take: 300,
      select: { topic: true, resource: true, createdAt: true },
    }),
    prisma.mercadoLivreNotification.findFirst({ where: { userId: s.sellerId }, select: { createdAt: true }, orderBy: { createdAt: "desc" } }),
    getUnansweredQuestions({ accessToken: s.ml.accessToken, sellerId: s.sellerId, limit: 50 }).catch(() => null),
  ]);
  const questionText = new Map((unanswered ?? []).map((q) => [q.id, q.text]));
  const feed = buildFeed(rows).map((e) => ({
    ...e,
    detail: e.kind === "question" && e.ref ? questionText.get(e.ref) ?? null : null,
    pending: e.kind === "question" && e.ref ? questionText.has(e.ref) : null,
  }));
  return NextResponse.json(
    {
      receiving: Boolean(ever),
      lastAt: ever?.createdAt ?? null,
      unansweredQuestions: unanswered?.length ?? null,
      callbackUrl: new URL("/api/webhooks/mercadolivre", getPublicOrigin(request)).toString(),
      feed,
    },
    { headers: { "cache-control": "no-store" } },
  );
}
