// Saúde da conta: exibe exclusivamente a cor e as taxas recebidas em /users/{id}.
// O simulador de limites é separado: o perfil oficial não expõe os denominadores
// ajustados por elegibilidade que permitiriam prever a próxima mudança de cor.
//
// Limites do Mercado Livre Brasil (documentação oficial "Reputação de
// vendedores", tabela MLB). Cada lista vai do verde ao laranja: até o 1º valor
// o vendedor fica verde; até o 2º, verde-claro; até o 3º, amarelo; até o 4º,
// laranja; acima disso, vermelho. Valores em %.
export const MLB_REPUTATION_LIMITS = {
  claims: [1, 2, 4.5, 8],
  cancellations: [0.5, 1.5, 3.5, 4],
  delayed: [6, 10, 18, 22],
} as const;

/** Reclamações só pesam a partir de 3; atrasos, só com 10 envios ou mais. */
const MIN_COUNT = { claims: 3, cancellations: 1, delayed: 1 } as const;
const MIN_BASE = { claims: 1, cancellations: 1, delayed: 10 } as const;

export type MetricKey = keyof typeof MLB_REPUTATION_LIMITS;
/** 5 verde · 4 verde-claro · 3 amarelo · 2 laranja · 1 vermelho (mesma escala do level_id do ML). */
export type ReputationLevel = 1 | 2 | 3 | 4 | 5;

export const LEVEL_LABEL: Record<ReputationLevel, string> = {
  5: "Verde",
  4: "Verde-claro",
  3: "Amarelo",
  2: "Laranja",
  1: "Vermelho",
};

const METRIC_LABEL: Record<MetricKey, { name: string; unit: string; units: string }> = {
  claims: { name: "Reclamações", unit: "reclamação", units: "reclamações" },
  cancellations: { name: "Cancelamentos pelo vendedor", unit: "cancelamento", units: "cancelamentos" },
  delayed: { name: "Envios atrasados", unit: "envio atrasado", units: "envios atrasados" },
};

export type MetricHealth = {
  key: MetricKey;
  name: string;
  /** Quantidade no período (do ML, ou taxa × base quando o ML só manda a taxa). */
  count: number;
  /** Vendas (ou envios) usadas como base da taxa. */
  base: number;
  ratePercent: number;
  level: ReputationLevel;
  /** Ainda não pesa na reputação (abaixo do mínimo de casos ou de envios). */
  counting: boolean;
  /** Limite da faixa atual, em %. Null quando já está no vermelho. */
  limitPercent: number | null;
  /** Quantos casos a mais cabem antes de sair da faixa atual, mantendo o mesmo volume. */
  headroom: number | null;
  message: string;
};

const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const pct = (v: number) => v.toLocaleString("pt-BR", { maximumFractionDigits: 1 });

const OFFICIAL_LEVELS: Record<string, ReputationLevel> = {
  "1": 1, "1_red": 1, red: 1, "2": 2, "2_orange": 2, orange: 2,
  "3": 3, "3_yellow": 3, yellow: 3, "4": 4, "4_light_green": 4, light_green: 4,
  "5": 5, "5_green": 5, green: 5,
};
export function levelFromId(levelId: unknown): ReputationLevel | null {
  if (typeof levelId !== "string" && typeof levelId !== "number") return null;
  const key = String(levelId).trim().toLowerCase().replace(/[ -]+/g, "_");
  return Object.hasOwn(OFFICIAL_LEVELS, key) ? OFFICIAL_LEVELS[key] : null;
}

/** Cor de uma métrica e quantos casos ainda cabem na faixa atual. */
export function evaluateMetric(input: { key: MetricKey; count: number; base: number }): MetricHealth {
  const { key } = input;
  const limits = MLB_REPUTATION_LIMITS[key];
  const label = METRIC_LABEL[key];
  const count = Math.max(0, Math.round(input.count));
  const base = Math.max(0, Math.round(input.base));
  const ratePercent = base > 0 ? (count / base) * 100 : 0;
  const counting = count >= MIN_COUNT[key] && base >= MIN_BASE[key];
  let index = limits.findIndex((limit) => ratePercent <= limit + 1e-9);
  if (!counting) index = 0;
  const level = (index === -1 ? 1 : 5 - index) as ReputationLevel;
  const limitPercent = index === -1 ? null : limits[index];
  let headroom: number | null = null;
  if (limitPercent != null && base > 0) {
    const allowed = Math.floor((limitPercent / 100) * base + 1e-9);
    headroom = Math.max(0, Math.max(allowed, MIN_COUNT[key] - 1) - count);
  }
  let message: string;
  if (base === 0) message = "Sem vendas no período para medir.";
  else if (level === 1) message = `${pct(ratePercent)}% está acima do limite do laranja (${pct(limits[3])}%).`;
  else if (headroom === 0)
    message = `No limite: mais 1 ${label.unit} e você sai do ${LEVEL_LABEL[level].toLowerCase()} nesta métrica.`;
  else
    message = `Cabem mais ${headroom} ${headroom === 1 ? label.unit : label.units} antes de sair do ${LEVEL_LABEL[level].toLowerCase()} (limite ${pct(limitPercent!)}%).`;
  if (!counting && base > 0 && key === "claims" && count < MIN_COUNT.claims)
    message += " Reclamações só passam a pesar a partir de 3.";
  return { key, name: label.name, count, base, ratePercent: Math.round(ratePercent * 100) / 100, level, counting, limitPercent, headroom, message };
}

function record(raw: unknown): Record<string, unknown> | null {
  return raw && typeof raw === "object" && !Array.isArray(raw)
    ? raw as Record<string, unknown> : null;
}

function officialNumber(raw: unknown) {
  if (finite(raw)) return raw;
  // Older JSON integrations occasionally serialize the same numbers as strings.
  if (typeof raw === "string" && /^\d+(?:\.\d+)?(?:[eE][-+]?\d+)?$/.test(raw.trim())) {
    const n = Number(raw);
    if (Number.isFinite(n)) return n;
  }
  return null;
}
function officialCount(raw: unknown) {
  const n = officialNumber(raw);
  return n !== null && n >= 0 && Number.isSafeInteger(n) ? n : null;
}

/** The seller-reputation API returns ratios, not integers on a 0–100 scale. */
function officialPercent(raw: unknown) {
  const n = officialNumber(raw);
  if (n === null || n < 0 || n > 1) return null;
  return n === 1 ? 100 : Math.min(Number((n * 100).toPrecision(15)), 99.99999999999999);
}

function officialPeriod(raw: unknown) {
  if (typeof raw !== "string") return null;
  const text = raw.trim().toLowerCase();
  const match = /^(\d{1,4})[ _-]*(?:days?|dias?)$/.exec(text);
  if (match && Number(match[1]) > 0) return Number(match[1]) + " days";
  return ["historic", "historical", "histórico"].includes(text) ? "historic" : null;
}

export function reputationPeriodLabel(raw: unknown) {
  const p = officialPeriod(raw);
  return p === "historic" ? "Histórico" : p ? "Últimos " + p.replace(" days", " dias") : null;
}

export function formatReputationPercent(value: number) {
  // Do not round a non-perfect result up to "100%" or a nonzero issue down to "0%".
  const display = value.toLocaleString("pt-BR", { maximumFractionDigits: 4 });
  if (display === "100" && value < 100) return "> 99,9999%";
  if (display === "0" && value > 0) return "< 0,0001%";
  return display + "%";
}

export type OfficialQualityMetric = {
  key: MetricKey;
  name: string;
  count: number | null;
  ratePercent: number | null;
  period: string | null;
};

function metricFrom(key: MetricKey, input: unknown): OfficialQualityMetric | null {
  const raw = record(input);
  const count = officialCount(raw?.value);
  const ratePercent = officialPercent(raw?.rate);
  if (count === null && ratePercent === null) return null;
  return { key, name: METRIC_LABEL[key].name, count, ratePercent, period: officialPeriod(raw?.period) };
}

export const QUALITY_METRICS = [
  { key: "claims", name: METRIC_LABEL.claims.name },
  { key: "cancellations", name: METRIC_LABEL.cancellations.name },
  { key: "delayed", name: METRIC_LABEL.delayed.name },
] as const;

export type AccountHealth = {
  level: ReputationLevel | null;
  levelLabel: string;
  colorState: "REPORTED" | "NO_COLOR" | "UNAVAILABLE";
  realLevel: ReputationLevel | null;
  protectedUntil: string | null;
  medal: string | null;
  period: string | null;
  sales: number | null;
  ratings: {
    positivePercent: number | null;
    neutralPercent: number | null;
    negativePercent: number | null;
    period: string | null;
  };
  metrics: OfficialQualityMetric[];
  /** Preservado para consumidores antigos. O perfil não prova folga oficial. */
  weakest: null;
  headline: string;
  tone: "good" | "warn" | "risk" | "muted";
};

const MEDAL: Record<string, string> = { platinum: "MercadoLíder Platinum", gold: "MercadoLíder Gold", silver: "MercadoLíder" };

export function evaluateAccountHealth(raw: unknown): AccountHealth {
  const rep = record(raw);
  const transactions = record(rep?.transactions);
  const txRatings = record(transactions?.ratings);
  let positivePercent = officialPercent(txRatings?.positive);
  let negativePercent = officialPercent(txRatings?.negative);
  let neutralPercent = officialPercent(txRatings?.neutral);
  // O Mercado Livre envia três zeros em perfis sem avaliações. Isso não
  // equivale a receber 0% de avaliações positivas de uma amostra existente.
  const observedRatings = [positivePercent, negativePercent, neutralPercent];
  const summed = observedRatings.reduce<number>((sum, v) => sum + (v ?? 0), 0);
  if (summed === 0 || summed > 101.5 || (observedRatings.every((v) => v !== null) && summed < 98.5)) {
    positivePercent = negativePercent = neutralPercent = null;
  }
  const source = record(rep?.metrics);
  const sales = record(source?.sales);
  const metrics = [
    metricFrom("claims", source?.claims),
    metricFrom("cancellations", source?.cancellations),
    metricFrom("delayed", source?.delayed_handling_time),
  ].filter((m): m is OfficialQualityMetric => m != null);
  const level = levelFromId(rep?.level_id);
  const colorState = level ? "REPORTED" : rep?.level_id === null ? "NO_COLOR" : "UNAVAILABLE";
  const realLevel = levelFromId(rep?.real_level);
  const protectionDate = typeof rep?.protection_end_date === "string" ? new Date(rep.protection_end_date) : null;
  const powerSeller = typeof rep?.power_seller_status === "string" ? rep.power_seller_status.trim().toLowerCase() : "";
  const levelLabel = level ? LEVEL_LABEL[level] : colorState === "NO_COLOR" ? "Sem cor ainda" : "Não informada";
  const headline = level
    ? `Sua reputação está ${levelLabel.toLowerCase()} no Mercado Livre.`
    : colorState === "NO_COLOR"
      ? "O Mercado Livre informou que sua conta ainda está sem cor no termômetro."
      : "O Mercado Livre não devolveu a cor da sua reputação nesta consulta.";
  const tone = level == null ? "muted" : level >= 4 ? "good" : level === 3 ? "warn" : "risk";
  return {
    level, levelLabel, colorState, realLevel: realLevel !== level ? realLevel : null,
    protectedUntil: protectionDate && Number.isFinite(protectionDate.getTime()) ? protectionDate.toISOString() : null,
    medal: Object.hasOwn(MEDAL, powerSeller) ? MEDAL[powerSeller] : null,
    period: officialPeriod(sales?.period),
    sales: officialCount(sales?.completed),
    ratings: { positivePercent, neutralPercent, negativePercent, period: officialPeriod(transactions?.period) },
    metrics, weakest: null, headline, tone,
  };
}

/* ---------- experiência de compra por anúncio ---------- */

export type ListingExperience = {
  mlItemId: string;
  score: number | null;
  color: string | null;
  label: string | null;
  /** O ML já pausou o anúncio por experiência de compra ruim. */
  pausedByReputation: boolean;
  problems: number | null;
  advice: string | null;
};

/** Lê /reputation/items/{id}/purchase_experience/integrators de forma defensiva. */
export function parseListingExperience(mlItemId: string, raw: unknown): ListingExperience | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, any>;
  const rep = r.reputation ?? {};
  const value = officialNumber(rep.value);
  const score = value !== null && value >= 0 && value <= 100 ? value : null;
  const color = typeof rep.color === "string" ? rep.color.trim().toLowerCase() : null;
  const pausedByReputation = r.status?.assigned_by === "reputation" && r.status?.id === "paused";
  if (!pausedByReputation && score === null && !["green", "yellow", "orange", "red"].includes(color ?? "")) return null;
  const problemsRaw = r.metrics_details?.problems;
  const list = Array.isArray(problemsRaw) ? problemsRaw : problemsRaw ? [problemsRaw] : [];
  let problems: number | null = null;
  let advice: string | null = null;
  for (const p of list) {
    const q = typeof p?.quantity === "number" ? p.quantity : Number.parseInt(String(p?.quantity ?? ""), 10);
    if (Number.isFinite(q)) problems = (problems ?? 0) + q;
    const remedy = p?.remedy?.text ?? p?.level_two?.remedy?.text ?? null;
    if (!advice && typeof remedy === "string" && remedy.trim()) advice = remedy.trim();
  }
  if (!advice && Array.isArray(r.actions)) {
    const a = r.actions.find((x: any) => typeof x?.text === "string" && x.text.trim());
    if (a) advice = a.text.trim();
  }
  return {
    mlItemId,
    score,
    color,
    label: typeof rep.text === "string" ? rep.text : null,
    pausedByReputation,
    problems,
    advice,
  };
}

/** Cinza, código desconhecido e ausência de cor não significam alerta. */
export function listingsAtRisk(rows: Array<ListingExperience | null>) {
  return rows
    .filter((r): r is ListingExperience => r != null)
    // A cor vem do próprio ML; o Radar não inventa um corte de nota.
    .filter((r) => r.pausedByReputation || ["yellow", "orange", "red"].includes(r.color ?? ""))
    .sort((a, b) => Number(b.pausedByReputation) - Number(a.pausedByReputation) || (a.score ?? 101) - (b.score ?? 101));
}
