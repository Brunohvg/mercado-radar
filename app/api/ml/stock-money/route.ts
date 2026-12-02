import { NextResponse } from "next/server";
import { getMlSession } from "@/lib/mercado-livre";
import { loadStockMoney } from "@/lib/stock-money-load";

export const dynamic = "force-dynamic";

// Só leitura: curva ABC dos últimos 90 dias e dinheiro parado em estoque.
export async function GET() {
  let session;
  try {
    session = await getMlSession();
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Conecte o Mercado Livre." }, { status: 401 });
  }
  const result = await loadStockMoney(session.account.mercadoLivreUserId);
  return NextResponse.json(result, { headers: { "cache-control": "private, max-age=300" } });
}
