import { NextResponse } from "next/server";
import { getItemQuestions, getItemReviews, getItemsBulk } from "@/lib/mercado-livre";
import { pilotSession } from "@/lib/pilot/actions";
import { buyerVoice } from "@/lib/buyer-voice";

export const dynamic = "force-dynamic";

// Só leitura: perguntas e opiniões do anúncio do vendedor, agrupadas por tema.
export async function GET(request: Request) {
  const id = new URL(request.url).searchParams.get("id")?.trim().toUpperCase() ?? "";
  if (!/^MLB\d{5,}$/.test(id)) return NextResponse.json({ error: "Anúncio inválido." }, { status: 400 });
  let s;
  try {
    s = await pilotSession();
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Sessão inválida." }, { status: 401 });
  }
  const [item] = await getItemsBulk({ accessToken: s.ml.accessToken, itemIds: [id] }).catch(() => []);
  if (!item || item.sellerId !== s.sellerId) return NextResponse.json({ error: "Anúncio não encontrado nesta conta." }, { status: 404 });
  const [questions, reviews] = await Promise.all([
    getItemQuestions({ accessToken: s.ml.accessToken, itemId: id, limit: 50 }).catch(() => null),
    getItemReviews({ accessToken: s.ml.accessToken, itemId: id, limit: 50 }).catch(() => null),
  ]);
  if (!questions && !reviews) return NextResponse.json({ error: "Não consegui ler perguntas e opiniões agora." }, { status: 502 });
  const voice = buyerVoice({
    questions: (questions?.questions ?? []).filter((q) => typeof q.text === "string").map((q) => ({ text: q.text!, answered: Boolean(q.answer?.text), date: q.date_created ?? null })),
    reviews: (reviews?.reviews ?? []).map((r) => ({ text: [r.title, r.content].filter(Boolean).join(". "), rate: typeof r.rate === "number" ? r.rate : null, date: r.date_created ?? null })),
  });
  return NextResponse.json(
    { ...voice, ratingAverage: reviews?.rating_average ?? null, partial: !questions || !reviews },
    { headers: { "cache-control": "private, max-age=300" } },
  );
}
