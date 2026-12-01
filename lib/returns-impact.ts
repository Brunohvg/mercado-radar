// Devoluções e reclamações por produto, a partir dos pedidos já sincronizados.
// Puro e conservador: só conta reembolso e mediação que o pedido mostra; o prejuízo
// é um piso (frete pago nas vendas devolvidas), nunca um valor inventado.

export type ReturnOrderRow = {
  mlItemId: string;
  title: string;
  quantity: number;
  unitPrice: number;
  /** Lucro realizado da linha, quando conhecido. */
  profit: number | null;
  refunded: boolean;
  /** O pedido teve mediação (reclamação) aberta. */
  claimed: boolean;
  /** Frete pago pelo vendedor na linha (rateado), quando conhecido. */
  shippingCost: number | null;
};

export type ReturnImpact = {
  mlItemId: string;
  title: string;
  units: number;
  returnedUnits: number;
  claims: number;
  returnRatePercent: number;
  refundedRevenue: number;
  /** Lucro por venda olhando só as vendas que ficaram. */
  apparentProfitPerUnit: number | null;
  /** Lucro das vendas que ficaram menos o frete perdido nas devolvidas, dividido por todas as vendas. */
  realProfitPerUnit: number | null;
  shippingLost: number;
};

const r2 = (v: number) => Math.round(v * 100) / 100;

export function returnsImpact(rows: ReturnOrderRow[], minUnits = 3): ReturnImpact[] {
  const by = new Map<string, ReturnOrderRow[]>();
  for (const r of rows) by.set(r.mlItemId, [...(by.get(r.mlItemId) ?? []), r]);
  const out: ReturnImpact[] = [];
  for (const [id, list] of by) {
    const units = list.reduce((s, r) => s + r.quantity, 0);
    const returned = list.filter((r) => r.refunded);
    const returnedUnits = returned.reduce((s, r) => s + r.quantity, 0);
    const claims = list.filter((r) => r.claimed).length;
    if (units < minUnits || (!returnedUnits && !claims)) continue;
    const kept = list.filter((r) => !r.refunded);
    const keptUnits = kept.reduce((s, r) => s + r.quantity, 0);
    const profitKnown = kept.every((r) => r.profit != null);
    const keptProfit = kept.reduce((s, r) => s + (r.profit ?? 0), 0);
    const shippingLost = returned.reduce((s, r) => s + (r.shippingCost ?? 0), 0);
    out.push({
      mlItemId: id,
      title: list[0].title,
      units,
      returnedUnits,
      claims,
      returnRatePercent: r2((returnedUnits / units) * 100),
      refundedRevenue: r2(returned.reduce((s, r) => s + r.unitPrice * r.quantity, 0)),
      apparentProfitPerUnit: profitKnown && keptUnits ? r2(keptProfit / keptUnits) : null,
      realProfitPerUnit: profitKnown && units ? r2((keptProfit - shippingLost) / units) : null,
      shippingLost: r2(shippingLost),
    });
  }
  return out.sort((a, b) => b.returnRatePercent - a.returnRatePercent || b.claims - a.claims);
}
