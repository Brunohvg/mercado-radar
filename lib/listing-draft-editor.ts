/** A simple editor must never overwrite fields it cannot show. */
export function needsAdvancedListingEditor(value: unknown): boolean {
  if (typeof value !== "object" || value == null || Array.isArray(value)) return true;
  const d = value as Record<string, unknown>;
  const attrs = d.attributes != null && typeof d.attributes === "object" && !Array.isArray(d.attributes)
    ? (d.attributes as Record<string, unknown>) : {};
  const brandOnlyInAdvanced = typeof d.brand === "string" && Boolean(d.brand.trim()) &&
    d.brand.trim() !== (typeof attrs.BRAND === "string" ? attrs.BRAND.trim() : "");
  return brandOnlyInAdvanced || typeof d.categoryId !== "string" || !d.categoryId.trim() ||
    Boolean((d.publicationChannel && d.publicationChannel !== "TRADITIONAL") ||
      d.barcode || d.catalogProductId || d.discountPercent || d.operatingCost || d.confirmedFacts);
}
