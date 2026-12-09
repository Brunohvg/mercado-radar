/** Parses the wizard's pt-BR fields without turning a pasted 34.90 into 3490. */
export function parseListingNumber(value: string): number {
  const text = value.trim();
  if (/^\d+(?:[.,]\d{1,2})?$/.test(text)) return Number(text.replace(",", "."));
  if (/^\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?$/.test(text)) {
    return Number(text.replace(/\./g, "").replace(",", "."));
  }
  return NaN;
}
