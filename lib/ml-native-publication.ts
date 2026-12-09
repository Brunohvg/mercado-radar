import { effectiveMarketplaceFreight, marketplaceFreightPolicy } from "./ml-publication-shipping";

type ObjectRecord = Record<string, unknown>;
function record(value: unknown): ObjectRecord | null {
  return value && typeof value === "object" && !Array.isArray(value) ? value as ObjectRecord : null;
}

/**
 * ML's optional /items/validate can disagree with its shipping preview. Its own
 * ME1 guide calls 4053 a suggestion. Do not infer warning severity from that
 * guide, a substring, or a truncated list: the reply must explicitly say so.
 */
export function isOnlyDocumentedMe1Warning(status: number, payload: unknown) {
  const p = record(payload);
  if (status !== 400 || p?.error !== "validation_error" || (p.status != null && p.status !== 400) || !Array.isArray(p.cause) || p.cause.length !== 1) return false;
  const cause = record(p.cause[0]);
  return cause?.type === "warning" && cause.cause_id === 4053 &&
    typeof cause.message === "string" && /^user has not mode me1[.!]?$/i.test(cause.message.trim());
}

export function marketplaceMe2Matches(payload: unknown, type: string, payer: boolean) {
  const policy = marketplaceFreightPolicy(payload, type);
  if (policy === "unknown" || effectiveMarketplaceFreight(policy, payer) !== payer) return false;
  const channel = record(record(record(payload)?.channels)?.marketplace);
  if (!Array.isArray(channel?.available_modes)) return false;
  const me2 = channel.available_modes.map(record).find(m => m?.mode === "me2");
  if (!Array.isArray(me2?.logistic_types)) return false;
  const candidate = me2.logistic_types.map(record).find(m => m?.type === type);
  // /items assigns the logistic type according to the default; we do not send
  // an undocumented write field or allow a guess among several defaults.
  const defaults = me2.logistic_types.map(record).filter(m => m?.default === true);
  if (!candidate || defaults.length !== 1 || defaults[0]?.type !== type) return false;
  const attrs = { ...record(me2.shipping_attributes), ...record(candidate.attributes) };
  return attrs.local_pick_up === "optional" || attrs.local_pick_up === "not_allowed";
}

export function allowsCategoryLogistic(payload: unknown, categoryId: string, logisticType: string) {
  const p = record(payload);
  if (p?.category_id !== categoryId || p.restricted !== false || !Array.isArray(p.logistics) ||
      (p.me2_restrictions != null && (!Array.isArray(p.me2_restrictions) || p.me2_restrictions.length > 0))) return false;
  return p.logistics.some(raw => {
    const mode = record(raw);
    if (mode?.mode !== "me2") return false;
    const types = Array.isArray(mode.types) ? mode.types : mode.logistic_types;
    return Array.isArray(types) && types.some(type => type === logisticType || record(type)?.type === logisticType);
  });
}

export function parseRequiredAttributeRows(payload: unknown, key: "attributes" | "required_attributes"): Array<{ id: string; name: string }> | null {
  const rows = record(payload)?.[key];
  if (!Array.isArray(rows)) return null;
  const required: Array<{ id: string; name: string }> = [];
  for (const raw of rows) {
    const row = record(raw);
    if (typeof row?.id !== "string" || !/^[A-Z0-9_-]{1,100}$/.test(row.id)) return null;
    required.push({ id: row.id, name: typeof row.name === "string" && row.name.trim() ? row.name : row.id });
  }
  return required;
}

export function marketplaceAttributeValue(item: unknown, id: string): string | null {
  const attributes = record(item)?.attributes;
  if (!Array.isArray(attributes)) return null;
  const attr = attributes.map(record).find(a => a?.id === id);
  if (typeof attr?.value_name === "string") return attr.value_name;
  const first = Array.isArray(attr?.values) ? record(attr.values[0]) : null;
  return typeof first?.name === "string" ? first.name : null;
}

export function sameDescription(raw: unknown, expected: string) {
  const normalize = (value: string) => value.replace(/\r\n/g, "\n").split("\n").map(row => row.trimEnd()).join("\n").trim();
  const actual = record(raw)?.plain_text;
  return typeof actual === "string" && normalize(actual) === normalize(expected);
}

export const skuKey = (value: string) => value.trim().toUpperCase();

export type NativeListingExpectation = {
  itemId: string; sellerId: string; categoryId: string; title: string;
  model: "LEGACY" | "USER_PRODUCTS"; price: number; quantity: number;
  listingType: "CLASSIC" | "PREMIUM"; logisticType: string; freeShipping: boolean; sku?: string;
};
function normalizedNativeTitle(value: unknown) {
  // Mercado Livre applies capitalization (for example "12 mm" → "12 Mm").
  // Do not drop punctuation, accents, number tokens or words.
  return typeof value === "string"
    ? value.normalize("NFC").replace(/\s+/g, " ").trim().toLocaleLowerCase("pt-BR")
    : null;
}

function nativeSkuMatches(data: ObjectRecord | null, expected: string | undefined) {
  if (!expected) return true;
  const observed: unknown[] = [data?.seller_custom_field];
  if (Array.isArray(data?.attributes)) {
    for (const value of data.attributes) {
      const attr = record(value);
      if (attr?.id !== "SELLER_SKU") continue;
      observed.push(attr.value_name);
      if (Array.isArray(attr.values)) observed.push(...attr.values.map(v => record(v)?.name));
    }
  }
  // Require at least one confirmed value, and no conflicting value from
  // either representation. Null/blank means the API didn't supply a value.
  const present = observed.filter(v => v != null && (typeof v !== "string" || v.trim() !== ""));
  return present.length > 0 && present.every(v => typeof v === "string" && skuKey(v) === skuKey(expected));
}

export function checkNativeListing(item: unknown, expected: NativeListingExpectation) {
  const data = record(item);
  const shipping = record(data?.shipping);
  const expectedTitle = normalizedNativeTitle(expected.title);
  const marketplaceTitle = normalizedNativeTitle(data?.title);
  const familyTitle = normalizedNativeTitle(data?.family_name);
  const linkedNativeProduct = typeof data?.user_product_id === "string" && /^MLBU\d+$/.test(data.user_product_id);
  const titleMatches = expectedTitle !== null && expectedTitle !== "" && (expected.model === "USER_PRODUCTS"
    ? familyTitle === expectedTitle || (linkedNativeProduct && marketplaceTitle === expectedTitle)
    : marketplaceTitle === expectedTitle);
  const owned = data?.id === expected.itemId && String(data.seller_id ?? "") === expected.sellerId;
  const paused = owned && data.status === "paused";
  const active = owned && data.status === "active";
  const status = paused ? "paused" : active ? "active" : owned && typeof data.status === "string" && data.status.trim() ? "other" : "unknown";
  const shippingVerified = owned && shipping?.mode === "me2" &&
    shipping.logistic_type === expected.logisticType && shipping.free_shipping === expected.freeShipping;
  const conditions = {
    title: titleMatches,
    sku: nativeSkuMatches(data, expected.sku),
    category: data?.category_id === expected.categoryId,
    price: typeof data?.price === "number" && Math.round(data.price * 100) === Math.round(expected.price * 100),
    quantity: data?.available_quantity === expected.quantity,
    currency: data?.currency_id === "BRL",
    listingType: data?.listing_type_id === (expected.listingType === "CLASSIC" ? "gold_special" : "gold_pro"),
  };
  const differences = owned ? Object.entries(conditions).filter(([, matches]) => !matches).map(([field]) => field) : [];
  const detailsVerified = owned && differences.length === 0;
  return { owned, paused, active, status, shippingVerified, detailsVerified, differences };
}

export function trustedNativeListingPermalink(item: unknown): string | null {
  const raw = record(item)?.permalink;
  if (typeof raw !== "string") return null;
  try {
    const url = new URL(raw);
    return url.protocol === "https:" && !url.username && !url.password && !url.port &&
      ["produto.mercadolivre.com.br", "www.mercadolivre.com.br"].includes(url.hostname) ? url.href : null;
  } catch { return null; }
}

export async function readNativeListing(input: { accessToken: string; itemId: string; description?: boolean }, fetcher = fetch): Promise<unknown> {
  if (!/^MLB\d+$/.test(input.itemId)) return null;
  const suffix = input.description ? "/description" : "?include_internal_attributes=true";
  try {
    const response = await fetcher("https://api.mercadolibre.com/items/" + input.itemId + suffix, {
      headers: { Authorization: "Bearer " + input.accessToken },
      cache: "no-store", signal: AbortSignal.timeout(12000),
    });
    return response.ok ? await response.json() : null;
  } catch { return null; }
}
