// Saúde da conta: lê a reputação da própria conta (GET /users/{id}) e diz,
// em linguagem simples, quanto falta para cair de cor em cada métrica.
// Puro (sem banco nem rede) para ser testável.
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
  cancellations: { name: "Cancelamentos", unit: "cancelamento", units: "cancelamentos" },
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

type RawMetric = { rate?: number | null; value?: number | null; period?: string | null } | null | undefined;

export type RawSellerReputation = {
  level_id?: string | null;
  power_seller_status?: string | null;
  real_level?: string | null;
  protection_end_date?: string | null;
  transactions?: { completed?: number; canceled?: number; total?: number; period?: string; ratings?: { positive?: number; negative?: number; neutral?: number } };
  metrics?: {
    sales?: { period?: string | null; completed?: number | null } | null;
    claims?: RawMetric;
    delayed_handling_time?: RawMetric;
    cancellations?: RawMetric;
  } | null;
};

const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const pct = (v: number) => v.toLocaleString("pt-BR", { maximumFractionDigits: 1 });

export function levelFromId(levelId: string | null | undefined): ReputationLevel | null {
  const n = Number(String(levelId ?? "").split("_")[0]);
  return n >= 1 && n <= 5 ? (n as ReputationLevel) : null;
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

function metricFrom(key: MetricKey, raw: RawMetric, salesBase: number) {
  const rate = finite(raw?.rate) ? (raw!.rate! > 1 ? raw!.rate! / 100 : raw!.rate!) : null;
  const value = finite(raw?.value) ? raw!.value! : null;
  if (rate == null && value == null) return null;
  // Reclamações e cancelamentos são sobre as vendas do período. Atrasos são
  // sobre os envios: quando o ML manda quantidade e taxa, envios = quantidade ÷ taxa.
  const base = key === "delayed" && value != null && rate != null && rate > 0 ? Math.round(value / rate) : salesBase;
  const count = value ?? Math.round((rate ?? 0) * base);
  return evaluateMetric({ key, count, base });
}

export type AccountHealth = {
  level: ReputationLevel | null;
  levelLabel: string;
  /** Cor real quando a conta está em proteção (ex.: depois de uma crise). */
  realLevel: ReputationLevel | null;
  protectedUntil: string | null;
  medal: string | null;
  period: string | null;
  sales: number;
  metrics: MetricHealth[];
  /** Métrica mais perto de cair de cor (a que pede atenção primeiro). */
  weakest: MetricHealth | null;
  headline: string;
  tone: "good" | "warn" | "risk" | "muted";
};

const MEDAL: Record<string, string> = { platinum: "MercadoLíder Platinum", gold: "MercadoLíder Gold", silver: "MercadoLíder" };

export function evaluateAccountHealth(raw: RawSellerReputation | null | undefined): AccountHealth {
  const rep = raw ?? {};
  const level = levelFromId(rep.level_id);
  const realLevel = levelFromId(rep.real_level);
  const salesBase = finite(rep.metrics?.sales?.completed) ? rep.metrics!.sales!.completed! : finite(rep.transactions?.completed) ? rep.transactions!.completed! : 0;
  const metrics = [
    metricFrom("claims", rep.metrics?.claims, salesBase),
    metricFrom("cancellations", rep.metrics?.cancellations, salesBase),
    metricFrom("delayed", rep.metrics?.delayed_handling_time, salesBase),
  ].filter((m): m is MetricHealth => m != null);
  // A mais frágil: pior cor primeiro; empate, menos folga.
  const weakest =
    [...metrics]
      .filter((m) => m.base > 0)
      .sort((a, b) => a.level - b.level || (a.headroom ?? -1) - (b.headroom ?? -1))[0] ?? null;
  const levelLabel = level ? LEVEL_LABEL[level] : "Sem cor ainda";
  let headline: string;
  let tone: AccountHealth["tone"];
  if (!level) {
    headline = "O Mercado Livre ainda não deu cor à sua reputação. Ela aparece depois das primeiras vendas concluídas.";
    tone = "muted";
  } else if (!weakest) {
    headline = `Sua reputação está ${levelLabel.toLowerCase()}.`;
    tone = level >= 4 ? "good" : level === 3 ? "warn" : "risk";
  } else if (weakest.level < level) {
    headline = `Atenção: ${weakest.name.toLowerCase()} já está em ${LEVEL_LABEL[weakest.level].toLowerCase()}, pior que a sua cor. ${weakest.message}`;
    tone = "risk";
  } else if (weakest.headroom === 0) {
    headline = `Sua reputação está ${levelLabel.toLowerCase()}, mas no limite: mais 1 ${METRIC_LABEL[weakest.key].unit} e ela começa a cair.`;
    tone = "risk";
  } else if ((weakest.headroom ?? 99) <= 2) {
    headline = `Sua reputação está ${levelLabel.toLowerCase()}, mas ${weakest.name.toLowerCase()} está perto do limite. ${weakest.message}`;
    tone = "warn";
  } else {
    headline = `Sua reputação está ${levelLabel.toLowerCase()} e com folga. Ponto mais sensível: ${weakest.name.toLowerCase()}.`;
    tone = level >= 4 ? "good" : "warn";
  }
  return {
    level,
    levelLabel,
    realLevel: realLevel && realLevel !== level ? realLevel : null,
    protectedUntil: rep.protection_end_date ?? null,
    medal: rep.power_seller_status ? MEDAL[rep.power_seller_status] ?? null : null,
    period: rep.metrics?.sales?.period ?? rep.transactions?.period ?? null,
    sales: salesBase,
    metrics,
    weakest,
    headline,
    tone,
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
  const score = finite(rep.value) && rep.value >= 0 ? rep.value : null;
  const color = typeof rep.color === "string" ? rep.color.toLowerCase() : null;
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
    pausedByReputation: r.status?.assigned_by === "reputation",
    problems,
    advice,
  };
}

/** Só os anúncios que pedem atenção: pausados pela reputação ou fora do verde. */
export function listingsAtRisk(rows: Array<ListingExperience | null>) {
  return rows
    .filter((r): r is ListingExperience => r != null)
    // A cor vem do próprio ML; o Radar não inventa um corte de nota.
    .filter((r) => r.pausedByReputation || (r.color != null && r.color !== "green"))
    .sort((a, b) => Number(b.pausedByReputation) - Number(a.pausedByReputation) || (a.score ?? 101) - (b.score ?? 101));
}
