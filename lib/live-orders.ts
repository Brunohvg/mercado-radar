/** Regras puras do acompanhamento de vendas: dia de São Paulo, resumo e nomes simples de status. */

const SP_OFFSET_MS = 3 * 3_600_000; // Brasil sem horário de verão desde 2019: UTC-3.
const DAY = 86_400_000;

/** Início do dia (meia-noite em São Paulo) que contém `now`, em UTC. */
export function startOfSaoPauloDay(now: Date) {
  const local = now.getTime() - SP_OFFSET_MS;
  return new Date(Math.floor(local / DAY) * DAY + SP_OFFSET_MS);
}

export type LiveOrder = { dateCreated: Date; status: string; total: number; profit: number | null; units: number };

const counted = (o: LiveOrder) => o.status === "paid";

/** Hoje até agora, comparado com a média por dia dos 7 dias anteriores no mesmo horário. */
export function todaySummary(orders: LiveOrder[], now: Date) {
  const start = startOfSaoPauloDay(now);
  const elapsed = now.getTime() - start.getTime();
  const today = orders.filter((o) => counted(o) && o.dateCreated >= start && o.dateCreated <= now);
  const sameHour = [1, 2, 3, 4, 5, 6, 7].map((d) => {
    const from = start.getTime() - d * DAY;
    return orders.filter((o) => counted(o) && o.dateCreated.getTime() >= from && o.dateCreated.getTime() <= from + elapsed);
  });
  const round = (v: number) => Math.round(v * 100) / 100;
  const avgOrders = round(sameHour.reduce((s, list) => s + list.length, 0) / 7);
  const avgRevenue = round(sameHour.reduce((s, list) => s + list.reduce((a, o) => a + o.total, 0), 0) / 7);
  const withProfit = today.filter((o) => o.profit != null);
  return {
    orders: today.length,
    units: today.reduce((s, o) => s + o.units, 0),
    revenue: round(today.reduce((s, o) => s + o.total, 0)),
    profit: withProfit.length ? round(withProfit.reduce((s, o) => s + o.profit!, 0)) : null,
    profitOrders: withProfit.length,
    usualOrdersByNow: avgOrders,
    usualRevenueByNow: avgRevenue,
  };
}

const ORDER_STATUS: Record<string, string> = {
  paid: "Pago",
  confirmed: "Confirmado",
  payment_required: "Aguardando pagamento",
  payment_in_process: "Pagamento em análise",
  partially_paid: "Pago em parte",
  cancelled: "Cancelado",
  invalid: "Inválido",
};
const SHIPMENT_STATUS: Record<string, string> = {
  pending: "Aguardando",
  handling: "Preparando",
  ready_to_ship: "Pronto para enviar",
  shipped: "A caminho",
  delivered: "Entregue",
  not_delivered: "Não entregue",
  cancelled: "Envio cancelado",
};

export const orderStatusLabel = (s: string) => ORDER_STATUS[s] ?? s;
export const shipmentStatusLabel = (s: string | null | undefined) => (s ? SHIPMENT_STATUS[s] ?? s : null);
