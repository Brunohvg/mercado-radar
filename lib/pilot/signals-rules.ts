// Sinais do Piloto que vêm de fora dos pedidos: destaque no catálogo
// (price_to_win) e queda de vendas com causa provável. Puro para teste.
// Regra da casa: só alerta quando os números sustentam; o resto vira silêncio.

const round1 = (v: number) => Math.round(v * 10) / 10;
const round3 = (v: number) => Math.round(v * 1000) / 1000;

/* ---------- destaque no catálogo ---------- */

export type CatalogSignal = {
  mlItemId: string;
  /** winning · sharing_first_place · competing · listed (como o ML devolve). */
  status: string;
  priceToWin: number | null;
  currentPrice: number | null;
  winnerPrice: number | null;
  /** Vantagens que o vencedor tem e você não (frete grátis, Full…), já traduzidas. */
  missingBoosts: string[];
};

const BOOST_LABEL: Record<string, string> = {
  free_shipping: "frete grátis",
  fulfillment: "Mercado Envios Full",
  same_day_shipping: "entrega no mesmo dia",
  shipping_collect: "coleta",
  free_installments: "parcelamento sem juros",
  installments: "parcelamento sem juros",
  same_day: "entrega no mesmo dia",
};

type RawBoost = { id?: string; status?: string; description?: string };

/** Converte a resposta de /items/{id}/price_to_win no que o Piloto usa. */
export function parseCatalogCompetition(mlItemId: string, raw: {
  status?: string;
  price_to_win?: number | null;
  current_price?: number | null;
  boosts?: RawBoost[];
  winner?: { price?: number | null } | null;
} | null | undefined): CatalogSignal | null {
  if (!raw || typeof raw.status !== "string") return null;
  const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : null);
  const missingBoosts = (Array.isArray(raw.boosts) ? raw.boosts : [])
    // "boosted" = você já tem; "not_apply" = não vale para este produto.
    .filter((b) => b && b.status && b.status !== "boosted" && b.status !== "not_apply")
    .map((b) => BOOST_LABEL[String(b.id)] ?? (b.description?.trim() || null))
    .filter((v): v is string => !!v);
  return {
    mlItemId,
    status: raw.status,
    priceToWin: num(raw.price_to_win),
    currentPrice: num(raw.current_price),
    winnerPrice: num(raw.winner?.price),
    missingBoosts: [...new Set(missingBoosts)],
  };
}

/** Você está fora do destaque (perdendo a venda do catálogo para outro vendedor). */
export function isLosingBuyBox(signal: CatalogSignal) {
  return signal.status === "competing";
}

/* ---------- queda de vendas ---------- */

/** P(X ≤ k) para X ~ Poisson(λ). */
export function poissonCdf(k: number, lambda: number) {
  if (lambda <= 0) return 1;
  let term = Math.exp(-lambda);
  let sum = term;
  for (let i = 1; i <= k; i += 1) {
    term *= lambda / i;
    sum += term;
  }
  return Math.min(1, sum);
}

export const DROP_RECENT_DAYS = 7;
export const DROP_BASELINE_DAYS = 28;
/** Precisa esperar pelo menos 3 pedidos na semana para concluir alguma coisa. */
export const DROP_MIN_EXPECTED = 3;
/** Queda mínima de 30% e chance de ser só oscilação abaixo de 5%. */
export const DROP_MIN_CHANGE = 0.3;
export const DROP_MAX_P = 0.05;

export type SalesDrop = {
  observed: number;
  expected: number;
  changePercent: number;
  /** Chance de uma semana assim acontecer só por oscilação normal. */
  pValue: number;
};

/**
 * Compara os pedidos dos últimos 7 dias com o ritmo dos 28 dias anteriores.
 * Conta pedidos (não unidades): um comprador levando 10 un. é um evento só.
 */
export function detectSalesDrop(input: { recentOrders: number; baselineOrders: number; recentDays?: number; baselineDays?: number }): SalesDrop | null {
  const recentDays = input.recentDays ?? DROP_RECENT_DAYS;
  const baselineDays = input.baselineDays ?? DROP_BASELINE_DAYS;
  const expected = (input.baselineOrders * recentDays) / baselineDays;
  if (expected < DROP_MIN_EXPECTED) return null;
  const change = (input.recentOrders - expected) / expected;
  const pValue = poissonCdf(input.recentOrders, expected);
  if (change > -DROP_MIN_CHANGE || pValue >= DROP_MAX_P) return null;
  return { observed: input.recentOrders, expected: round1(expected), changePercent: Math.round(change * 100), pValue: round3(pValue) };
}

export type DropCause = "VISITS" | "CONVERSION" | "UNKNOWN";

export type DropDiagnosis = {
  cause: DropCause;
  visitsChangePercent: number | null;
  conversionBefore: number | null;
  conversionAfter: number | null;
};

/**
 * Separa exposição de oferta: se as visitas caíram junto, o problema é chegar
 * gente (posição, anúncio pago, qualidade). Se as visitas se mantiveram e a
 * conversão caiu, o problema é a oferta (preço, frete, destaque, prazo).
 */
export function diagnoseDrop(input: {
  recentOrders: number;
  baselineOrders: number;
  recentVisits: number | null;
  baselineVisits: number | null;
  recentDays?: number;
  baselineDays?: number;
}): DropDiagnosis {
  const recentDays = input.recentDays ?? DROP_RECENT_DAYS;
  const baselineDays = input.baselineDays ?? DROP_BASELINE_DAYS;
  if (input.recentVisits == null || input.baselineVisits == null || input.baselineVisits <= 0)
    return { cause: "UNKNOWN", visitsChangePercent: null, conversionBefore: null, conversionAfter: null };
  const ratio = input.recentVisits / recentDays / (input.baselineVisits / baselineDays);
  const conversionBefore = input.baselineOrders / input.baselineVisits;
  const conversionAfter = input.recentVisits > 0 ? input.recentOrders / input.recentVisits : 0;
  let cause: DropCause = "UNKNOWN";
  if (ratio <= 0.75) cause = "VISITS";
  else if (conversionAfter < conversionBefore * 0.75) cause = "CONVERSION";
  return {
    cause,
    visitsChangePercent: Math.round((ratio - 1) * 100),
    conversionBefore: round3(conversionBefore * 100),
    conversionAfter: round3(conversionAfter * 100),
  };
}

export type SalesDropSignal = SalesDrop &
  DropDiagnosis & {
    mlItemId: string;
    /** Preço médio pago nos 28 dias anteriores (para ver se o preço subiu). */
    baselineAvgPrice: number | null;
  };
