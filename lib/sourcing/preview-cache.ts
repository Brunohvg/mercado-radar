import { randomUUID } from "node:crypto";
import type { SearchOutcome } from "@/lib/sourcing/search";

type Entry = { workspaceId: string; title: string; mlItemId: string | null; search: SearchOutcome; expires: number };
const shared = globalThis as typeof globalThis & { radarSupplierPreviews?: Map<string, Entry> };
const entries = (shared.radarSupplierPreviews ??= new Map());
const TTL = 10 * 60_000;
const MAX = 200;

export function cacheSupplierPreview(entry: Omit<Entry, "expires">) {
  const now = Date.now();
  // The HTML notice from the search provider is optional presentation, not a result.
  const search = { ...entry.search, ...(entry.search.ai ? { ai: { ...entry.search.ai, searchEntryPointHtml: null } } : {}) };
  if (Buffer.byteLength(JSON.stringify(search)) > 64_000) return null;
  for (const [key, value] of entries) if (value.expires <= now) entries.delete(key);
  while (entries.size >= MAX) entries.delete(entries.keys().next().value!);
  const id = randomUUID();
  entries.set(id, { ...entry, search, expires: now + TTL });
  return id;
}

export function supplierPreviewFor(id: string, workspaceId: string, title: string, mlItemId: string | null) {
  const entry = entries.get(id);
  if (!entry || entry.expires <= Date.now() || entry.workspaceId !== workspaceId ||
      entry.title !== title || entry.mlItemId !== mlItemId) return null;
  return entry.search;
}
