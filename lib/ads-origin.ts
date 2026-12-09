export type AdsOriginBreakdown = { withoutAds: number | null; direct: number | null; indirect: number | null };

/** Mercado Ads counts products sold, not order IDs. Never infer missing counts from other metrics. */
export function readAdsOrigin(source: unknown): AdsOriginBreakdown {
  const row = source != null && typeof source === "object" ? source as Record<string, unknown> : {};
  const nested = row.metrics != null && typeof row.metrics === "object" ? row.metrics as Record<string, unknown> : {};
  const read = (key: string) => {
    const value = Object.hasOwn(row, key) ? row[key] : nested[key];
    return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : null;
  };
  return { withoutAds: read("organic_items_quantity"), direct: read("direct_items_quantity"), indirect: read("indirect_items_quantity") };
}

export function adsOriginTotal(origins: AdsOriginBreakdown): number | null {
  const { withoutAds, direct, indirect } = origins;
  if (withoutAds == null || direct == null || indirect == null) return null;
  const total = withoutAds + direct + indirect;
  return Number.isSafeInteger(total) ? total : null;
}
