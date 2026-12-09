import { catalogFicha, catalogProductIdPattern, projectCatalogAttributes } from "./ml-catalog-review";

const identityFields = new Set([
  "BRAND", "MODEL", "LINE", "MPN", "COLOR", "COLOR_SECONDARY_COLOR", "SECONDARY_COLOR", "MAIN_COLOR",
  "SIZE", "PATTERN", "NET_WEIGHT", "UNIT_WEIGHT", "UNIT_VOLUME", "VOLUME", "LENGTH", "WIDTH", "VOLTAGE",
  "GTIN", "EAN", "UPC", "SALE_FORMAT", "SALES_UNIT", "UNITS_PER_PACK", "UNITS_PER_PACKAGE",
]);
const packIds = ["UNITS_PER_PACK", "UNITS_PER_PACKAGE"];
const gtinIds = ["GTIN", "EAN", "UPC"];
const normalize = (v: string) => v.normalize("NFC").trim().replace(/\s+/g, " ").toLocaleLowerCase("pt-BR");

export function compareNativeCatalogOffer(raw: unknown, input: {
  catalogProductId: string;
  categoryId: string;
  categoryDomain: string | null;
  confirmedAttributes: Record<string, string>;
  unitsPerOffer: number;
}) {
  const ficha = catalogFicha(raw, input.catalogProductId);
  if (!ficha || !ficha.productReviewReady || !catalogProductIdPattern.test(input.categoryId) ||
      !ficha.domainId || ficha.domainId !== input.categoryDomain ||
      (ficha.directCategory != null && ficha.directCategory !== input.categoryId))
    return { ok: false as const, issue: "FICHA", fields: [] };

  const body = raw as { bundle?: unknown; attributes?: unknown };
  if (body.bundle != null)
    return { ok: false as const, issue: "BUNDLE", fields: [] };

  const fields = projectCatalogAttributes(body.attributes).filter(a => identityFields.has(a.id));
  const byField = new Map<string, string>();
  for (const entry of fields) {
    if (byField.has(entry.id) && normalize(byField.get(entry.id)!) !== normalize(entry.value))
      return { ok: false as const, issue: "FICHA", fields: [entry.id] };
    byField.set(entry.id, entry.value);
  }
  if ((!byField.has("BRAND") || !byField.has("MODEL")) && !gtinIds.some(id => byField.has(id)))
    return { ok: false as const, issue: "IDENTITY_UNCONFIRMED", fields: [] };
  const officialPack = packIds.flatMap(id => byField.has(id) ? [byField.get(id)!] : []);
  const packMatches = officialPack.length > 0
    ? officialPack.every(count => /^\d+$/.test(count) && Number(count) === input.unitsPerOffer)
    : input.unitsPerOffer === 1;
  if (!packMatches) return { ok: false as const, issue: "PACK_QUANTITY", fields: packIds };
  const saleFormat = byField.get("SALE_FORMAT");
  if (!officialPack.length && saleFormat && !["unidade", "unidad", "unit"].includes(normalize(saleFormat))) {
    return { ok: false as const, issue: "PACK_QUANTITY", fields: packIds };
  }

  // An exact brand/model (or noted GTIN) is necessary but not enough: all the
  // actual compare-able physical fields in this official ficha must match.
  const mismatched = fields.filter(field => {
    const actual = input.confirmedAttributes[field.id];
    if (typeof actual !== "string") return true;
    if (gtinIds.includes(field.id)) return !/^\d{8,14}$/.test(actual) || actual !== field.value;
    return normalize(actual) !== normalize(field.value);
  }).map(field => field.id);
  if (mismatched.length) return { ok: false as const, issue: "ATTRIBUTES", fields: [...new Set(mismatched)] };

  return {
    ok: true as const, ficha,
    identityAttributes: [...byField.entries()].map(([id, value_name]) => ({ id, value_name })),
  };
}
