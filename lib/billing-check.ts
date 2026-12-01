// Confere o que o Radar calculou com o que o Mercado Livre cobrou de fato na fatura.
// Puro: recebe os lançamentos da fatura e os pedidos do Radar e diz, pedido a pedido,
// quanto a tarifa de venda e o frete cobrados diferem do que o Radar estimou.

export type BillingEntry = {
  amount: number;
  /** CHARGE ou BONUS (devolução de cobrança). */
  type: string;
  subType: string;
  label: string;
  orderIds: string[];
};

export type BillingKind = "saleFee" | "shipping" | "ads" | "other";

export type RadarOrder = { mlOrderId: string; fee: number | null; shipping: number | null; profit: number | null };

export type OrderGap = { mlOrderId: string; radarCost: number; billedCost: number; gap: number };

export type BillingCheck = {
  totals: Record<BillingKind, number>;
  bonuses: number;
  ordersBilled: number;
  ordersMatched: number;
  radarFee: number;
  billedFee: number;
  radarShipping: number;
  billedShipping: number;
  /** Positivo: o ML cobrou mais do que o Radar contava (lucro real menor). */
  difference: number;
  radarProfit: number | null;
  realProfit: number | null;
  biggestGaps: OrderGap[];
};

const r2 = (v: number) => Math.round(v * 100) / 100;
const norm = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

export const isBonus = (type: string) => /^BONUS/i.test(type);

/** Mesma leitura dos tipos usada pelo próprio ML na fatura (CV = venda, CXD = envios, PADS = publicidade). */
export function billingKind(subType: string, label: string): BillingKind {
  const t = subType.toUpperCase();
  const l = norm(label);
  if (t === "PADS" || /publicidade|product ads/.test(l)) return "ads";
  if (/^(CXDED|CDSDB|BXDED|BDSDB)$/.test(t) || /tarifa de devolucao/.test(l)) return "other";
  if (t.startsWith("CV") || t.startsWith("BV") || t === "COM" || /tarifa de venda|cargo por venda|custo por vender|comiss/.test(l)) return "saleFee";
  if (/^(CXD|BXD|CFFE|CFFI|BFFE|BFFI|SHP)$/.test(t) || /frete|envio|mercado envios/.test(l)) return "shipping";
  return "other";
}

export function checkBilling(entries: BillingEntry[], orders: RadarOrder[], gapsShown = 5): BillingCheck {
  const totals: Record<BillingKind, number> = { saleFee: 0, shipping: 0, ads: 0, other: 0 };
  let bonuses = 0;
  const perOrder = new Map<string, { fee: number; shipping: number }>();
  for (const e of entries) {
    if (!Number.isFinite(e.amount) || e.amount === 0) continue;
    const kind = billingKind(e.subType, e.label);
    const signed = isBonus(e.type) ? -Math.abs(e.amount) : Math.abs(e.amount);
    totals[kind] += signed;
    if (signed < 0) bonuses += -signed;
    // Só atribui ao pedido quando o lançamento é de um pedido só, para não contar duas vezes.
    if ((kind === "saleFee" || kind === "shipping") && e.orderIds.length === 1) {
      const cur = perOrder.get(e.orderIds[0]) ?? { fee: 0, shipping: 0 };
      if (kind === "saleFee") cur.fee += signed;
      else cur.shipping += signed;
      perOrder.set(e.orderIds[0], cur);
    }
  }

  let radarFee = 0, billedFee = 0, radarShipping = 0, billedShipping = 0, radarProfit = 0, matched = 0;
  let profitKnown = true;
  const gaps: OrderGap[] = [];
  for (const o of orders) {
    const billed = perOrder.get(o.mlOrderId);
    if (!billed || o.fee == null) continue;
    matched += 1;
    const rs = o.shipping ?? 0;
    radarFee += o.fee;
    billedFee += billed.fee;
    radarShipping += rs;
    billedShipping += billed.shipping;
    if (o.profit == null) profitKnown = false;
    else radarProfit += o.profit;
    const gap = billed.fee + billed.shipping - (o.fee + rs);
    if (Math.abs(gap) >= 0.5) gaps.push({ mlOrderId: o.mlOrderId, radarCost: r2(o.fee + rs), billedCost: r2(billed.fee + billed.shipping), gap: r2(gap) });
  }
  const difference = r2(billedFee + billedShipping - (radarFee + radarShipping));
  return {
    totals: { saleFee: r2(totals.saleFee), shipping: r2(totals.shipping), ads: r2(totals.ads), other: r2(totals.other) },
    bonuses: r2(bonuses),
    ordersBilled: perOrder.size,
    ordersMatched: matched,
    radarFee: r2(radarFee),
    billedFee: r2(billedFee),
    radarShipping: r2(radarShipping),
    billedShipping: r2(billedShipping),
    difference,
    radarProfit: matched && profitKnown ? r2(radarProfit) : null,
    realProfit: matched && profitKnown ? r2(radarProfit - difference) : null,
    biggestGaps: gaps.sort((a, b) => Math.abs(b.gap) - Math.abs(a.gap)).slice(0, gapsShown),
  };
}
