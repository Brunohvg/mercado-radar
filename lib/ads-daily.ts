export type AdsDay = { date: string; cost: number; revenue: number };

export function adsDate(offset: number, now = new Date()) {
  const brazil = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(now);
  const get = (type: Intl.DateTimeFormatPartTypes) => Number(brazil.find((part) => part.type === type)?.value);
  return new Date(Date.UTC(get("year"), get("month") - 1, get("day") + offset)).toISOString().slice(0, 10);
}

export function readAdsDays(rows: unknown[], dateFrom: string, dateTo: string) {
  const found = new Map<string, AdsDay>();
  const duplicates = new Set<string>();
  for (const row of rows) {
    if (row == null || typeof row !== "object") continue;
    const { date, cost, total_amount: revenue } = row as Record<string, unknown>;
    if (typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date) || date < dateFrom || date > dateTo) continue;
    if (found.has(date) || duplicates.has(date)) {
      found.delete(date);
      duplicates.add(date);
      continue;
    }
    if (typeof cost !== "number" || typeof revenue !== "number" || !Number.isFinite(cost) || !Number.isFinite(revenue) || cost < 0 || revenue < 0) continue;
    found.set(date, { date, cost, revenue });
  }
  return [...found.values()].sort((a, b) => a.date.localeCompare(b.date));
}

export function advertiserListsCampaign(rows: unknown, campaignId: string) {
  return Array.isArray(rows) && rows.some((row) => {
    if (row == null || typeof row !== "object" || !Object.hasOwn(row, "id")) return false;
    const id = (row as { id: unknown }).id;
    return typeof id === "string" ? id === campaignId :
      typeof id === "number" && Number.isSafeInteger(id) && String(id) === campaignId;
  });
}
