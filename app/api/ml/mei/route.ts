import { NextResponse } from "next/server";
import { getMlSession } from "@/lib/mercado-livre";
import { loadMei } from "@/lib/mei-load";

export const dynamic = "force-dynamic";

// Só leitura: vendas do ano a partir dos pedidos importados, comparadas com o teto do MEI.
export async function GET() {
  let session;
  try {
    session = await getMlSession();
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Conecte o Mercado Livre." }, { status: 401 });
  }
  return NextResponse.json(await loadMei({ sellerUserId: session.account.mercadoLivreUserId, workspaceId: session.account.workspaceId }));
}
