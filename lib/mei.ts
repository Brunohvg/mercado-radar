// Medidor do limite do MEI a partir das vendas importadas.
// Valores conferidos em gov.br/memp/pt-br/teto-do-mei (modificado em 16/09/2026):
// teto de R$ 81 mil por ano, R$ 6.750 por mês de atividade no ano de abertura, tolerância de 20%.
// O aumento para R$ 110 mil (PLP 186/2026) ainda é proposta; troque aqui quando virar lei.

export const MEI_ANNUAL_LIMIT = 81_000;
export const MEI_MONTHLY_LIMIT = 6_750;
export const MEI_TOLERANCE = 0.2;
export const MEI_SOURCE = "https://www.gov.br/memp/pt-br/teto-do-mei";

export type MeiInput = {
  now: Date;
  /** Vendas (pedidos pagos, sem devolução) no ano, desde coveredFrom. */
  yearRevenue: number;
  monthRevenue: number;
  /** Desde quando há pedidos importados neste ano (1º de janeiro se o ano todo). */
  coveredFrom: Date;
};

export type MeiMeter = {
  limit: number;
  /** Soma real dos pedidos importados deste ano. */
  importedRevenue: number;
  /** Ano até hoje: real com o ano todo importado; senão, estimado pelo ritmo. */
  yearRevenue: number;
  monthRevenue: number;
  usedPercent: number;
  remaining: number;
  /** Média por mês no período importado deste ano. */
  monthlyAverage: number;
  /** Projeção do ano no ritmo atual. */
  projectedYear: number;
  /** Mês (0–11) em que o ritmo atual passaria do teto, ou null se não passa neste ano. */
  crossesInMonth: number | null;
  status: "ok" | "attention" | "over" | "excess";
  fullYear: boolean;
  coveredFrom: string;
  /** Se abrir o MEI neste mês, o teto proporcional até 31/12. */
  openingNowLimit: number;
  monthlyLimit: number;
};

const DAY = 86_400_000;
const r2 = (v: number) => Math.round(v * 100) / 100;

export function meiMeter(input: MeiInput): MeiMeter {
  const y = input.now.getFullYear();
  const jan1 = new Date(y, 0, 1);
  const from = input.coveredFrom > jan1 ? input.coveredFrom : jan1;
  const fullYear = from.getTime() <= jan1.getTime() + DAY;
  const daysCovered = Math.max(1, (input.now.getTime() - from.getTime()) / DAY);
  const daily = input.yearRevenue / daysCovered;
  const yearEnd = new Date(y + 1, 0, 1);
  const daysLeft = Math.max(0, (yearEnd.getTime() - input.now.getTime()) / DAY);
  // Sem o ano todo importado, projeta pelo ritmo do período que há.
  const knownYear = fullYear ? input.yearRevenue : daily * ((input.now.getTime() - jan1.getTime()) / DAY);
  const projectedYear = knownYear + daily * daysLeft;
  let crossesInMonth: number | null = null;
  if (knownYear < MEI_ANNUAL_LIMIT && daily > 0) {
    const at = new Date(input.now.getTime() + ((MEI_ANNUAL_LIMIT - knownYear) / daily) * DAY);
    if (at < yearEnd) crossesInMonth = at.getMonth();
  }
  const used = knownYear / MEI_ANNUAL_LIMIT;
  const measured = used > 1 + MEI_TOLERANCE ? "excess" : used > 1 ? "over" : used >= 0.8 || crossesInMonth != null ? "attention" : "ok";
  // Sem o ano todo importado, a estimativa só acende atenção; "passou do teto" só com números reais.
  const status = !fullYear && measured !== "ok" ? "attention" : measured;
  const monthsLeft = 12 - input.now.getMonth();
  return {
    limit: MEI_ANNUAL_LIMIT,
    importedRevenue: r2(input.yearRevenue),
    yearRevenue: r2(knownYear),
    monthRevenue: r2(input.monthRevenue),
    usedPercent: r2(used * 100),
    remaining: r2(Math.max(0, MEI_ANNUAL_LIMIT - knownYear)),
    monthlyAverage: r2(daily * 30.4),
    projectedYear: r2(projectedYear),
    crossesInMonth,
    status,
    fullYear,
    coveredFrom: from.toISOString().slice(0, 10),
    openingNowLimit: MEI_MONTHLY_LIMIT * monthsLeft,
    monthlyLimit: MEI_MONTHLY_LIMIT,
  };
}
