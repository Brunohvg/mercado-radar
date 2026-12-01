import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getItemDescription, getItemsBulk } from "@/lib/mercado-livre";
import { pilotSession } from "@/lib/pilot/actions";
import { baseFromItem } from "@/lib/listing-base";

export const dynamic = "force-dynamic";

// Só leitura: usa um anúncio do próprio vendedor como ponto de partida de um anúncio novo
// (categoria, ficha técnica, fotos, medidas, descrição e custo cadastrado no Radar).
export async function GET(request: Request) {
  const id = new URL(request.url).searchParams.get("id")?.trim().toUpperCase() ?? "";
  if (!/^MLB\d{5,}$/.test(id)) return NextResponse.json({ error: "Anúncio inválido." }, { status: 400 });
  let s;
  try {
    s = await pilotSession();
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Sessão inválida." }, { status: 401 });
  }
  try {
    const [item] = await getItemsBulk({ accessToken: s.ml.accessToken, itemIds: [id] });
    if (!item || item.sellerId !== s.sellerId) return NextResponse.json({ error: "Anúncio não encontrado nesta conta." }, { status: 404 });
    const [description, local, category] = await Promise.all([
      getItemDescription({ accessToken: s.ml.accessToken, itemId: id }).catch(() => null),
      prisma.mercadoLivreProduct.findFirst({
        where: { mlItemId: id, sellerUserId: s.sellerId },
        select: { supplierPrice: true, discountPercent: true, supplier: true },
      }),
      item.categoryId
        ? fetch(`https://api.mercadolibre.com/categories/${item.categoryId}`, { cache: "no-store", signal: AbortSignal.timeout(8000) })
            .then((r) => (r.ok ? (r.json() as Promise<{ name?: string; path_from_root?: Array<{ name?: string }> }>) : null))
            .catch(() => null)
        : null,
    ]);
    const path = (category?.path_from_root ?? []).map((c) => c.name).filter(Boolean);
    return NextResponse.json(
      {
        base: { ...baseFromItem({
          item,
          description: description?.plain_text ?? description?.text ?? "",
          cost: local?.supplierPrice == null ? null : Number(local.supplierPrice),
          discountPercent: local ? Number(local.discountPercent) : 0,
        }), categoryName: path.length ? path.slice(-2).join(" › ") : category?.name ?? null },
      },
      { headers: { "cache-control": "no-store" } },
    );
  } catch {
    return NextResponse.json({ error: "Não consegui ler esse anúncio no Mercado Livre agora." }, { status: 502 });
  }
}
