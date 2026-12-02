// Monta o ponto de partida de um anúncio novo a partir de um anúncio do próprio vendedor.
// Puro: recebe o item já lido do Mercado Livre e devolve só o que pode ser reaproveitado.
// Código de barras e SKU são de cada anúncio e nunca são copiados.

import type { SellerItemDetail } from "@/lib/mercado-livre";

const NOT_COPIED = new Set(["GTIN", "EAN", "UPC", "SELLER_SKU", "MPN"]);

export type ListingBase = {
  sourceId: string;
  sourceTitle: string;
  title: string;
  categoryId: string | null;
  categoryName: string | null;
  listingType: "CLASSIC" | "PREMIUM";
  logisticType: string | null;
  freeShipping: boolean;
  package: { weightGrams: number; heightCm: number; widthCm: number; lengthCm: number } | null;
  pictures: string[];
  attributes: Record<string, string>;
  description: string;
  cost: number | null;
  discountPercent: number;
  price: number | null;
};

type RawBody = {
  pictures?: Array<{ secure_url?: string; url?: string }>;
  attributes?: Array<{ id?: string; value_name?: string | null }>;
};

export function baseFromItem(input: {
  item: Pick<SellerItemDetail, "id" | "title" | "categoryId" | "listingTypeId" | "logisticType" | "freeShipping" | "shippingPackage" | "currentPrice" | "raw">;
  description: string;
  cost: number | null;
  discountPercent: number;
}): ListingBase {
  const body = ((input.item.raw as { body?: RawBody } | null)?.body ?? {}) as RawBody;
  const pictures = (body.pictures ?? [])
    .map((p) => (p.secure_url || p.url || "").replace(/^http:\/\//i, "https://"))
    .filter((u) => u.startsWith("https://"))
    .slice(0, 12);
  const attributes: Record<string, string> = {};
  for (const a of body.attributes ?? []) {
    const value = a.value_name?.trim();
    if (a.id && value && !NOT_COPIED.has(a.id)) attributes[a.id] = value.slice(0, 255);
  }
  return {
    sourceId: input.item.id,
    sourceTitle: input.item.title,
    title: input.item.title.slice(0, 120),
    categoryId: input.item.categoryId,
    categoryName: null,
    listingType: input.item.listingTypeId === "gold_pro" ? "PREMIUM" : "CLASSIC",
    logisticType: input.item.logisticType,
    freeShipping: input.item.freeShipping,
    package: input.item.shippingPackage,
    pictures,
    attributes,
    description: input.description.trim().slice(0, 7500),
    cost: input.cost != null && input.cost > 0 ? input.cost : null,
    discountPercent: input.discountPercent,
    price: input.item.currentPrice > 0 ? input.item.currentPrice : null,
  };
}
