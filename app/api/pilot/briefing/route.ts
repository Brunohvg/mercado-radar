import { NextResponse } from "next/server";
import { getMlSession, getUnansweredQuestions } from "@/lib/mercado-livre";
import { buildBriefing } from "@/lib/pilot/briefing";
import { loadPilotData, PILOT_DAYS } from "@/lib/pilot/load";
import { loadCatalogSignals, loadSalesDropSignals } from "@/lib/pilot/signals";

export const dynamic = "force-dynamic";

// Briefing do Piloto. Só leitura: nada aqui altera anúncios.
export async function GET() {
  let session;
  try {
    session = await getMlSession();
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Conecte o Mercado Livre em Integrações." },
      { status: 409 },
    );
  }
  const seller = session.account.mercadoLivreUserId;
  const workspaceId = session.account.workspaceId;
  const [data, questions, catalog, drops] = await Promise.all([
    loadPilotData({ workspaceId, sellerId: seller }),
    getUnansweredQuestions({ accessToken: session.accessToken, sellerId: seller, limit: 20 })
      .then((rows) => ({ rows, ok: true }))
      .catch(() => ({ rows: [], ok: false })),
    loadCatalogSignals({ accessToken: session.accessToken, sellerId: seller }).catch(() => ({
      catalog: [],
      notes: ["Não consegui ler o destaque do catálogo agora."],
    })),
    loadSalesDropSignals({ accessToken: session.accessToken, workspaceId, sellerId: seller }).catch(() => ({
      drops: [],
      notes: ["Não consegui avaliar quedas de vendas agora."],
    })),
  ]);
  const briefing = buildBriefing({
    ...data,
    questions: questions.rows,
    days: PILOT_DAYS,
    catalog: catalog.catalog,
    drops: drops.drops,
  });
  if (!questions.ok) briefing.assumptions.push("Não consegui ler as perguntas agora; elas ficam fora deste briefing.");
  briefing.assumptions.push(...catalog.notes, ...drops.notes);
  return NextResponse.json(
    { ...briefing, days: PILOT_DAYS, historyComplete: data.historyComplete, syncedAt: data.syncedAt },
    { headers: { "cache-control": "private, no-store" } },
  );
}
