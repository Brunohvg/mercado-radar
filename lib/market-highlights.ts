import {
  getCatalogProductDetails,
  getCategoryHighlights,
  getItemsBulk,
} from "@/lib/mercado-livre";
import type { BestSeller } from "@/lib/market-band";
export { bestSellerPriceBand } from "@/lib/market-band";
export type { BestSeller };


/**
 * Mais vendidos de uma categoria (GET /highlights/MLB/category/{id}).
 * Funciona mesmo quando a busca aberta do Mercado Livre recusa o aplicativo,
 * então serve de referência real de mercado quando não há comparável exato.
 */
export async function categoryBestSellers(input: { accessToken: string; categoryId: string; limit?: number; sellerId?: string }): Promise<BestSeller[]> {
  const limit = input.limit ?? 12;
  const highlights = await getCategoryHighlights(input).catch(() => null);
  const top = (highlights?.content ?? [])
    .filter((entry) => entry.type === "ITEM" || entry.type === "PRODUCT")
    .sort((a, b) => a.position - b.position)
    .slice(0, limit);
  if (!top.length) return [];

  const itemIds = top.filter((e) => e.type === "ITEM").map((e) => e.id);
  const items = new Map(
    (await getItemsBulk({ accessToken: input.accessToken, itemIds }).catch(() => [])).map((item) => [item.id, item]),
  );
  const products = new Map(
    await Promise.all(
      top
        .filter((e) => e.type === "PRODUCT")
        .map(async (e) => [e.id, await getCatalogProductDetails({ accessToken: input.accessToken, productId: e.id }).catch(() => null)] as const),
    ),
  );

  return top
    .map((entry): BestSeller | null => {
      if (entry.type === "ITEM") {
        const item = items.get(entry.id);
        if (!item) return null;
        return {
          position: entry.position,
          id: entry.id,
          kind: "ITEM",
          title: item.title,
          price: item.currentPrice > 0 ? item.currentPrice : null,
          thumbnail: item.thumbnail,
          permalink: item.permalink,
          soldQuantity: item.soldQuantity || null,
          own: input.sellerId != null && item.sellerId === input.sellerId,
        };
      }
      const product = products.get(entry.id);
      if (!product?.name) return null;
      const price = Number(product.buy_box_winner?.price);
      return {
        position: entry.position,
        id: entry.id,
        kind: "PRODUCT",
        title: product.name,
        price: Number.isFinite(price) && price > 0 ? price : null,
        thumbnail: product.pictures?.[0]?.url ?? null,
        permalink: product.permalink ?? null,
        soldQuantity: product.sold_quantity ?? null,
        own: input.sellerId != null && String(product.buy_box_winner?.seller_id ?? "") === input.sellerId,
      };
    })
    .filter((row): row is BestSeller => row != null);
}
