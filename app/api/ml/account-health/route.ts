import { NextResponse } from "next/server";
import { evaluateAccountHealth, listingsAtRisk, parseListingExperience } from "@/lib/account-health";
import { getItemPurchaseExperience, getMlSession, getPublicUser } from "@/lib/mercado-livre";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";

/** Quantos anúncios (os que mais vendem) têm a experiência de compra conferida. */
const LISTINGS_CHECKED = 15;

// Só leitura: reputação da própria conta e anúncios com experiência de compra ruim.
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
  const sellerId = session.account.mercadoLivreUserId;
  let user;
  try {
    user = await getPublicUser({ accessToken: session.accessToken, userId: sellerId });
  } catch {
    return NextResponse.json({ error: "Não consegui ler sua reputação no Mercado Livre agora." }, { status: 503 });
  }
  const health = evaluateAccountHealth(user.seller_reputation as never);
  const products = await prisma.mercadoLivreProduct.findMany({
    where: { sellerUserId: sellerId, status: { in: ["active", "paused"] } },
    orderBy: { soldQuantity: "desc" },
    take: LISTINGS_CHECKED,
    select: { mlItemId: true, title: true, thumbnail: true, permalink: true },
  });
  let checked = 0;
  const rows = await Promise.all(
    products.map((p) =>
      getItemPurchaseExperience({ accessToken: session.accessToken, itemId: p.mlItemId })
        .then((raw) => {
          checked += 1;
          return parseListingExperience(p.mlItemId, raw);
        })
        .catch(() => null),
    ),
  );
  const byId = new Map(products.map((p) => [p.mlItemId, p]));
  const atRisk = listingsAtRisk(rows).map((r) => ({ ...r, ...byId.get(r.mlItemId)! }));
  return NextResponse.json(
    { health, listings: { checked, of: products.length, atRisk }, checkedAt: new Date().toISOString() },
    { headers: { "cache-control": "private, no-store" } },
  );
}
