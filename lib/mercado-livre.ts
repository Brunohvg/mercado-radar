import { getWorkspaceId } from "@/lib/workspace-auth";
import { createHash } from "node:crypto";
import { prisma } from "@/lib/prisma";
import { decryptSecret, encryptSecret } from "@/lib/security";
import { parseShippingDimensions } from "@/lib/shipping-package";

const API = "https://api.mercadolibre.com";

export type MlListingType = "CLASSIC" | "PREMIUM";

export function listingTypeId(type: MlListingType) {
  return type === "PREMIUM" ? "gold_pro" : "gold_special";
}

function credentials() {
  const clientId = process.env.MERCADO_LIVRE_CLIENT_ID;
  const clientSecret = process.env.MERCADO_LIVRE_CLIENT_SECRET;

  if (!clientId || !clientSecret) {
    throw new Error("Credenciais do Mercado Livre não configuradas.");
  }

  return { clientId, clientSecret };
}

export type MlApiErrorCode =
  | "UNAUTHORIZED"
  | "FORBIDDEN"
  | "RATE_LIMITED"
  | "UPSTREAM"
  | "TIMEOUT"
  | "HTTP";

/**
 * Erro tipado da API do Mercado Livre. Continua sendo um Error comum
 * (mesma mensagem amigável de antes), mas agora carrega status e rota para
 * que telas e diagnósticos distingam token, permissão, limite e indisponibilidade.
 */
export class MlApiError extends Error {
  readonly status: number;
  readonly path: string;
  readonly code: MlApiErrorCode;

  constructor(message: string, status: number, path: string, code: MlApiErrorCode) {
    super(message);
    this.name = "MlApiError";
    this.status = status;
    this.path = path;
    this.code = code;
  }
}

/* ---------- limitador de concorrência (processo único) ---------- */
const MAX_CONCURRENCY = Math.max(1, Number(process.env.ML_MAX_CONCURRENCY) || 6);
let activeRequests = 0;
const waiters: Array<() => void> = [];

async function acquireSlot() {
  if (activeRequests < MAX_CONCURRENCY) {
    activeRequests += 1;
    return;
  }
  // O slot é transferido diretamente para quem espera (activeRequests não muda).
  await new Promise<void>((resolve) => waiters.push(resolve));
}

function releaseSlot() {
  const next = waiters.shift();
  if (next) next();
  else activeRequests -= 1;
}

/* ---------- cache curto para GETs idempotentes ---------- */
const CACHE_RULES: Array<{ test: RegExp; ttlMs: number }> = [
  { test: /\/trends\//, ttlMs: 10 * 60_000 },
  { test: /\/highlights\//, ttlMs: 10 * 60_000 },
  { test: /\/products\/search\?/, ttlMs: 5 * 60_000 },
  { test: /\/products\/[A-Z0-9]+(\?|$)/, ttlMs: 5 * 60_000 },
  { test: /\/visits\/items\?/, ttlMs: 5 * 60_000 },
  { test: /\/items(\/bulk)?\?ids=/, ttlMs: 60_000 },
  { test: /\/items\/MLB\d+\?include_attributes=all$/, ttlMs: 60_000 },
  { test: /\/categories\/[A-Z0-9]+(\/attributes)?$/, ttlMs: 60 * 60_000 },
  { test: /\/users\/\d+$/, ttlMs: 30 * 60_000 },
  { test: /\/reviews\/item\//, ttlMs: 30 * 60_000 },
  { test: /\/questions\/search\?/, ttlMs: 10 * 60_000 },
];
const CACHE_MAX_ENTRIES = 500;
const responseCache = new Map<string, { expiresAt: number; body: unknown }>();

function cacheTtl(url: string, method: string) {
  if (method !== "GET") return 0;
  return CACHE_RULES.find((rule) => rule.test.test(url))?.ttlMs ?? 0;
}

function cacheKey(url: string, init?: RequestInit) {
  const headers = new Headers(init?.headers);
  const auth = headers.get("authorization") ?? "";
  const who = auth
    ? createHash("sha1").update(auth).digest("hex").slice(0, 12)
    : "anon";
  return `${who}|${url}`;
}

function pathOf(url: string) {
  try {
    return new URL(url).pathname;
  } catch {
    return url;
  }
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function retryDelayMs(attempt: number, retryAfter: string | null) {
  const seconds = retryAfter ? Number(retryAfter) : NaN;
  if (Number.isFinite(seconds) && seconds >= 0) {
    return Math.min(10_000, seconds * 1000);
  }
  return Math.min(8000, 500 * 2 ** attempt) + Math.floor(Math.random() * 250);
}

function isTimeout(error: unknown) {
  return (
    error instanceof Error &&
    (error.name === "TimeoutError" || error.name === "AbortError")
  );
}

function httpError(status: number, path: string, apiMessage: string): MlApiError {
  if (status === 401) {
    return new MlApiError(
      "A autorização do Mercado Livre expirou ou foi revogada. Reconecte a conta em Integrações.",
      status,
      path,
      "UNAUTHORIZED",
    );
  }
  if (status === 403 && /^\/sites\/[A-Z]+\/search/.test(path)) {
    return new MlApiError(
      "Fonte bloqueada: o Mercado Livre não libera a busca aberta de anúncios para aplicativos, e nenhuma permissão do painel muda isso. Use a extensão no anúncio ou um produto de catálogo.",
      status,
      path,
      "FORBIDDEN",
    );
  }
  if (status === 403) {
    return new MlApiError(
      "O Mercado Livre negou acesso a este recurso. A conta está conectada, mas o aplicativo precisa da permissão correspondente. Revise a integração do Mercado Livre.",
      status,
      path,
      "FORBIDDEN",
    );
  }
  if (status === 429) {
    return new MlApiError(
      "O Mercado Livre limitou temporariamente as consultas. O Radar tentará novamente quando o limite liberar.",
      status,
      path,
      "RATE_LIMITED",
    );
  }
  if (status >= 500) {
    return new MlApiError(
      "O Mercado Livre está temporariamente indisponível para esta consulta. Tente novamente em alguns instantes.",
      status,
      path,
      "UPSTREAM",
    );
  }
  return new MlApiError(
    apiMessage === "forbidden"
      ? "O Mercado Livre não autorizou esta consulta para o aplicativo conectado."
      : apiMessage,
    status,
    path,
    "HTTP",
  );
}

async function jsonFetch<T>(url: string, init?: RequestInit): Promise<T> {
  const method = (init?.method ?? "GET").toUpperCase();
  const path = pathOf(url);
  const ttl = cacheTtl(url, method);
  const key = ttl ? cacheKey(url, init) : "";

  if (ttl) {
    const hit = responseCache.get(key);
    if (hit && hit.expiresAt > Date.now()) return hit.body as T;
    if (hit) responseCache.delete(key);
  }

  // Só repetimos GET: POST/PUT (ex.: /oauth/token) nunca devem ser reenviados.
  const maxAttempts = method === "GET" ? 3 : 1;
  let lastError: unknown;

  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    await acquireSlot();
    let response: Response | null = null;
    let body: unknown = {};

    try {
      response = await fetch(url, {
        ...init,
        cache: "no-store",
        signal: AbortSignal.timeout(12000),
      });
      body = await response.json().catch(() => ({}));
    } catch (error) {
      lastError = isTimeout(error)
        ? new MlApiError(
            "O Mercado Livre demorou demais para responder. Tente novamente em alguns segundos.",
            0,
            path,
            "TIMEOUT",
          )
        : error;
      releaseSlot();
      // Timeout/rede: uma única repetição.
      if (attempt === 0 && maxAttempts > 1) {
        await sleep(retryDelayMs(attempt, null));
        continue;
      }
      throw lastError;
    }

    releaseSlot();

    if (response.ok) {
      if (ttl) {
        if (responseCache.size >= CACHE_MAX_ENTRIES) {
          const oldest = responseCache.keys().next().value;
          if (oldest) responseCache.delete(oldest);
        }
        responseCache.set(key, { expiresAt: Date.now() + ttl, body });
      }
      return body as T;
    }

    const apiMessage =
      typeof (body as { message?: unknown })?.message === "string"
        ? String((body as { message: string }).message)
        : `Mercado Livre respondeu HTTP ${response.status}`;
    lastError = httpError(response.status, path, apiMessage);

    const retryable =
      response.status === 429 ||
      response.status === 500 ||
      response.status === 502 ||
      response.status === 503 ||
      response.status === 504;

    if (retryable && attempt < maxAttempts - 1) {
      await sleep(retryDelayMs(attempt, response.headers.get("retry-after")));
      continue;
    }

    throw lastError;
  }

  throw lastError instanceof Error
    ? lastError
    : new Error("Falha ao consultar o Mercado Livre.");
}

export async function exchangeAuthorizationCode(input: {
  code: string;
  redirectUri: string;
  codeVerifier: string;
}) {
  const { clientId, clientSecret } = credentials();
  const body = new URLSearchParams({
    grant_type: "authorization_code",
    client_id: clientId,
    client_secret: clientSecret,
    code: input.code,
    redirect_uri: input.redirectUri,
    code_verifier: input.codeVerifier,
  });

  return jsonFetch<{
    access_token: string;
    refresh_token: string;
    expires_in: number;
    user_id: number;
    scope?: string;
  }>(`${API}/oauth/token`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body,
  });
}

export async function fetchCurrentUser(accessToken: string) {
  return jsonFetch<{ id: number; nickname?: string }>(`${API}/users/me`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
}

async function refreshAccessToken(refreshToken: string) {
  const { clientId, clientSecret } = credentials();
  const body = new URLSearchParams({
    grant_type: "refresh_token",
    client_id: clientId,
    client_secret: clientSecret,
    refresh_token: refreshToken,
  });

  return jsonFetch<{
    access_token: string;
    refresh_token?: string;
    expires_in: number;
    scope?: string;
  }>(`${API}/oauth/token`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body,
  });
}

export async function saveMlAccount(input: {
  workspaceId: string;
  userId: string;
  nickname?: string;
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
  scope?: string;
}) {
  return prisma.$transaction(async tx => {
  await tx.$queryRaw`SELECT "id" FROM "RadarWorkspace" WHERE "id" = ${input.workspaceId} FOR UPDATE`;
  const otherAccount = await tx.mercadoLivreAccount.findFirst({ where: { workspaceId: input.workspaceId, mercadoLivreUserId: { not: input.userId } } });
  if (otherAccount) throw new Error("O piloto permite uma conta do Mercado Livre por operação. Reconecte a conta já vinculada.");
  const existing = await tx.mercadoLivreAccount.findUnique({ where: { mercadoLivreUserId: input.userId } });
  if (existing && existing.workspaceId !== input.workspaceId) throw new Error("Esta conta já está vinculada a outro cliente.");
  return tx.mercadoLivreAccount.upsert({
    where: { mercadoLivreUserId: input.userId, workspaceId: input.workspaceId },
    update: {
      nickname: input.nickname,
      accessTokenEncrypted: encryptSecret(input.accessToken),
      refreshTokenEncrypted: encryptSecret(input.refreshToken),
      tokenExpiresAt: new Date(Date.now() + input.expiresIn * 1000),
      scopes: input.scope,
    },
    create: {
      workspaceId: input.workspaceId,
      mercadoLivreUserId: input.userId,
      nickname: input.nickname,
      accessTokenEncrypted: encryptSecret(input.accessToken),
      refreshTokenEncrypted: encryptSecret(input.refreshToken),
      tokenExpiresAt: new Date(Date.now() + input.expiresIn * 1000),
      scopes: input.scope,
    },
  });
  });
}

type MlAccountRecord = {
  workspaceId: string;
  id: string;
  mercadoLivreUserId: string;
  nickname: string | null;
  accessTokenEncrypted: string;
  refreshTokenEncrypted: string;
  tokenExpiresAt: Date;
  scopes: string | null;
  createdAt: Date;
  updatedAt: Date;
};

const REFRESH_MARGIN_MS = 5 * 60 * 1000;

function hasFreshToken(account: MlAccountRecord) {
  return account.tokenExpiresAt.getTime() > Date.now() + REFRESH_MARGIN_MS;
}

// O refresh token do Mercado Livre é de uso único: duas renovações simultâneas
// da mesma conta podem invalidar a conexão. Esta trava garante UMA renovação
// por conta neste processo; quem chegar durante a renovação reutiliza o resultado.
const refreshLocks = new Map<
  string,
  Promise<{ account: MlAccountRecord; accessToken: string }>
>();

async function refreshAccountSession(stale: MlAccountRecord) {
  // Row lock serializes refresh across routes, workers and replicas. A process
  // promise alone cannot protect ML's single-use refresh token.
  return prisma.$transaction(
    async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "MercadoLivreAccount" WHERE "id" = ${stale.id} FOR UPDATE`;
      const current = await tx.mercadoLivreAccount.findUnique({
        where: { id: stale.id },
      });
      if (!current) throw new Error("Conta Mercado Livre não encontrada.");
      if (hasFreshToken(current))
        return {
          account: current,
          accessToken: decryptSecret(current.accessTokenEncrypted),
        };
      const refreshed = await refreshAccessToken(
        decryptSecret(current.refreshTokenEncrypted),
      );
      const updated = await tx.mercadoLivreAccount.update({
        where: { id: current.id },
        data: {
          accessTokenEncrypted: encryptSecret(refreshed.access_token),
          refreshTokenEncrypted: refreshed.refresh_token
            ? encryptSecret(refreshed.refresh_token)
            : current.refreshTokenEncrypted,
          tokenExpiresAt: new Date(Date.now() + refreshed.expires_in * 1000),
          scopes: refreshed.scope ?? current.scopes,
        },
      });
      return { account: updated, accessToken: refreshed.access_token };
    },
    { maxWait: 20_000, timeout: 20_000 },
  );
}

async function buildMlSession(account: MlAccountRecord) {
  if (hasFreshToken(account)) {
    return {
      account,
      accessToken: decryptSecret(account.accessTokenEncrypted),
    };
  }

  const running = refreshLocks.get(account.id);
  if (running) return running;

  const task = refreshAccountSession(account).finally(() => {
    refreshLocks.delete(account.id);
  });
  refreshLocks.set(account.id, task);
  return task;
}

export async function getWorkspaceMlAccount(workspaceId: string) {
  const pinned = workspaceId === "default" ? process.env.ADMIN_ML_ACCOUNT_ID?.trim() : undefined;
  return prisma.mercadoLivreAccount.findFirst({ where: { workspaceId, ...(pinned ? { id: pinned } : {}) }, orderBy: { createdAt: "asc" } });
}

export async function getMlSession() {
  const account = await getWorkspaceMlAccount(await getWorkspaceId());

  if (!account) {
    throw new Error("Conta do Mercado Livre ainda não conectada.");
  }

  return buildMlSession(account);
}

export async function getMlSessionForAccount(accountId: string) {
  const account = await prisma.mercadoLivreAccount.findUnique({
    where: { id: accountId },
  });

  if (!account || !(await prisma.radarWorkspace.findUnique({ where: { id: account.workspaceId } }))?.active) {
    throw new Error("Conta do Mercado Livre vinculada à extensão não encontrada.");
  }

  return buildMlSession(account);
}

export async function getListingPriceQuote(input: {
  accessToken: string;
  price: number;
  categoryId: string;
  listingType: MlListingType;
  logisticType?: string;
  shippingMode?: string;
  billableWeightGrams?: number;
}) {
  const query = new URLSearchParams({
    price: String(input.price),
    currency_id: "BRL",
    category_id: input.categoryId,
    listing_type_id: listingTypeId(input.listingType),
    logistic_type: input.logisticType ?? "drop_off",
    shipping_mode: input.shippingMode ?? "me2",
  });
  if (input.billableWeightGrams && input.billableWeightGrams > 0)
    query.set("billable_weight", String(Math.round(input.billableWeightGrams)));

  const raw = await jsonFetch<any>(
    `${API}/sites/MLB/listing_prices?${query.toString()}`,
    { headers: { Authorization: `Bearer ${input.accessToken}` } },
  );

  const candidates = Array.isArray(raw) ? raw : [raw];
  const expected = listingTypeId(input.listingType);
  const quote = candidates.find((row) => row?.listing_type_id === expected) ??
    (candidates.length === 1 && !candidates[0]?.listing_type_id ? candidates[0] : null);
  if (!quote) {
    throw new Error("A API não retornou uma tarifa para " + expected + ". Não foi possível calcular essa modalidade.");
  }
  if (!quote) {
    throw new Error("Mercado Livre não retornou tarifa para essa combinação.");
  }

  const saleFeeAmount = Number(quote.sale_fee_amount);
  if (
    quote.sale_fee_amount == null ||
    !Number.isFinite(saleFeeAmount) ||
    saleFeeAmount < 0
  )
    throw new Error("Tarifa indisponível para este anúncio.");
  const fixedFee = Number(quote.sale_fee_details?.fixed_fee ?? 0);
  if (!Number.isFinite(fixedFee) || fixedFee < 0 || fixedFee > saleFeeAmount)
    throw new Error(
      "Detalhe de tarifa inválido; confirme no simulador oficial.",
    );
  const variableFee = saleFeeAmount - fixedFee;
  const declaredPercent = Number(quote.sale_fee_details?.percentage_fee);
  const commissionPercent =
    Number.isFinite(declaredPercent) &&
    declaredPercent >= 0 &&
    declaredPercent <= 100 &&
    Math.abs((input.price * declaredPercent) / 100 - variableFee) <= 0.011
      ? declaredPercent
      : input.price > 0
        ? (variableFee / input.price) * 100
        : 0;

  return {
    raw,
    saleFeeAmount,
    fixedFee,
    commissionPercent,
  };
}

export async function getShippingQuote(input: {
  accessToken: string;
  userId: string;
  price: number;
  listingType: MlListingType;
  weightGrams: number;
  heightCm: number;
  widthCm: number;
  lengthCm: number;
  logisticType?: string;
  shippingMode?: string;
  freeShipping?: boolean;
}) {
  const dimensions = `${Math.round(input.heightCm)}x${Math.round(input.widthCm)}x${Math.round(input.lengthCm)},${Math.round(input.weightGrams)}`;

  const query = new URLSearchParams({
    dimensions,
    verbose: "true",
    item_price: String(input.price),
    listing_type_id: listingTypeId(input.listingType),
    mode: input.shippingMode ?? "me2",
    condition: "new",
    logistic_type: input.logisticType ?? "drop_off",
    free_shipping: input.freeShipping === false ? "False" : "True",
  });

  const raw = await jsonFetch<any>(
    `${API}/users/${input.userId}/shipping_options/free?${query.toString()}`,
    { headers: { Authorization: `Bearer ${input.accessToken}` } },
  );

  const coverage = raw?.coverage?.all_country;
  if (
    !coverage ||
    !["number", "string"].includes(typeof coverage.list_cost) ||
    String(coverage.list_cost).trim() === "" ||
    !Number.isFinite(Number(coverage.list_cost)) ||
    Number(coverage.list_cost) < 0 ||
    (coverage.currency_id && coverage.currency_id !== "BRL")
  ) {
    throw new Error("Mercado Livre não retornou cotação de frete.");
  }

  return {
    raw,
    shippingCost: Number(coverage.list_cost),
    billableWeight: Number(coverage.billable_weight ?? input.weightGrams),
    discountRate: Number(coverage.discount?.rate ?? 0),
    promotedAmount: Number(coverage.discount?.promoted_amount ?? 0),
  };
}


export async function predictCategory(input: {
  accessToken: string;
  title: string;
  limit?: number;
}) {
  const query = new URLSearchParams({
    q: input.title,
    limit: String(input.limit ?? 3),
  });

  let raw: Array<{
    domain_id?: string;
    domain_name?: string;
    category_id: string;
    category_name: string;
    attributes?: Array<{
      id: string;
      value_id?: string;
      value_name?: string;
    }>;
  }>;

  try {
    raw = await jsonFetch(
      `${API}/sites/MLB/domain_discovery/search?${query.toString()}`,
      { headers: { Authorization: `Bearer ${input.accessToken}` } },
    );
  } catch {
    raw = await jsonFetch(
      `${API}/sites/MLB/domain_discovery/search?${query.toString()}`,
    );
  }

  return raw.map((item) => ({
    domainId: item.domain_id ?? null,
    domainName: item.domain_name ?? null,
    categoryId: item.category_id,
    categoryName: item.category_name,
    attributes: item.attributes ?? [],
  }));
}


export type MarketplaceSearchItem = {
  id: string;
  title: string;
  price: number;
  currencyId: string;
  permalink: string | null;
  thumbnail: string | null;
  categoryId: string | null;
  sellerId: string | null;
  listingTypeId: string | null;
  freeShipping: boolean;
};

export type MarketSearchSource = "BUSCA" | "CATALOGO" | "BLOQUEADA";

export type MarketSearchOutcome = {
  items: MarketplaceSearchItem[];
  source: MarketSearchSource;
  /** Frase para a tela; null quando a busca normal respondeu. */
  notice: string | null;
};

export const MARKET_SEARCH_NOTICES: Record<Exclude<MarketSearchSource, "BUSCA">, string> = {
  CATALOGO: "A busca aberta do Mercado Livre está bloqueada para apps. Mostramos ofertas de produtos de catálogo, que cobrem só parte do mercado.",
  BLOQUEADA: "A busca aberta do Mercado Livre está bloqueada para apps e não achamos produto de catálogo para esse termo. Abra um anúncio com a extensão para analisar.",
};

function listingPermalink(itemId: string) {
  return `https://produto.mercadolivre.com.br/${itemId.replace(/^MLB/, "MLB-")}`;
}

/**
 * Plano B quando /sites/MLB/search recusa o app: busca produtos de catálogo
 * (/products/search) e lista as ofertas de cada um (/products/{id}/items).
 * Só cobre anúncios de catálogo, por isso a tela avisa a fonte.
 */
async function searchViaCatalog(input: { accessToken: string; query: string; limit: number }) {
  const products = await searchCatalogProducts({ accessToken: input.accessToken, query: input.query, limit: 5 });
  const perProduct = Math.max(2, Math.ceil(input.limit / Math.max(1, products.length)));
  const rows = await Promise.all(products.map(async (product) => {
    const offers = await getCatalogProductOffers({ accessToken: input.accessToken, productId: product.id, limit: perProduct }).catch(() => []);
    return offers.map<MarketplaceSearchItem>((offer) => ({
      id: offer.itemId,
      title: product.name,
      price: offer.price,
      currencyId: "BRL",
      permalink: listingPermalink(offer.itemId),
      thumbnail: product.pictures[0]?.url ?? null,
      categoryId: null,
      sellerId: offer.sellerId,
      listingTypeId: null,
      freeShipping: offer.freeShipping,
    }));
  }));
  const seen = new Set<string>();
  return rows.flat().filter((item) => !seen.has(item.id) && Boolean(seen.add(item.id))).slice(0, input.limit);
}

/** Busca com a fonte declarada. Nunca devolve lista vazia sem dizer por quê. */
export async function searchMarketplaceWithSource(input: {
  accessToken: string;
  query: string;
  categoryId?: string;
  limit?: number;
}): Promise<MarketSearchOutcome> {
  try {
    return { items: await searchMarketplaceDirect(input), source: "BUSCA", notice: null };
  } catch (error) {
    if (!(error instanceof MlApiError) || error.status !== 403) throw error;
    const limit = Math.min(Math.max(input.limit ?? 30, 1), 50);
    const items = await searchViaCatalog({ accessToken: input.accessToken, query: input.query, limit }).catch(() => []);
    return items.length
      ? { items, source: "CATALOGO", notice: MARKET_SEARCH_NOTICES.CATALOGO }
      : { items: [], source: "BLOQUEADA", notice: MARKET_SEARCH_NOTICES.BLOQUEADA };
  }
}

/** Compatível com os chamadores antigos: devolve só os itens, já com o plano B. */
export async function searchMarketplace(input: {
  accessToken: string;
  query: string;
  categoryId?: string;
  limit?: number;
}) {
  return (await searchMarketplaceWithSource(input)).items;
}

export async function searchMarketplaceDirect(input: {
  accessToken: string;
  query: string;
  categoryId?: string;
  limit?: number;
}) {
  const params = new URLSearchParams({
    q: input.query,
    limit: String(Math.min(Math.max(input.limit ?? 30, 1), 50)),
  });

  if (input.categoryId) {
    params.set("category", input.categoryId);
  }

  type MarketplaceSearchResponse = {
    results?: Array<{
      id?: string;
      title?: string;
      price?: number;
      currency_id?: string;
      permalink?: string;
      thumbnail?: string;
      category_id?: string;
      seller?: { id?: number | string };
      listing_type_id?: string;
      shipping?: {
        free_shipping?: boolean;
        logistic_type?: string;
        mode?: string;
      };
    }>;
  };

  let raw: MarketplaceSearchResponse;

  const searchUrl = `${API}/sites/MLB/search?${params.toString()}`;

  try {
    raw = await jsonFetch<MarketplaceSearchResponse>(searchUrl, {
      headers: { Authorization: `Bearer ${input.accessToken}` },
    });
  } catch (authenticatedError) {
    // Tentativa pública mantida por compatibilidade, mas o erro REAL (ex.: 403
    // de permissão) é preservado: antes ele era substituído pelo da segunda
    // chamada e o diagnóstico ficava enganoso.
    try {
      raw = await jsonFetch<MarketplaceSearchResponse>(searchUrl);
    } catch {
      throw authenticatedError;
    }
  }

  return (raw.results ?? [])
    .filter((item) => item.id && item.title)
    .map<MarketplaceSearchItem>((item) => ({
      id: String(item.id),
      title: String(item.title),
      price: Number(item.price ?? 0),
      currencyId: String(item.currency_id ?? "BRL"),
      permalink: item.permalink ?? null,
      thumbnail: item.thumbnail ?? null,
      categoryId: item.category_id ?? null,
      sellerId: item.seller?.id == null ? null : String(item.seller.id),
      listingTypeId: item.listing_type_id ?? null,
      freeShipping: Boolean(item.shipping?.free_shipping),
    }));
}

/** Search used by the opt-in competitor module. Authenticated only; no public retry. */
export async function searchCompetitionPage(input: { accessToken: string; query: string; categoryId?: string; offset: number; limit: number }) {
  const limit = Math.min(20, Math.max(1, input.limit));
  const offset = Math.min(180, Math.max(0, input.offset));
  const params = new URLSearchParams({ q: input.query, limit: String(limit), offset: String(offset) });
  if (input.categoryId) params.set("category", input.categoryId);
  let raw: { results?: Array<Record<string, any>>; paging?: { total?: number } };
  try {
    raw = await jsonFetch<{ results?: Array<Record<string, any>>; paging?: { total?: number } }>(
      `${API}/sites/MLB/search?${params}`, { headers: { Authorization: `Bearer ${input.accessToken}` } },
    );
  } catch (error) {
    if (!(error instanceof MlApiError) || error.status !== 403 || offset > 0) throw error;
    const found = await searchViaCatalog({ accessToken: input.accessToken, query: input.query, limit }).catch(() => []);
    if (!found.length) throw error;
    const items = found.map((item) => ({
      id: item.id, title: item.title, price: item.price, currency_id: item.currencyId, permalink: item.permalink,
      thumbnail: item.thumbnail, seller: { id: item.sellerId }, shipping: { free_shipping: item.freeShipping },
    }));
    return { items, total: null, hasMore: false, source: "CATALOGO" as MarketSearchSource };
  }
  const items = (raw.results ?? []).filter(row => /^MLB\d+$/.test(String(row.id)) && typeof row.title === "string");
  const reported = raw.paging?.total;
  const total = typeof reported === "number" && Number.isInteger(reported) && reported >= 0 ? reported : null;
  return { items, total, hasMore: offset < 180 && items.length === limit && (total == null || offset + limit < total), source: "BUSCA" as MarketSearchSource };
}

export async function getItemCurrentPrice(input: {
  accessToken: string;
  itemId: string;
}) {
  const raw = await jsonFetch<{
    prices?: Array<{
      type?: string;
      amount?: number;
      conditions?: {
        context_restrictions?: string[];
        min_purchase_unit?: number;
      };
    }>;
  }>(`${API}/items/${input.itemId}/prices`, {
    headers: { Authorization: `Bearer ${input.accessToken}` },
  });

  const prices = (raw.prices ?? []).filter(
    (price) => Number(price.amount) > 0,
  );

  const consumerPrices = prices.filter((price) => {
    const restrictions = price.conditions?.context_restrictions ?? [];
    return (
      !restrictions.includes("user_type_business") &&
      (price.conditions?.min_purchase_unit ?? 1) <= 1
    );
  });

  const candidates = consumerPrices.length > 0 ? consumerPrices : prices;
  const promotion = candidates.find((price) => price.type === "promotion");
  const standard = candidates.find((price) => price.type === "standard");
  const selected = promotion ?? standard ?? candidates[0];

  return selected ? Number(selected.amount) : null;
}


export async function getSellerItemIds(input: {
  accessToken: string;
  userId: string;
  status?: string;
  limit?: number;
  offset?: number;
}) {
  const params = new URLSearchParams({
    limit: String(Math.min(Math.max(input.limit ?? 50, 1), 50)),
    offset: String(Math.max(input.offset ?? 0, 0)),
  });

  if (input.status) params.set("status", input.status);

  return jsonFetch<{
    seller_id?: string | number;
    paging?: { total?: number; offset?: number; limit?: number };
    results?: string[];
  }>(
    `${API}/users/${input.userId}/items/search?${params.toString()}`,
    { headers: { Authorization: `Bearer ${input.accessToken}` } },
  );
}

export type SellerItemDetail = {
  id: string;
  title: string;
  categoryId: string | null;
  status: string;
  listingTypeId: string | null;
  currentPrice: number;
  sellerId: string | null;
  catalogProductId: string | null;
  userProductId: string | null;
  availableQuantity: number;
  soldQuantity: number;
  dateCreated: string | null;
  permalink: string | null;
  thumbnail: string | null;
  freeShipping: boolean;
  logisticType: string | null;
  shippingMode: string | null;
  shippingPackage: ReturnType<typeof parseShippingDimensions>;
  sellerSku: string | null;
  raw: unknown;
};

/**
 * Multiget oficial. O Mercado Livre está deprecando GET /items?ids= (migração
 * pedida até 25/10/2026) em favor de GET /items/bulk?ids=, que responde
 * [{ id, status_code, body }] (sem body quando o item não existe). Usamos o
 * bulk e só caímos no legado ({ code, body }) se o bulk não existir na conta.
 * Máximo de 20 IDs por chamada. Itens que o Mercado Livre não libera para o
 * app (403/404) são omitidos do resultado e listados em `restrictedIds`.
 */
const ITEMS_MULTIGET_LIMIT = 20;

type MultigetEntry = {
  id?: string;
  code?: number;
  status_code?: number;
  body?: Record<string, any> & {
    id?: string;
    shipping?: {
      free_shipping?: boolean;
      logistic_type?: string;
      mode?: string;
      dimensions?: unknown;
    };
    attributes?: Array<{ id?: string; value_name?: string }>;
  };
};

function toSellerItemDetail(entry: MultigetEntry): SellerItemDetail | null {
  const body = entry.body;
  if (!body?.id) return null;

  const sellerSku =
    body.seller_custom_field ??
    body.attributes?.find((attribute) => attribute.id === "SELLER_SKU")
      ?.value_name ??
    null;

  return {
    id: String(body.id),
    title: String(body.title ?? body.id),
    categoryId: body.category_id ?? null,
    status: String(body.status ?? "unknown"),
    listingTypeId: body.listing_type_id ?? null,
    currentPrice: Number(body.price ?? 0),
    sellerId: body.seller_id == null ? null : String(body.seller_id),
    catalogProductId: body.catalog_product_id ?? null,
    userProductId: body.user_product_id ?? null,
    availableQuantity: Number(body.available_quantity ?? 0),
    soldQuantity: Number(body.sold_quantity ?? 0),
    dateCreated: body.date_created ?? null,
    permalink: body.permalink ?? null,
    thumbnail: body.thumbnail ?? null,
    freeShipping: Boolean(body.shipping?.free_shipping),
    logisticType: body.shipping?.logistic_type ?? null,
    shippingMode: body.shipping?.mode ?? null,
    shippingPackage: parseShippingDimensions(body.shipping?.dimensions),
    sellerSku,
    raw: entry,
  };
}

// Quando o bulk falha por indisponibilidade, usa o legado por 30 min e tenta de novo.
const bulkRetryAt = new Map<string, number>();
const BULK_RETRY_MS = 30 * 60 * 1000;

async function fetchMultigetChunk(accessToken: string, chunk: string[]) {
  const params = new URLSearchParams({ ids: chunk.join(",") });
  const init = { headers: { Authorization: `Bearer ${accessToken}` } };

  const accountKey = createHash("sha256").update(accessToken).digest("hex");
  if (Date.now() >= (bulkRetryAt.get(accountKey) ?? 0)) {
    try {
      return await jsonFetch<MultigetEntry[]>(
        `${API}/items/bulk?${params.toString()}`,
        init,
      );
    } catch (error) {
      // 400/403/404/405: bulk indisponível para esta conta/região agora.
      if (
        error instanceof MlApiError &&
        [400, 403, 404, 405].includes(error.status)
      ) {
        if (bulkRetryAt.size >= 500) {
          for (const [key, until] of bulkRetryAt) if (until <= Date.now()) bulkRetryAt.delete(key);
          if (bulkRetryAt.size >= 500) bulkRetryAt.delete(bulkRetryAt.keys().next().value!);
        }
        bulkRetryAt.set(accountKey, Date.now() + BULK_RETRY_MS);
      } else {
        throw error;
      }
    }
  }

  return jsonFetch<MultigetEntry[]>(`${API}/items?${params.toString()}`, init);
}

export async function getItemsBulkDetailed(input: {
  accessToken: string;
  itemIds: string[];
}) {
  const ids = [...new Set(input.itemIds.filter(Boolean))].slice(0, 100);
  const items: SellerItemDetail[] = [];
  const restrictedIds: string[] = [];

  for (let offset = 0; offset < ids.length; offset += ITEMS_MULTIGET_LIMIT) {
    const chunk = ids.slice(offset, offset + ITEMS_MULTIGET_LIMIT);
    const raw = await fetchMultigetChunk(input.accessToken, chunk);

    (Array.isArray(raw) ? raw : []).forEach((entry, index) => {
      const code =
        entry.status_code ?? entry.code ?? (entry.body?.id ? 200 : 404);
      const detail = code === 200 ? toSellerItemDetail(entry) : null;
      if (detail) items.push(detail);
      else restrictedIds.push(entry.id ?? entry.body?.id ?? chunk[index]);
    });
  }

  return { items, restrictedIds };
}

export async function getItemsBulk(input: {
  accessToken: string;
  itemIds: string[];
}) {
  if (input.itemIds.length === 0) return [] as SellerItemDetail[];
  return (await getItemsBulkDetailed(input)).items;
}

export async function getItemsCurrentPrices(input: {
  accessToken: string;
  itemIds: string[];
}) {
  const entries = await Promise.all(
    input.itemIds.slice(0, 50).map(async (itemId) => {
      try {
        const price = await getItemCurrentPrice({
          accessToken: input.accessToken,
          itemId,
        });
        return [itemId, price] as const;
      } catch {
        return [itemId, null] as const;
      }
    }),
  );

  return Object.fromEntries(entries) as Record<string, number | null>;
}

export async function getItemsVisitTotals(input: {
  accessToken: string;
  itemIds: string[];
}) {
  if (input.itemIds.length === 0) return {} as Record<string, number>;

  const params = new URLSearchParams({
    ids: input.itemIds.slice(0, 50).join(","),
  });

  const raw = await jsonFetch<Record<string, number>>(
    `${API}/visits/items?${params.toString()}`,
    { headers: { Authorization: `Bearer ${input.accessToken}` } },
  );

  return raw;
}

export type SellerOrderSearchResult = {
  paging?: {
    total?: number;
    offset?: number;
    limit?: number;
  };
  results?: Array<Record<string, any>>;
};

export async function getSellerOrders(input: {
  accessToken: string;
  userId: string;
  days?: number;
  limit?: number;
  offset?: number;
}) {
  const days = Math.min(Math.max(input.days ?? 30, 1), 365);
  const from = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
  const params = new URLSearchParams({
    seller: input.userId,
    limit: String(Math.min(Math.max(input.limit ?? 50, 1), 50)),
    offset: String(Math.max(input.offset ?? 0, 0)),
    "order.date_created.from": from.toISOString(),
    // Mais novos primeiro: se a conta tiver mais pedidos que o limite lido, o que fica
    // de fora são os mais antigos, nunca as vendas de hoje e de ontem.
    sort: "date_desc",
  });

  return jsonFetch<SellerOrderSearchResult>(
    `${API}/orders/search?${params.toString()}`,
    { headers: { Authorization: `Bearer ${input.accessToken}` } },
  );
}


export type CatalogProductSearchResult = {
  id: string;
  name: string;
  domainId: string | null;
  status: string | null;
  attributes: Array<{
    id: string;
    name?: string;
    valueName?: string;
  }>;
  pictures: Array<{ id?: string; url?: string }>;
  raw: unknown;
};

export async function searchCatalogProducts(input: {
  accessToken: string;
  query?: string;
  productIdentifier?: string;
  limit?: number;
}) {
  const params = new URLSearchParams({
    site_id: "MLB",
    status: "active",
    limit: String(Math.min(Math.max(input.limit ?? 10, 1), 20)),
  });

  if (input.productIdentifier) {
    params.set("product_identifier", input.productIdentifier);
  } else if (input.query) {
    params.set("q", input.query);
  } else {
    throw new Error("Informe um nome ou código de barras.");
  }

  const raw = await jsonFetch<{
    results?: Array<{
      id?: string;
      name?: string;
      domain_id?: string;
      status?: string;
      attributes?: Array<{
        id?: string;
        name?: string;
        value_name?: string;
      }>;
      pictures?: Array<{ id?: string; url?: string }>;
    }>;
  }>(`${API}/products/search?${params.toString()}`, {
    headers: { Authorization: `Bearer ${input.accessToken}` },
  });

  return (raw.results ?? [])
    .filter((item) => item.id && item.name)
    .map<CatalogProductSearchResult>((item) => ({
      id: String(item.id),
      name: String(item.name),
      domainId: item.domain_id ?? null,
      status: item.status ?? null,
      attributes: (item.attributes ?? [])
        .filter((attribute) => attribute.id)
        .map((attribute) => ({
          id: String(attribute.id),
          name: attribute.name,
          valueName: attribute.value_name,
        })),
      pictures: item.pictures ?? [],
      raw: item,
    }));
}

export async function getItemFullDetails(input: {
  accessToken: string;
  itemId: string;
}) {
  return jsonFetch<{
    id?: string;
    title?: string;
    category_id?: string;
    seller_id?: number | string;
    permalink?: string;
    attributes?: Array<{
      id?: string;
      name?: string;
      value_name?: string;
      value_struct?: {
        number?: number;
        unit?: string;
      } | null;
      values?: Array<{
        name?: string;
        struct?: {
          number?: number;
          unit?: string;
        } | null;
      }>;
    }>;
    shipping?: {
      dimensions?: string | null;
      free_shipping?: boolean;
    };
    price?: number;
    status?: string;
    thumbnail?: string;
    pictures?: Array<{ id?: string; secure_url?: string; url?: string }>;
    sale_terms?: Array<{ id?: string; value_name?: string | null }>;
    warranty?: string | null;
  }>(
    `${API}/items/${input.itemId}?include_attributes=all`,
    { headers: { Authorization: `Bearer ${input.accessToken}` } },
  );
}

export async function getTrends(input: {
  accessToken: string;
  categoryId?: string;
}) {
  const suffix = input.categoryId ? `/${input.categoryId}` : "";
  return jsonFetch<Array<{ keyword: string; url?: string }>>(
    `${API}/trends/MLB${suffix}`,
    { headers: { Authorization: `Bearer ${input.accessToken}` } },
  );
}

export async function getCategoryHighlights(input: {
  accessToken: string;
  categoryId: string;
}) {
  return jsonFetch<{
    query_data?: {
      highlight_type?: string;
      criteria?: string;
      id?: string;
    };
    content?: Array<{
      id: string;
      position: number;
      type: "ITEM" | "PRODUCT" | "USER_PRODUCT" | string;
    }>;
  }>(
    `${API}/highlights/MLB/category/${input.categoryId}`,
    { headers: { Authorization: `Bearer ${input.accessToken}` } },
  );
}


export async function getShipmentCosts(input: {
  accessToken: string;
  shipmentId: string;
}) {
  const raw = await jsonFetch<{
    gross_amount?: number;
    receiver?: {
      cost?: number;
      promoted_amount?: number;
    };
    senders?: Array<{
      id?: number | string;
      cost?: number;
      promoted_amount?: number;
    }>;
  }>(
    `${API}/shipments/${input.shipmentId}/costs`,
    {
      headers: {
        Authorization: `Bearer ${input.accessToken}`,
        "x-format-new": "true",
      },
    },
  );

  if (!raw.senders?.length || raw.senders.some((s) => s.cost == null || !Number.isFinite(Number(s.cost)))) throw new Error("Custo de frete realizado ainda indisponível.");
  const sellerCost = (raw.senders ?? []).reduce(
    (sum, sender) => sum + Number(sender.cost ?? 0),
    0,
  );

  return {
    raw,
    sellerCost,
    buyerCost: Number(raw.receiver?.cost ?? 0),
    grossAmount: Number(raw.gross_amount ?? 0),
  };
}


export async function getShipmentOrderIds(input: { accessToken: string; shipmentId: string; sellerUserId: string }) {
  const rows = await jsonFetch<Array<{ order_id?: string | number; sender_id?: string | number }>>(
    `${API}/shipments/${input.shipmentId}/items`,
    { headers: { Authorization: `Bearer ${input.accessToken}`, "x-format-new": "true" } },
  );
  if (!Array.isArray(rows) || !rows.length || rows.some((row) => row.order_id == null || (row.sender_id != null && String(row.sender_id) !== input.sellerUserId))) {
    throw new Error("Pedidos do envio ainda não disponíveis para rateio.");
  }
  return [...new Set(rows.map((row) => String(row.order_id)))];
}

export async function getOrderShipment(input: {
  accessToken: string;
  orderId: string;
}) {
  type ShipmentRecord = {
    id?: number | string;
    order_cost?: number;
    base_cost?: number;
    status?: string;
    substatus?: string | null;
  };

  const raw = await jsonFetch<ShipmentRecord | ShipmentRecord[]>(
    `${API}/orders/${input.orderId}/shipments`,
    {
      headers: {
        Authorization: `Bearer ${input.accessToken}`,
        "x-format-new": "true",
      },
    },
  );

  const shipment = Array.isArray(raw) ? raw[0] ?? null : raw;

  return {
    raw,
    shipmentId:
      shipment?.id == null ? null : String(shipment.id),
    orderCost:
      shipment?.order_cost == null
        ? null
        : Number(shipment.order_cost),
  };
}


export async function getCatalogProductDetails(input: {
  accessToken: string;
  productId: string;
}) {
  return jsonFetch<{
    id?: string;
    name?: string;
    family_name?: string;
    domain_id?: string;
    status?: string;
    children_ids?: string[];
    settings?: { listing_strategy?: string; exclusive?: boolean; content?: string };
    sold_quantity?: number;
    permalink?: string;
    pictures?: Array<{ id?: string; url?: string }>;
    attributes?: Array<{
      id?: string;
      name?: string;
      value_name?: string;
      value_struct?: {
        number?: number;
        unit?: string;
      } | null;
      values?: Array<{
        name?: string;
        struct?: {
          number?: number;
          unit?: string;
        } | null;
      }>;
    }>;
    buy_box_winner?: {
      item_id?: string;
      category_id?: string;
      seller_id?: number | string;
      price?: number;
      currency_id?: string;
      available_quantity?: number;
      sold_quantity?: number;
      shipping?: {
        free_shipping?: boolean;
        logistic_type?: string;
      };
    } | null;
  }>(
    `${API}/products/${input.productId}`,
    {
      headers: {
        Authorization: `Bearer ${input.accessToken}`,
      },
    },
  );
}


export type CatalogOffer = {
  itemId: string;
  sellerId: string | null;
  price: number;
  condition: string | null;
  freeShipping: boolean;
  logisticType: string | null;
  officialStoreId: string | null;
};

/**
 * Ofertas concorrentes de um produto de catálogo: GET /products/{id}/items
 * (documentado em "Competição de catálogo"). Serve de plano B quando
 * buy_box_winner vem vazio.
 */
export async function getCatalogProductOffers(input: {
  accessToken: string;
  productId: string;
  limit?: number;
}): Promise<CatalogOffer[]> {
  return (await getCatalogProductOffersSnapshot(input)).offers;
}

export async function getCatalogProductOffersSnapshot(input: {
  accessToken: string;
  productId: string;
  limit?: number;
}) {
  const params = new URLSearchParams({ limit: String(input.limit ?? 20) });

  const raw = await jsonFetch<any>(
    `${API}/products/${input.productId}/items?${params.toString()}`,
    { headers: { Authorization: `Bearer ${input.accessToken}` } },
  );

  const list: any[] = Array.isArray(raw) ? raw : (raw?.results ?? []);

  const offers = list
    .map((entry) => {
      const itemId = String(entry?.item_id ?? entry?.id ?? "").toUpperCase();
      return {
        itemId,
        sellerId: entry?.seller_id == null ? null : String(entry.seller_id),
        price: Number(entry?.price ?? 0),
        condition: entry?.condition ?? null,
        freeShipping: Boolean(entry?.shipping?.free_shipping),
        logisticType: entry?.shipping?.logistic_type ?? null,
        officialStoreId:
          entry?.official_store_id == null
            ? null
            : String(entry.official_store_id),
      } satisfies CatalogOffer;
    })
    .filter(
      (offer) =>
        /^MLB\d+$/.test(offer.itemId) &&
        Number.isFinite(offer.price) &&
        offer.price > 0,
    );
  const reported = raw?.paging?.total;
  return {
    offers: [...new Map(offers.map((offer) => [offer.itemId, offer])).values()],
    total:
      typeof reported === "number" &&
      Number.isInteger(reported) &&
      reported >= offers.length
        ? reported
        : null,
  };
}

export async function getItemVisitWindow(input: {
  accessToken: string;
  itemId: string;
  ending: string;
}) {
  const params = new URLSearchParams({
    last: "30",
    unit: "day",
    ending: input.ending,
  });
  const raw = await jsonFetch<any>(
    `${API}/items/${input.itemId}/visits/time_window?${params}`,
    {
      headers: { Authorization: `Bearer ${input.accessToken}` },
    },
  );
  const from = Date.parse(raw.date_from),
    to = Date.parse(raw.date_to);
  const days = (to - from) / 86400000;
  if (
    raw.item_id !== input.itemId ||
    !Number.isFinite(days) ||
    days < 1 ||
    days > 31 ||
    Math.abs(to - Date.parse(input.ending)) > 36 * 3600000 ||
    typeof raw.total_visits !== "number" ||
    !Number.isInteger(raw.total_visits) ||
    raw.total_visits < 0
  )
    throw new Error(
      "A API não retornou visitas com referência e período válidos.",
    );
  return {
    itemId: input.itemId,
    total: raw.total_visits as number,
    from: raw.date_from as string,
    to: raw.date_to as string,
    days,
    perDay: raw.total_visits / days,
  };
}


export async function getCatalogCompetition(input: {
  accessToken: string;
  itemId: string;
}) {
  return jsonFetch<{
    item_id?: string;
    current_price?: number;
    currency_id?: string;
    price_to_win?: number | null;
    status?:
      | "winning"
      | "competing"
      | "sharing_first_place"
      | "listed"
      | string;
    consistent?: boolean;
    visit_share?: string | null;
    competitors_sharing_first_place?: number | null;
    reason?: string[];
    catalog_product_id?: string | null;
    boosts?: Array<{
      id?: string;
      status?: string;
      description?: string;
    }>;
    winner?: {
      item_id?: string;
      price?: number;
      currency_id?: string;
      boosts?: Array<{
        id?: string;
        status?: string;
        description?: string;
      }>;
    } | null;
  }>(
    `${API}/items/${input.itemId}/price_to_win?siteId=MLB&version=v2`,
    {
      headers: {
        Authorization: `Bearer ${input.accessToken}`,
      },
    },
  );
}


export async function getExistingItemShippingQuote(input: {
  accessToken: string;
  userId: string;
  itemId: string;
  price: number;
  listingType: MlListingType;
  freeShipping: boolean;
}) {
  const query = new URLSearchParams({
    item_id: input.itemId,
    verbose: "true",
    item_price: String(input.price),
    listing_type_id: listingTypeId(input.listingType),
    free_shipping: input.freeShipping ? "True" : "False",
  });

  const raw = await jsonFetch<any>(
    `${API}/users/${input.userId}/shipping_options/free?${query.toString()}`,
    { headers: { Authorization: `Bearer ${input.accessToken}` } },
  );

  const coverage = raw?.coverage?.all_country;
  if (
    !coverage ||
    !["number", "string"].includes(typeof coverage.list_cost) ||
    String(coverage.list_cost).trim() === "" ||
    !Number.isFinite(Number(coverage.list_cost)) ||
    Number(coverage.list_cost) < 0 ||
    (coverage.currency_id && coverage.currency_id !== "BRL")
  ) {
    throw new Error("Mercado Livre não retornou o custo de envio do anúncio.");
  }

  return {
    raw,
    shippingCost: Number(coverage.list_cost),
    billableWeight: Number(coverage.billable_weight ?? 0),
    discountRate: Number(coverage.discount?.rate ?? 0),
    promotedAmount: Number(coverage.discount?.promoted_amount ?? 0),
  };
}


export async function getUserProductDetails(input: {
  accessToken: string;
  userProductId: string;
}) {
  return jsonFetch<{
    id?: string;
    user_id?: number | string;
    family_id?: number | string;
    family_name?: string;
    domain_id?: string;
    site_id?: string;
    attributes?: Array<{
      id?: string;
      name?: string;
      values?: Array<{ id?: string | null; name?: string | null }>;
    }>;
  }>(
    `${API}/user-products/${input.userProductId}`,
    {
      headers: {
        Authorization: `Bearer ${input.accessToken}`,
        "X-API-Version": "2",
      },
    },
  );
}

export async function getItemsByUserProduct(input: {
  accessToken: string;
  userId: string;
  userProductId: string;
}) {
  const params = new URLSearchParams({
    user_product_id: input.userProductId,
    limit: "50",
  });

  const raw = await jsonFetch<{
    results?: string[];
  }>(
    `${API}/users/${input.userId}/items/search?${params.toString()}`,
    { headers: { Authorization: `Bearer ${input.accessToken}` } },
  );

  return raw.results ?? [];
}


export type ProductAdsAdvertiser = {
  advertiserId: string;
  siteId: string;
  advertiserName: string | null;
  accountName: string | null;
};

export async function getProductAdsAdvertisers(input: {
  accessToken: string;
}) {
  const raw = await jsonFetch<{
    advertisers?: Array<{
      advertiser_id?: number | string;
      site_id?: string;
      advertiser_name?: string;
      account_name?: string;
    }>;
  }>(`${API}/advertising/advertisers?product_id=PADS`, {
    headers: {
      Authorization: `Bearer ${input.accessToken}`,
      "Content-Type": "application/json",
      "Api-Version": "1",
    },
  });

  return (raw.advertisers ?? [])
    .filter((item) => item.advertiser_id != null && item.site_id)
    .map<ProductAdsAdvertiser>((item) => ({
      advertiserId: String(item.advertiser_id),
      siteId: String(item.site_id),
      advertiserName: item.advertiser_name ?? null,
      accountName: item.account_name ?? null,
    }));
}

const PRODUCT_ADS_CAMPAIGN_METRICS = [
  "clicks",
  "prints",
  "ctr",
  "cost",
  "cpc",
  "acos",
  "organic_units_quantity",
  "organic_units_amount",
  "organic_items_quantity",
  "direct_items_quantity",
  "indirect_items_quantity",
  "advertising_items_quantity",
  "cvr",
  "roas",
  "sov",
  "direct_units_quantity",
  "indirect_units_quantity",
  "units_quantity",
  "direct_amount",
  "indirect_amount",
  "total_amount",
].join(",");

const PRODUCT_ADS_AD_GROUP_METRICS = [
  "CLICKS",
  "PRINTS",
  "COST",
  "CPC",
  "CTR",
  "DIRECT_AMOUNT",
  "INDIRECT_AMOUNT",
  "TOTAL_AMOUNT",
  "DIRECT_UNITS_QUANTITY",
  "INDIRECT_UNITS_QUANTITY",
  "UNITS_QUANTITY",
  "DIRECT_ITEMS_QUANTITY",
  "INDIRECT_ITEMS_QUANTITY",
  "ADVERTISING_ITEMS_QUANTITY",
  "ORGANIC_UNITS_QUANTITY",
  "ORGANIC_UNITS_AMOUNT",
  "ORGANIC_ITEMS_QUANTITY",
  "ACOS",
  "TACOS",
  "SOV",
  "CVR",
  "ROAS",
].join(",");

export async function getProductAdsCampaigns(input: {
  accessToken: string;
  siteId: string;
  advertiserId: string;
  dateFrom: string;
  dateTo: string;
  limit?: number;
  offset?: number;
  daily?: boolean;
}) {
  const params = new URLSearchParams({
    limit: String(Math.min(Math.max(input.limit ?? 50, 1), 50)),
    offset: String(Math.max(input.offset ?? 0, 0)),
    date_from: input.dateFrom,
    date_to: input.dateTo,
    ...(input.daily
      ? { metrics: "cost,total_amount", aggregation_type: "DAILY" }
      : { metrics: PRODUCT_ADS_CAMPAIGN_METRICS, metrics_summary: "true" }),
  });

  return jsonFetch<{
    paging?: { offset?: number; total?: number; limit?: number };
    results?: Array<Record<string, any>>;
    metrics_summary?: Record<string, number | null>;
  }>(
    `${API}/advertising/${input.siteId}/advertisers/${input.advertiserId}/product_ads/campaigns/search?${params.toString()}`,
    {
      headers: {
        Authorization: `Bearer ${input.accessToken}`,
        "api-version": "2",
      },
    },
  );
}

/** Call only after checking the campaign in the linked advertiser's campaign list. */
export async function getProductAdsCampaignDaily(input: {
  accessToken: string;
  siteId: string;
  campaignId: string;
  dateFrom: string;
  dateTo: string;
}) {
  const params = new URLSearchParams({
    date_from: input.dateFrom, date_to: input.dateTo,
    metrics: "cost,total_amount", aggregation_type: "DAILY",
  });
  return jsonFetch<unknown>(
    `${API}/advertising/${input.siteId}/product_ads/campaigns/${encodeURIComponent(input.campaignId)}?${params.toString()}`,
    { headers: { Authorization: `Bearer ${input.accessToken}`, "api-version": "2" } },
  );
}

export async function getProductAdsAdGroups(input: {
  accessToken: string;
  siteId: string;
  advertiserId: string;
  dateFrom: string;
  dateTo: string;
  limit?: number;
  itemId?: string;
  offset?: number;
}) {
  const params = new URLSearchParams({
    limit: String(Math.min(Math.max(input.limit ?? 50, 1), 800)),
    offset: String(Math.max(input.offset ?? 0, 0)),
    date_from: input.dateFrom,
    date_to: input.dateTo,
    metrics: PRODUCT_ADS_AD_GROUP_METRICS,
    metrics_summary: "true",
    sort: "desc",
    sort_by: "cost",
  });

  if (input.itemId) params.set("filters[item_ids]", input.itemId);

  return jsonFetch<{
    paging?: { offset?: number; total?: number; limit?: number };
    results?: Array<Record<string, any>>;
    metrics_summary?: Record<string, number | null>;
  }>(
    `${API}/advertising/${input.siteId}/advertisers/${input.advertiserId}/product_ads/ad_groups/search?${params.toString()}`,
    {
      headers: {
        Authorization: `Bearer ${input.accessToken}`,
        "api-version": "2",
      },
    },
  );
}


/**
 * Anúncios (itens) de um ad group com métricas próprias de cada item.
 * Necessário quando o Mercado Ads agrupa variações num ad group de família
 * (ad_group_external_id = family_id/parent_id): o gasto do grupo não é o do item.
 * GET /advertising/{site}/product_ads/ad_groups/{id}/ads
 */
export async function getProductAdsAdGroupAds(input: {
  accessToken: string;
  siteId: string;
  adGroupId: string;
  dateFrom: string;
  dateTo: string;
}) {
  const params = new URLSearchParams({
    date_from: input.dateFrom,
    date_to: input.dateTo,
    metrics: PRODUCT_ADS_AD_GROUP_METRICS,
    limit: "100",
    offset: "0",
  });
  return jsonFetch<{
    paging?: { offset?: number; total?: number; limit?: number };
    results?: Array<Record<string, any>>;
  }>(
    `${API}/advertising/${input.siteId}/product_ads/ad_groups/${encodeURIComponent(input.adGroupId)}/ads?${params.toString()}`,
    { headers: { Authorization: `Bearer ${input.accessToken}`, "api-version": "2" } },
  );
}

/* ---------- Product Ads: escrita (sempre por clique do vendedor) ----------
 * PUT /advertising/{site}/product_ads/ad_groups/{id}: status e campanha do anúncio.
 * PUT /advertising/{site}/product_ads/campaigns/{id}: orçamento e status da campanha.
 * Erros 403/404 aqui quase sempre significam que a conta não liberou gestão por API.
 */
export async function updateProductAdsAdGroup(input: {
  accessToken: string;
  siteId: string;
  adGroupId: string;
  body: { status?: "active" | "paused"; campaign_id?: number };
}) {
  return jsonFetch<Record<string, unknown>>(
    `${API}/advertising/${input.siteId}/product_ads/ad_groups/${encodeURIComponent(input.adGroupId)}`,
    {
      method: "PUT",
      headers: { Authorization: `Bearer ${input.accessToken}`, "api-version": "2", "content-type": "application/json" },
      body: JSON.stringify(input.body),
    },
  );
}

export async function updateProductAdsCampaign(input: {
  accessToken: string;
  siteId: string;
  campaignId: string;
  body: { budget?: number; status?: "active" | "paused" };
}) {
  const init = {
    method: "PUT",
    headers: { Authorization: `Bearer ${input.accessToken}`, "api-version": "2", "content-type": "application/json" },
    body: JSON.stringify(input.body),
  };
  const id = encodeURIComponent(input.campaignId);
  // Rota documentada (Global Selling) tem o prefixo /marketplace. Se ela não existir
  // para a conta (404, nada foi alterado), tenta a rota sem prefixo.
  try {
    return await jsonFetch<Record<string, unknown>>(`${API}/marketplace/advertising/${input.siteId}/product_ads/campaigns/${id}`, init);
  } catch (error) {
    if (!(error instanceof MlApiError) || error.status !== 404) throw error;
    return jsonFetch<Record<string, unknown>>(`${API}/advertising/${input.siteId}/product_ads/campaigns/${id}`, init);
  }
}

/* ---------- Sinais públicos do anúncio (Radar 2.0) ----------
 * Endpoints de leitura usados para inteligência de compra e revenda.
 * Os tipos são parciais de propósito: só o que o produto usa. A normalização
 * (e a regra "sem dado não vira zero") fica em lib/marketplaces/mercado-livre.
 */

export type MlRawPrice = {
  id?: string;
  type?: string;
  amount?: number;
  regular_amount?: number | null;
  currency_id?: string;
  conditions?: {
    context_restrictions?: string[];
    min_purchase_unit?: number;
    start_time?: string | null;
    end_time?: string | null;
  };
};

/** Todos os preços do item, inclusive faixas por quantidade e preço para CNPJ. */
export async function getItemPrices(input: { accessToken: string; itemId: string }) {
  const raw = await jsonFetch<{ prices?: MlRawPrice[] }>(
    `${API}/items/${input.itemId}/prices`,
    { headers: { Authorization: `Bearer ${input.accessToken}` } },
  );
  return raw.prices ?? [];
}

export type MlRawUser = {
  id?: number;
  nickname?: string;
  registration_date?: string;
  user_type?: string;
  permalink?: string;
  tags?: string[];
  address?: { city?: string | null; state?: string | null };
  seller_reputation?: {
    level_id?: string | null;
    power_seller_status?: string | null;
    transactions?: {
      total?: number;
      completed?: number;
      canceled?: number;
      period?: string;
      ratings?: { positive?: number; negative?: number; neutral?: number };
    };
    metrics?: {
      sales?: { period?: string; completed?: number };
      claims?: { rate?: number };
      delayed_handling_time?: { rate?: number };
      cancellations?: { rate?: number };
    };
  };
};

/** Perfil público do vendedor (reputação, cidade/UF, medalha). */
export async function getPublicUser(input: { accessToken: string; userId: string | number }) {
  return jsonFetch<MlRawUser>(`${API}/users/${input.userId}`, {
    headers: { Authorization: `Bearer ${input.accessToken}` },
  });
}

export type MlRawQuestion = {
  id?: number;
  text?: string;
  status?: string;
  date_created?: string;
  answer?: { text?: string; date_created?: string } | null;
};

/** Perguntas públicas do anúncio, mais recentes primeiro. */
export async function getItemQuestions(input: { accessToken: string; itemId: string; limit?: number }) {
  const params = new URLSearchParams({
    item: input.itemId,
    sort_fields: "date_created",
    sort_types: "DESC",
    limit: String(Math.min(Math.max(input.limit ?? 20, 1), 50)),
    api_version: "4",
  });
  return jsonFetch<{ total?: number; questions?: MlRawQuestion[] }>(
    `${API}/questions/search?${params}`,
    { headers: { Authorization: `Bearer ${input.accessToken}` } },
  );
}

/** Perguntas sem resposta de todos os anúncios do vendedor (mais antigas primeiro). */
export async function getUnansweredQuestions(input: { accessToken: string; sellerId: string; limit?: number }) {
  const params = new URLSearchParams({
    seller_id: input.sellerId,
    status: "UNANSWERED",
    sort_fields: "date_created",
    sort_types: "ASC",
    limit: String(Math.min(Math.max(input.limit ?? 20, 1), 50)),
    api_version: "4",
  });
  const raw = await jsonFetch<{ total?: number; questions?: Array<{ id?: number | string; item_id?: string; text?: string; date_created?: string; status?: string }> }>(
    `${API}/questions/search?${params}`,
    { headers: { Authorization: `Bearer ${input.accessToken}` } },
  );
  return (raw.questions ?? [])
    .filter((q) => q.id != null && q.item_id && typeof q.text === "string" && q.date_created && (q.status ?? "UNANSWERED") === "UNANSWERED")
    .map((q) => ({ id: String(q.id), itemId: String(q.item_id), text: String(q.text), dateCreated: String(q.date_created) }));
}

/** ESCRITA: publica a resposta de uma pergunta. Só chamar após confirmação do vendedor. */
export async function answerQuestion(input: { accessToken: string; questionId: string; text: string }) {
  return jsonFetch<{ id?: number; status?: string; answer?: { text?: string } }>(`${API}/answers`, {
    method: "POST",
    headers: { Authorization: `Bearer ${input.accessToken}`, "content-type": "application/json" },
    body: JSON.stringify({ question_id: Number(input.questionId), text: input.text }),
  });
}

/** Uma pergunta específica (para conferir dono e status antes de responder). */
export async function getQuestion(input: { accessToken: string; questionId: string }) {
  return jsonFetch<{ id?: number; item_id?: string; seller_id?: number; text?: string; status?: string; date_created?: string }>(
    `${API}/questions/${encodeURIComponent(input.questionId)}?api_version=4`,
    { headers: { Authorization: `Bearer ${input.accessToken}` } },
  );
}

/** ESCRITA: altera o preço do anúncio. Só chamar após confirmação do vendedor. */
export async function updateItemPrice(input: { accessToken: string; itemId: string; price: number }) {
  return jsonFetch<{ id?: string; price?: number }>(`${API}/items/${input.itemId}`, {
    method: "PUT",
    headers: { Authorization: `Bearer ${input.accessToken}`, "content-type": "application/json" },
    body: JSON.stringify({ price: input.price }),
  });
}

/** Atualiza campos editáveis do anúncio (preço, estoque, status, variações). */
export async function updateItem(input: { accessToken: string; itemId: string; body: Record<string, unknown> }) {
  return jsonFetch<{ id?: string; price?: number; available_quantity?: number; status?: string }>(`${API}/items/${input.itemId}`, {
    method: "PUT",
    headers: { Authorization: `Bearer ${input.accessToken}`, "content-type": "application/json" },
    body: JSON.stringify(input.body),
  });
}

// Central de promoções (seller-promotions, app_version=v2). Os campos variam por
// tipo de campanha, então quem chama lê tudo de forma defensiva.
export type MlRawPromotion = {
  id?: string;
  type?: string;
  status?: string;
  name?: string;
  start_date?: string;
  finish_date?: string;
  deadline_date?: string;
  benefits?: { type?: string; meli_percent?: number; seller_percent?: number } | null;
};
export type MlRawPromotionItem = {
  id?: string;
  status?: string;
  price?: number;
  original_price?: number;
  deal_price?: number;
  suggested_discounted_price?: number;
  max_discounted_price?: number;
  min_discounted_price?: number;
  meli_percentage?: number;
  seller_percentage?: number;
  offer_id?: string;
  start_date?: string;
  end_date?: string;
};

export async function getSellerPromotions(input: { accessToken: string; userId: string }) {
  const raw = await jsonFetch<{ results?: MlRawPromotion[] } | MlRawPromotion[]>(
    `${API}/seller-promotions/users/${input.userId}?app_version=v2`,
    { headers: { Authorization: `Bearer ${input.accessToken}` } },
  );
  return Array.isArray(raw) ? raw : (raw?.results ?? []);
}

export async function getPromotionItems(input: { accessToken: string; promotionId: string; promotionType: string; status?: string; limit?: number }) {
  const params = new URLSearchParams({ promotion_type: input.promotionType, app_version: "v2", limit: String(input.limit ?? 50) });
  if (input.status) params.set("status", input.status);
  const raw = await jsonFetch<{ results?: MlRawPromotionItem[] } | MlRawPromotionItem[]>(
    `${API}/seller-promotions/promotions/${encodeURIComponent(input.promotionId)}/items?${params}`,
    { headers: { Authorization: `Bearer ${input.accessToken}` } },
  );
  return Array.isArray(raw) ? raw : (raw?.results ?? []);
}

/** ESCRITA: coloca o anúncio na promoção. Corpo depende do tipo (ver lib/promotions). */
export async function joinPromotion(input: { accessToken: string; itemId: string; body: Record<string, unknown> }) {
  return jsonFetch<Record<string, unknown>>(`${API}/seller-promotions/items/${input.itemId}?app_version=v2`, {
    method: "POST",
    headers: { Authorization: `Bearer ${input.accessToken}`, "content-type": "application/json" },
    body: JSON.stringify(input.body),
  });
}

export type MlRawReviews = {
  paging?: { total?: number };
  rating_average?: number;
  rating_levels?: Record<string, number>;
  reviews?: Array<{ id?: number; title?: string; content?: string; rate?: number; date_created?: string }>;
};

/** Opiniões do produto (nota média, distribuição e textos recentes). */
export async function getItemReviews(input: { accessToken: string; itemId: string; limit?: number }) {
  const params = new URLSearchParams({ limit: String(Math.min(Math.max(input.limit ?? 10, 1), 50)) });
  return jsonFetch<MlRawReviews>(`${API}/reviews/item/${input.itemId}?${params}`, {
    headers: { Authorization: `Bearer ${input.accessToken}` },
  });
}

export type MlRawCategory = {
  id?: string;
  name?: string;
  total_items_in_this_category?: number;
  path_from_root?: Array<{ id?: string; name?: string }>;
  settings?: { catalog_domain?: string; listing_allowed?: boolean; buying_modes?: string[] };
};

export async function getCategory(input: { accessToken: string; categoryId: string }) {
  return jsonFetch<MlRawCategory>(`${API}/categories/${input.categoryId}`, {
    headers: { Authorization: `Bearer ${input.accessToken}` },
  });
}

export type MlRawCategoryAttribute = {
  id?: string;
  name?: string;
  value_type?: string;
  tags?: Record<string, boolean | undefined>;
  hint?: string;
  values?: Array<{ id?: string; name?: string }>;
};

/** Ficha técnica da categoria: quais atributos são obrigatórios para anunciar. */
export async function getCategoryAttributes(input: { accessToken: string; categoryId: string }) {
  return jsonFetch<MlRawCategoryAttribute[]>(`${API}/categories/${input.categoryId}/attributes`, {
    headers: { Authorization: `Bearer ${input.accessToken}` },
  });
}

/** Descrição em texto do anúncio. 404 quando o anúncio não tem descrição. */
export async function getItemDescription(input: { accessToken: string; itemId: string }) {
  return jsonFetch<{ plain_text?: string; text?: string }>(`${API}/items/${input.itemId}/description`, {
    headers: { Authorization: `Bearer ${input.accessToken}` },
  });
}

/** ESCRITA: troca a descrição do anúncio. Só chamar após confirmação do vendedor. */
export async function updateItemDescription(input: { accessToken: string; itemId: string; plainText: string }) {
  return jsonFetch<{ plain_text?: string }>(`${API}/items/${input.itemId}/description?api_version=2`, {
    method: "PUT",
    headers: { Authorization: `Bearer ${input.accessToken}`, "content-type": "application/json" },
    body: JSON.stringify({ plain_text: input.plainText }),
  });
}

/** Nota oficial de qualidade do anúncio (substitui o antigo /health). 404 enquanto o ML não calculou. */
export async function getItemPerformance(input: { accessToken: string; itemId: string }) {
  return jsonFetch<Record<string, unknown>>(`${API}/item/${input.itemId}/performance`, {
    headers: { Authorization: `Bearer ${input.accessToken}` },
  });
}

/** Sugestão de preço que o próprio ML calcula para o anúncio (referências de preço). */
export async function getItemPriceSuggestion(input: { accessToken: string; itemId: string }) {
  return jsonFetch<Record<string, unknown>>(`${API}/suggestions/items/${input.itemId}/details`, {
    headers: { Authorization: `Bearer ${input.accessToken}` },
  });
}

/** Experiência de compra do anúncio (nota, problemas e o que fazer), calculada pelo ML sobre 180 dias. */
export async function getItemPurchaseExperience(input: { accessToken: string; itemId: string }) {
  return jsonFetch<Record<string, unknown>>(
    `${API}/reputation/items/${encodeURIComponent(input.itemId)}/purchase_experience/integrators?locale=pt_BR`,
    { headers: { Authorization: `Bearer ${input.accessToken}` } },
  );
}

/** Visitas por dia do anúncio (até 60 dias terminando em `ending`). */
export async function getItemDailyVisits(input: { accessToken: string; itemId: string; last: number; ending: string }) {
  const params = new URLSearchParams({ last: String(Math.min(Math.max(input.last, 1), 60)), unit: "day", ending: input.ending });
  const raw = await jsonFetch<{ item_id?: string; results?: Array<{ date?: string; total?: number }> }>(
    `${API}/items/${encodeURIComponent(input.itemId)}/visits/time_window?${params}`,
    { headers: { Authorization: `Bearer ${input.accessToken}` } },
  );
  if (raw.item_id && raw.item_id !== input.itemId) throw new Error("A API devolveu visitas de outro anúncio.");
  const days = (Array.isArray(raw.results) ? raw.results : [])
    .filter((r) => typeof r.date === "string" && Number.isInteger(r.total) && (r.total as number) >= 0)
    .map((r) => ({ date: r.date as string, total: r.total as number }));
  if (!days.length) throw new Error("A API não retornou visitas por dia.");
  return days;
}

// Faturamento do Mercado Livre (só leitura). Precisa da permissão de faturas na aplicação.
export type MlBillingPeriod = {
  key?: string;
  amount?: number;
  period?: { date_from?: string; date_to?: string };
  period_status?: string;
};

export async function getBillingPeriods(input: { accessToken: string; limit?: number }) {
  const params = new URLSearchParams({ group: "ML", document_type: "BILL", offset: "0", limit: String(input.limit ?? 3) });
  return jsonFetch<{ results?: MlBillingPeriod[] }>(`${API}/billing/integration/monthly/periods?${params}`, {
    headers: { Authorization: `Bearer ${input.accessToken}` },
  });
}

export type MlBillingSummary = {
  period?: { date_from?: string; date_to?: string; key?: string };
  bill_includes?: {
    total_amount?: number;
    charges?: Array<{ label?: string; amount?: number; type?: string }>;
    bonuses?: Array<{ label?: string; amount?: number; type?: string }>;
  };
};

export async function getBillingSummary(input: { accessToken: string; key: string }) {
  const params = new URLSearchParams({ group: "ML", document_type: "BILL" });
  return jsonFetch<MlBillingSummary>(`${API}/billing/integration/periods/key/${encodeURIComponent(input.key)}/summary/details?${params}`, {
    headers: { Authorization: `Bearer ${input.accessToken}` },
  });
}

export type MlBillingDetail = {
  charge_info?: { detail_amount?: number; detail_type?: string; detail_sub_type?: string; transaction_detail?: string };
  sales_info?: Array<{ order_id?: number | string }>;
  items_info?: Array<{ order_id?: number | string }>;
  order_id?: number | string;
  details?: MlBillingDetail[];
};

/** Lançamentos da fatura, página a página (até maxPages × 1000). */
export async function getBillingDetails(input: { accessToken: string; key: string; maxPages?: number }) {
  const out: MlBillingDetail[] = [];
  let fromId = 0;
  for (let page = 0; page < (input.maxPages ?? 10); page += 1) {
    const params = new URLSearchParams({ document_type: "BILL", limit: "1000", from_id: String(fromId), sort_by: "ID", order_by: "ASC" });
    const body = await jsonFetch<{ results?: MlBillingDetail[]; last_id?: number }>(
      `${API}/billing/integration/periods/key/${encodeURIComponent(input.key)}/group/ML/details?${params}`,
      { headers: { Authorization: `Bearer ${input.accessToken}` } },
    );
    const batch = body.results ?? [];
    for (const r of batch) {
      if (r.charge_info) out.push(r);
      for (const d of r.details ?? []) if (d.charge_info) out.push({ ...d, sales_info: d.sales_info ?? r.sales_info, items_info: d.items_info ?? r.items_info, order_id: d.order_id ?? r.order_id });
    }
    if (batch.length < 1000 || typeof body.last_id !== "number") break;
    fromId = body.last_id;
  }
  return out;
}
