/** Mede, sem achismo, o que aconteceu com as vendas de um produto antes e depois de uma ação. */

export type ImpactSale = { at: Date; quantity: number; revenue: number };
export type ImpactStatus = "MEASURING" | "UP" | "DOWN" | "SAME" | "FEW_SALES";

export const IMPACT_WINDOW_DAYS = 14;
const MIN_AFTER_DAYS = 7;
const DAY = 86_400_000;

/**
 * Compara vendas por dia nos 14 dias antes da ação com os dias depois dela (até 14).
 * Só conclui com pelo menos 7 dias depois e 3 unidades somadas; variação abaixo de 15% conta como estável.
 */
export function measureImpact(input: { actionAt: Date; now: Date; sales: ImpactSale[] }) {
  const t = input.actionAt.getTime();
  const afterEnd = Math.min(input.now.getTime(), t + IMPACT_WINDOW_DAYS * DAY);
  const afterDays = Math.max(0, (afterEnd - t) / DAY);
  const before = input.sales.filter((s) => s.at.getTime() >= t - IMPACT_WINDOW_DAYS * DAY && s.at.getTime() < t);
  const after = input.sales.filter((s) => s.at.getTime() >= t && s.at.getTime() < afterEnd);
  const sum = (rows: ImpactSale[], key: "quantity" | "revenue") => rows.reduce((acc, r) => acc + r[key], 0);
  const round = (v: number) => Math.round(v * 100) / 100;
  const beforePerDay = round(sum(before, "quantity") / IMPACT_WINDOW_DAYS);
  const afterPerDay = afterDays > 0 ? round(sum(after, "quantity") / afterDays) : 0;
  const revenueBeforePerDay = round(sum(before, "revenue") / IMPACT_WINDOW_DAYS);
  const revenueAfterPerDay = afterDays > 0 ? round(sum(after, "revenue") / afterDays) : 0;
  const changePercent = beforePerDay > 0 ? Math.round(((afterPerDay - beforePerDay) / beforePerDay) * 100) : null;
  let status: ImpactStatus;
  if (afterDays < MIN_AFTER_DAYS) status = "MEASURING";
  else if (sum(before, "quantity") + sum(after, "quantity") < 3) status = "FEW_SALES";
  else if (changePercent == null) status = afterPerDay > 0 ? "UP" : "SAME";
  else if (changePercent >= 15) status = "UP";
  else if (changePercent <= -15) status = "DOWN";
  else status = "SAME";
  return {
    status,
    afterDays: Math.floor(afterDays),
    daysLeft: status === "MEASURING" ? Math.ceil(MIN_AFTER_DAYS - afterDays) : 0,
    beforePerDay,
    afterPerDay,
    revenueBeforePerDay,
    revenueAfterPerDay,
    changePercent,
  };
}
