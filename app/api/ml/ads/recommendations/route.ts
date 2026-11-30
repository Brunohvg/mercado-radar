import { NextResponse } from "next/server";
import { getMlSession } from "@/lib/mercado-livre";
import { reviewAdsPortfolio } from "@/lib/ads-portfolio-review";

export const dynamic = "force-dynamic";
async function read(ttl: number) {
  try {
    return NextResponse.json(
      await reviewAdsPortfolio(await getMlSession(), ttl),
    );
  } catch {
    return NextResponse.json(
      {
        error:
          "Não foi possível analisar a carteira. Confira a conexão e a sincronização da conta.",
      },
      { status: 503 },
    );
  }
}

export function GET() {
  return read(6 * 3600000);
}
export function POST() {
  return read(60000);
}
