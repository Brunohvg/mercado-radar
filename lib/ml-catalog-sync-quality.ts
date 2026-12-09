/** O catálogo de um vendedor é lido por páginas privadas. Uma página ausente
 * ou repetida não prova que os anúncios que faltaram foram encerrados. */
export const CATALOG_BATCH_LIMIT = 200;
export const CATALOG_REFRESH_MS = 6 * 60 * 60 * 1000;
export const CATALOG_IN_PROGRESS_MS = 5 * 60 * 1000;

type SellerPage = { paging?: { total?: unknown }; results?: unknown };

export async function collectSellerCatalog(readPage: (offset: number) => Promise<SellerPage>) {
  const ids = new Set<string>();
  let total: number | null = null;
  let offset = 0;
  let consistent = true;
  for (let pageIndex = 0; pageIndex < 20 && ids.size < CATALOG_BATCH_LIMIT; pageIndex++) {
    const page = await readPage(offset);
    const reported = nonnegativeInt(page?.paging?.total);
    if (pageIndex === 0) total = reported;
    if (reported === null || reported !== total) consistent = false;
    if (!Array.isArray(page?.results)) {
      consistent = false;
      break;
    }
    const rows = page.results;
    for (const id of rows) {
      if (typeof id !== "string" || !/^MLB\d+$/.test(id) || ids.has(id)) {
        consistent = false;
      } else if (ids.size < CATALOG_BATCH_LIMIT) {
        ids.add(id);
      }
    }
    offset += rows.length;
    if (rows.length === 0 || (total !== null && offset >= total) || !consistent) break;
  }
  const complete = consistent && total !== null && ids.size === total && offset === total;
  return { ids: [...ids], total, complete };
}

export function nonnegativeInt(value: unknown): number | null {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : null;
}

export function confirmedPrice(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : null;
}

type TrackedListing = { sellerId: string | null; status: string; raw: unknown };

export function confirmedSellerListing(item: TrackedListing | undefined, sellerUserId: string) {
  if (!item || item.sellerId !== sellerUserId || !item.status || item.status === "unknown") return null;
  const body = (item.raw as { body?: { sub_status?: unknown; available_quantity?: unknown } } | null)?.body;
  const deleted = Array.isArray(body?.sub_status) && body.sub_status.includes("deleted");
  const closed = item.status === "closed" || deleted;
  return {
    status: closed ? "closed" : item.status,
    stock: closed ? 0 : nonnegativeInt(body?.available_quantity),
  };
}

export function confirmedListingLogistics(raw: unknown) {
  const shipping = (raw as { body?: { shipping?: { mode?: unknown; logistic_type?: unknown } } } | null)?.body?.shipping;
  const shippingMode = shipping?.mode;
  const logisticType = shipping?.logistic_type;
  if (typeof shippingMode !== "string" || typeof logisticType !== "string") return null;
  if (!["me1", "me2", "custom", "not_specified"].includes(shippingMode) || !/^[a-z_]{1,40}$/.test(logisticType)) return null;
  return { shippingMode, logisticType };
}

type SyncSnapshot = {
  startedAt: Date;
  finishedAt: Date | null;
  status: string;
  itemsRead: number;
  itemsSaved: number;
  metadata?: unknown;
};

export function catalogSyncView(attempt: SyncSnapshot | null, lastCompleteAt: Date | null, now = Date.now()) {
  const metadata = (attempt?.metadata ?? {}) as Record<string, unknown>;
  const running = attempt?.status === "RUNNING" && now - attempt.startedAt.getTime() < CATALOG_IN_PROGRESS_MS;
  const outdated = lastCompleteAt !== null && now - lastCompleteAt.getTime() >= CATALOG_REFRESH_MS;
  const state: "RUNNING" | "FAILED" | "PARTIAL" | "UNKNOWN" | "STALE" | "FRESH" = running ? "RUNNING"
    : attempt?.status === "ERROR" || attempt?.status === "RUNNING" ? "FAILED"
    : attempt?.status === "PARTIAL" ? "PARTIAL"
    : !lastCompleteAt ? "UNKNOWN"
    : outdated ? "STALE"
    : "FRESH";
  return {
    state,
    lastCheckedAt: (attempt?.finishedAt ?? attempt?.startedAt)?.toISOString() ?? null,
    lastCompleteAt: lastCompleteAt?.toISOString() ?? null,
    itemsRead: attempt?.itemsRead ?? 0,
    itemsSaved: attempt?.itemsSaved ?? 0,
    total: nonnegativeInt(metadata.total),
    affected: {
      details: nonnegativeInt(metadata.detailsUnavailable) ?? 0,
      stock: nonnegativeInt(metadata.stockUnavailable) ?? 0,
      prices: nonnegativeInt(metadata.pricesUnavailable) ?? 0,
      visits: nonnegativeInt(metadata.visitsUnavailable) ?? 0,
      status: nonnegativeInt(metadata.statusUnverified) ?? 0,
    },
    truncated: metadata.truncated === true,
  };
}
