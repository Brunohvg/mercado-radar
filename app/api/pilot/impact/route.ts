import { NextResponse } from "next/server";
import { pilotSession } from "@/lib/pilot/actions";
import { loadActionImpact } from "@/lib/pilot/impact";

export const dynamic = "force-dynamic";

/** Só leitura: vendas antes e depois de cada ação aplicada pelo Radar. */
export async function GET() {
  let s;
  try {
    s = await pilotSession();
  } catch {
    return NextResponse.json({ error: "Conecte o Mercado Livre para medir os resultados." }, { status: 409 });
  }
  try {
    return NextResponse.json({ actions: await loadActionImpact({ workspaceId: s.workspaceId, sellerId: s.sellerId }) });
  } catch {
    return NextResponse.json({ error: "Não consegui medir os resultados agora." }, { status: 503 });
  }
}
