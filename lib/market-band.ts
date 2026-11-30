export type BestSeller = {
  position: number;
  id: string;
  kind: "ITEM" | "PRODUCT";
  title: string;
  price: number | null;
  thumbnail: string | null;
  permalink: string | null;
  soldQuantity: number | null;
  /** Anúncio do próprio lojista. */
  own?: boolean;
};

/** Percentil linear de uma lista já ordenada. */
export function percentile(sorted: number[], p: number) {
  if (!sorted.length) return null;
  const index = (sorted.length - 1) * p;
  const lo = Math.floor(index);
  const hi = Math.ceil(index);
  return Math.round((sorted[lo] * (1 - (index - lo)) + sorted[hi] * (index - lo)) * 100) / 100;
}

/** Faixa de preço dos mais vendidos: o que o comprador já paga na categoria. */
export function bestSellerPriceBand(rows: BestSeller[]) {
  const prices = rows.map((r) => r.price).filter((p): p is number => p != null && p > 0).sort((a, b) => a - b);
  if (prices.length < 3) return null;
  return { count: prices.length, p25: percentile(prices, 0.25)!, median: percentile(prices, 0.5)!, p75: percentile(prices, 0.75)! };
}

