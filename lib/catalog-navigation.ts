const CREATE_LISTING = "/assistente-anuncios";
const REVIEW_CATALOG = CREATE_LISTING + "/catalogo";

type ContextKey = "modo" | "estudo" | "cotacao" | "origem" | "referencia" | "produto" | "base" | "rascunho";
export type ListingContext = Partial<Record<ContextKey, string | string[] | null>>;

function value(input: string | string[] | null | undefined) {
  return typeof input === "string" ? input.trim() : "";
}

export function catalogSearchSeed(context: ListingContext) {
  return value(context.produto).slice(0, 180);
}

function contextParams(context: ListingContext) {
  const params = new URLSearchParams();
  const cuid = /^c[a-z0-9]{20,30}$/;
  if (value(context.modo) === "completo") params.set("modo", "completo");
  for (const key of ["estudo", "cotacao", "rascunho"] as const) {
    const id = value(context[key]);
    if (cuid.test(id)) params.set(key, id);
  }
  const origin = value(context.origem);
  if (origin === "extensao" || origin === "concorrencia") params.set("origem", origin);
  const ref = value(context.referencia).toUpperCase();
  if (/^MLBU?\d{5,15}$/.test(ref)) params.set("referencia", ref);
  const base = value(context.base).toUpperCase();
  if (/^MLB\d{5,15}$/.test(base)) params.set("base", base);
  const product = catalogSearchSeed(context);
  if (product) params.set("produto", product);
  return params;
}

/** Old bookmarks and new links share an entry point. Unknown extras never open another interface. */
export function listingAssistantEntry(input: ListingContext) {
  const params = contextParams(input);
  const origin = params.get("origem");
  const referenceId = params.get("referencia") ?? "";
  const fromExtension = origin === "extensao";
  const market = origin === "concorrencia" && Boolean(referenceId);
  const studyId = params.get("estudo") ?? "";
  const quoteId = params.get("cotacao") ?? "";
  const quoteContext = Boolean(studyId && quoteId);
  return {
    advanced: params.get("modo") === "completo" || (!fromExtension && (quoteContext || market)),
    draftId: params.get("rascunho") ?? "",
    product: params.get("produto") ?? "",
    base: params.get("base") ?? "",
    fromExtension, market, referenceId, studyId, quoteId, quoteContext,
  };
}

/** Rebuild only our listing URL from validated context. No caller-supplied redirect destination. */
function withContext(path: string, context: ListingContext) {
  const query = contextParams(context).toString();
  return query ? path + "?" + query : path;
}

export function catalogReviewHref(context: ListingContext = {}) {
  return withContext(REVIEW_CATALOG, context);
}

export function listingReturnHref(context: ListingContext = {}) {
  return withContext(CREATE_LISTING, context);
}
