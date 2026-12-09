export type PublicationShippingVariant = "explicit_me2" | "verified_default";

type ShippingMode = { mode?: unknown; logistic_types?: unknown; shipping_attributes?: unknown };
type Logistics = { type?: unknown; default?: unknown; attributes?: unknown };
type Attributes = { free_shipping?: unknown; local_pick_up?: unknown };
export type ShippingCause = { code: string; message: string; type?: "error" | "warning"; causeId?: number };

export function isMe1Conflict(cause: ShippingCause) {
  return /\buser has not mode me1\b/i.test(cause.message);
}

export function marketplaceFreightPolicy(payload: unknown, logisticType: string) {
  const raw = (payload as { channels?: { marketplace?: { available_modes?: unknown } } } | null)
    ?.channels?.marketplace?.available_modes;
  if (!Array.isArray(raw)) return "unknown";
  const modes = (raw as ShippingMode[]).filter(m => m?.mode === "me2");
  if (modes.length !== 1) return "unknown";
  const mode = modes[0];
  const matching = (Array.isArray(mode.logistic_types) ? mode.logistic_types as Logistics[] : [])
    .filter(t => t?.type === logisticType);
  if (matching.length !== 1) return "unknown";
  const attrs = { ...mode.shipping_attributes as Attributes, ...matching[0].attributes as Attributes };
  const policy = attrs.free_shipping;
  return policy === "mandatory" || policy === "optional" || policy === "not_allowed" ? policy : "unknown";
}

export function effectiveMarketplaceFreight(policy: ReturnType<typeof marketplaceFreightPolicy>, requested: boolean) {
  return policy === "mandatory" ? true : policy === "not_allowed" ? false : requested;
}

/** Only let the marketplace choose its default when the listing simulation
 * explicitly confirms exactly the shipping choice the seller reviewed. */
export function parsePublicationShippingModes(
  payload: unknown,
  selectedLogisticType: string,
  freeShipping: boolean,
) {
  const raw = (payload as { channels?: { marketplace?: { available_modes?: unknown } } } | null)
    ?.channels?.marketplace?.available_modes;
  if (!Array.isArray(raw)) return { available: false as const, sameDefault: false, me2Types: [] as string[] };
  const me2 = (raw as ShippingMode[]).find(m => m?.mode === "me2");
  const types = Array.isArray(me2?.logistic_types) ? me2.logistic_types as Logistics[] : [];
  const known = types.filter(t => typeof t?.type === "string" && /^[a-z_]{1,40}$/.test(t.type));
  const defaults = known.filter(t => t.default === true);
  const candidate = defaults.length === 1 && defaults[0].type === selectedLogisticType ? defaults[0] : undefined;
  const attrs = { ...me2?.shipping_attributes as Attributes, ...candidate?.attributes as Attributes };
  const sameFreight = attrs.free_shipping === "optional" ||
    (attrs.free_shipping === "mandatory" && freeShipping) ||
    (attrs.free_shipping === "not_allowed" && !freeShipping);
  // A default *within* ME2 does not prove that omitting mode selects ME2
  // when the official result offers a different mode for this listing.
  const onlyMe2 = raw.length === 1 && me2 != null;
  const sameDefault = Boolean(onlyMe2 && candidate && sameFreight &&
    ["optional", "not_allowed"].includes(String(attrs.local_pick_up)));
  return { available: true as const, sameDefault, me2Types: known.map(t => t.type as string) };
}

export function isPublicationRequiredAttribute(
  categoryId: string,
  attribute: { id?: string; tags?: { required?: boolean; new_required?: boolean } },
) {
  // Listing validation for this leaf (including floral tapes) requires the
  // product name attribute even though the category schema omits its tag.
  return Boolean(attribute.tags?.required || attribute.tags?.new_required ||
    (categoryId === "MLB271741" && attribute.id === "FLOWER_NAME"));
}
