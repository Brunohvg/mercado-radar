import { NextResponse } from "next/server";
import { z } from "zod";
import { getMlSession } from "@/lib/mercado-livre";
import { answerQuestion } from "@/lib/assistant/answer";
import { loadStoreFacts } from "@/lib/assistant/facts";
import { phraseAnswer } from "@/lib/ai/assistant";

export const dynamic = "force-dynamic";

const schema = z.object({ question: z.string().trim().min(2).max(500) });

export async function POST(request: Request) {
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success)
    return NextResponse.json({ error: "Escreva a sua pergunta." }, { status: 400 });
  let session;
  try {
    session = await getMlSession();
  } catch {
    return NextResponse.json(
      { error: "Conecte o Mercado Livre para o Radar responder com os seus números." },
      { status: 409 },
    );
  }
  try {
    const facts = await loadStoreFacts(session);
    const answer = answerQuestion(parsed.data.question, facts);
    const text = await phraseAnswer(parsed.data.question, answer, facts);
    return NextResponse.json({ answer, text, ai: text != null });
  } catch {
    return NextResponse.json(
      { error: "Não consegui ler os dados da loja agora. Tente de novo em instantes." },
      { status: 503 },
    );
  }
}
