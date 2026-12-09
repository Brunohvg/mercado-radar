/** A simple editor must never overwrite fields it cannot show. */
export function needsAdvancedListingEditor(value: unknown): boolean {
  if (typeof value !== "object" || value == null || Array.isArray(value)) return true;
  const d = value as Record<string, unknown>;
  return typeof d.categoryId !== "string" || !d.categoryId.trim() ||
    Boolean((d.publicationChannel && d.publicationChannel !== "TRADITIONAL") ||
      d.barcode || d.catalogProductId || d.discountPercent || d.operatingCost || d.confirmedFacts);
}
