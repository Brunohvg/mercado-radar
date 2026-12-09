import { getListingPriceQuote, getShippingQuote } from "@/lib/mercado-livre";

type ShippingInput = Parameters<typeof getShippingQuote>[0];
type PriceInput = Parameters<typeof getListingPriceQuote>[0];

export async function quoteMarketplaceListing(
  input: ShippingInput & { categoryId: string },
  readers: {
    readShipping: typeof getShippingQuote;
    readFee: typeof getListingPriceQuote;
  } = { readShipping: getShippingQuote, readFee: getListingPriceQuote },
) {
  // Use ML's billable weight, not the raw weight the seller entered or a local volumetric formula.
  const shipping = await readers.readShipping(input);
  const billable = shipping.raw?.coverage?.all_country?.billable_weight;
  const weight = typeof billable === "number" || (typeof billable === "string" && billable.trim()) ? Number(billable) : NaN;
  const feeInput: PriceInput = {
    accessToken: input.accessToken,
    categoryId: input.categoryId,
    listingType: input.listingType,
    logisticType: input.logisticType,
    shippingMode: input.shippingMode,
    price: input.price,
    ...(Number.isFinite(weight) && weight >= 1 ? { billableWeightGrams: weight } : {}),
  };
  const fee = await readers.readFee(feeInput);
  return { fee, shipping, quotedAt: new Date().toISOString() };
}
