export const catalogProductIdPattern = /^MLB\d{5,15}$/;
type JsonObject = Record<string, unknown>;
const obj = (value: unknown): JsonObject | null => value && typeof value === "object" && !Array.isArray(value)
  ? value as JsonObject : null;
const str = (value: unknown) => typeof value === "string" ? value.trim().slice(0, 240) : "";

export function safeCatalogImage(value: unknown) {
  if (typeof value !== "string") return null;
  try {
    const url = new URL(value);
    if (["http:", "https:"].includes(url.protocol) && !url.username && !url.password && !url.port &&
        (url.hostname === "mlstatic.com" || url.hostname.endsWith(".mlstatic.com"))) {
      url.protocol = "https:";
      return url.href;
    }
  } catch { /* Not a usable image. */ }
  return null;
}

function catalogLink(value: unknown) {
  if (typeof value !== "string") return null;
  try {
    const url = new URL(value);
    if (url.protocol === "https:" && !url.username && !url.password && !url.port &&
        ["mercadolivre.com.br", "www.mercadolivre.com.br"].includes(url.hostname)) return url.href;
  } catch { /* No public link confirmed. */ }
  return null;
}

export function projectCatalogAttributes(rows: unknown) {
  if (!Array.isArray(rows)) return [];
  return rows.flatMap(raw => {
    const a = obj(raw);
    const id = str(a?.id);
    const label = str(a?.name);
    const values = Array.isArray(a?.values) ? a.values.map(v => str(obj(v)?.name)).filter(Boolean).join(" · ") : "";
    const value = values || (str(a?.value_name) || str(a?.valueName));
    return /^[A-Z0-9_-]{1,100}$/.test(id) && value ? [{ id, label: label || id, value }] : [];
  }).slice(0, 100);
}

const sharedIdentifiers = ["BRAND", "MODEL", "COLOR", "SIZE", "GTIN", "EAN", "MPN", "SALE_FORMAT", "UNITS_PER_PACK", "NET_WEIGHT", "VOLUME"];
export function catalogSearchCards(rows: Array<{ id: string; name: string; status: string | null; attributes?: unknown; pictures?: unknown }>) {
  const seen = new Set<string>();
  return rows.flatMap(row => {
    if (!catalogProductIdPattern.test(row.id) || !str(row.name) || seen.has(row.id)) return [];
    seen.add(row.id);
    const picture = Array.isArray(row.pictures) ? row.pictures.map(p => safeCatalogImage(obj(p)?.url)).find(Boolean) ?? null : null;
    const attributes = projectCatalogAttributes(row.attributes).filter(a => sharedIdentifiers.includes(a.id)).slice(0, 6);
    return [{ id: row.id, name: str(row.name), status: str(row.status) || null, picture, attributes }];
  });
}

export function catalogFicha(raw: unknown, id: string) {
  const data = obj(raw);
  if (!catalogProductIdPattern.test(id) || data?.id !== id || !str(data.name)) return null;
  const declared = Array.isArray(data.children_ids)
    ? data.children_ids.filter((v): v is string => typeof v === "string" && catalogProductIdPattern.test(v))
    : null;
  const children = declared && declared.length === (data.children_ids as unknown[]).length ? [...new Set(declared)] : null;
  const attributes = projectCatalogAttributes(data.attributes);
  const pictures = Array.isArray(data.pictures) ? data.pictures
    .map(p => safeCatalogImage(obj(p)?.secure_url ?? obj(p)?.url)).filter((v): v is string => v !== null).slice(0, 4) : [];
  const status = str(data.status) || null;
  const catalogStructure = (children?.length ?? 0) > 0 ? "PARENT" : children?.length === 0 ? "LEAF" : "UNKNOWN";
  const reportedCategory = str(data.category_id);
  const directCategory = catalogProductIdPattern.test(reportedCategory) ? reportedCategory : null;
  const observedWinner = obj(data.buy_box_winner);
  const observedPrice = observedWinner?.currency_id === "BRL" && typeof observedWinner.price === "number" &&
    Number.isFinite(observedWinner.price) && observedWinner.price > 0 ? observedWinner.price : null;
  return {
    id, name: str(data.name), status, catalogStructure, childIds: children ?? [], attributes, pictures,
    directCategory, domainId: str(data.domain_id) || null, strategy: str(obj(data.settings)?.listing_strategy) || null,
    permalink: catalogLink(data.permalink), observedPrice,
    // This is deliberately not account eligibility nor a write permission claim.
    productReviewReady: status === "active" && catalogStructure === "LEAF" && attributes.length > 0,
  };
}

export type CatalogSearchCard = ReturnType<typeof catalogSearchCards>[number];
export type CatalogFicha = NonNullable<ReturnType<typeof catalogFicha>>;
