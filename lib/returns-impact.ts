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
  /** Quem causou o cancelamento ou a devolução, quando o pedido diz. */
  cause?: ReturnCause;
};

/** buyer = comprador desistiu; shipping = problema da transportadora; seller = cancelado por você;
 *  return = devolução com reclamação depois da entrega; other = o pedido não diz. */
export type ReturnCause = "buyer" | "shipping" | "seller" | "return" | "other";

/** Lê o cancel_detail e as mediações do pedido do Mercado Livre. */
export function returnCause(raw: unknown): ReturnCause {
  const r = (raw ?? {}) as { cancel_detail?: { group?: unknown; requested_by?: unknown; code?: unknown }; mediations?: unknown };
  const d = r.cancel_detail ?? {};
  const who = [d.requested_by, d.group, d.code].map((v) => String(v ?? "").toLowerCase());
  if (who.some((v) => v.includes("seller"))) return "seller";
  if (who.some((v) => v.includes("shipping") || v.includes("shipment") || v.includes("carrier") || v.includes("delivery"))) return "shipping";
  if (Array.isArray(r.mediations) && r.mediations.length) return "return";
  if (who.some((v) => v.includes("buyer"))) return "buyer";
  return "other";
}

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
  /** Pedidos devolvidos ou cancelados por motivo. Só "seller" pode pesar na sua reputação. */
  causes: Record<ReturnCause, number>;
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
    // Cancelamento antes do envio (comprador desistiu ou transportadora) não cobra frete do vendedor.
    const shippingLost = returned
      .filter((r) => r.cause !== "buyer" && r.cause !== "shipping")
      .reduce((s, r) => s + (r.shippingCost ?? 0), 0);
    const causes: Record<ReturnCause, number> = { buyer: 0, shipping: 0, seller: 0, return: 0, other: 0 };
    for (const r of returned) causes[r.cause ?? (r.claimed ? "return" : "other")] += 1;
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
      causes,
    });
  }
  return out.sort((a, b) => b.returnRatePercent - a.returnRatePercent || b.claims - a.claims);
}
