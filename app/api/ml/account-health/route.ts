import { NextResponse } from "next/server";
import { listingsAtRisk, parseListingExperience } from "@/lib/account-health";
import { getConnectedSellerReputation } from "@/lib/ml-account-reputation";
import { getItemPurchaseExperience, getMlSession } from "@/lib/mercado-livre";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";

const LISTINGS_CHECKED = 15;
const PRIVATE = { "cache-control": "private, no-store" };

// Fonte da loja e experiência por produto são consultas independentes.
export async function GET(request: Request) {
  let session;
  try {
    session = await getMlSession();
  } catch {
    return NextResponse.json({ error: "Não consegui usar a conta do Mercado Livre. Confira a conexão em Integrações." }, { status: 409, headers: PRIVATE });
  }
  const sellerId = session.account.mercadoLivreUserId;
  const view = new URL(request.url).searchParams.get("view");
  if (view !== "listings") {
    try {
      const health = await getConnectedSellerReputation({ accessToken: session.accessToken, sellerId });
      return NextResponse.json({ health, checkedAt: new Date().toISOString() }, { headers: PRIVATE });
    } catch {
      return NextResponse.json({ error: "Não consegui ler sua reputação no Mercado Livre agora." }, { status: 503, headers: PRIVATE });
    }
  }

  try {
    const products = await prisma.mercadoLivreProduct.findMany({
      where: { sellerUserId: sellerId, status: { in: ["active", "paused"] } },
      orderBy: { soldQuantity: "desc" },
      take: LISTINGS_CHECKED,
      select: { mlItemId: true, title: true, permalink: true },
    });
    const rows = await Promise.all(products.map((p) =>
      getItemPurchaseExperience({ accessToken: session.accessToken, itemId: p.mlItemId })
        .then((raw) => parseListingExperience(p.mlItemId, raw))
        .catch(() => null),
    ));
    const byId = new Map(products.map((p) => [p.mlItemId, p]));
    const atRisk = listingsAtRisk(rows).map((r) => ({ ...r, ...byId.get(r.mlItemId)! }));
    return NextResponse.json({
      listings: { checked: rows.filter(Boolean).length, of: products.length, atRisk },
    }, { headers: PRIVATE });
  } catch {
    return NextResponse.json({ error: "O Mercado Livre não devolveu a experiência dos anúncios agora." }, { status: 503, headers: PRIVATE });
  }
}
