import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getBillingDetails, getBillingPeriods, getBillingSummary, MlApiError } from "@/lib/mercado-livre";
import { pilotSession } from "@/lib/pilot/actions";
import { checkBilling, groupBillingLines, type BillingEntry } from "@/lib/billing-check";

export const dynamic = "force-dynamic";

function explain(e: unknown) {
  if (e instanceof MlApiError && (e.status === 401 || e.status === 403))
    return { status: 403, error: "O Mercado Livre não liberou a fatura para esta conta. Reconecte a conta em Integrações e confira se a aplicação tem a permissão de faturamento." };
  return { status: 502, error: "Não consegui ler a fatura do Mercado Livre agora. Tente de novo em alguns minutos." };
}

const ids = (...lists: Array<Array<{ order_id?: number | string }> | undefined>) => {
  const out = new Set<string>();
  for (const l of lists) for (const x of l ?? []) if (x.order_id != null && String(x.order_id).trim()) out.add(String(x.order_id));
  return [...out];
};

// Só leitura: o que o Mercado Livre cobrou na fatura comparado com o que o Radar calculou.
export async function GET(request: Request) {
  const asked = new URL(request.url).searchParams.get("key") ?? "";
  let s;
  try {
    s = await pilotSession();
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Sessão inválida." }, { status: 401 });
  }
  const token = s.ml.accessToken;
  try {
    const periods = ((await getBillingPeriods({ accessToken: token, limit: 4 })).results ?? []).filter((p) => typeof p.key === "string");
    if (!periods.length) return NextResponse.json({ error: "Ainda não há fatura do Mercado Livre nesta conta." }, { status: 404 });
    const chosen =
      periods.find((p) => p.key === asked) ?? periods.find((p) => String(p.period_status).toUpperCase() === "CLOSED") ?? periods[0];
    const key = chosen.key!;
    const [summary, details] = await Promise.all([getBillingSummary({ accessToken: token, key }), getBillingDetails({ accessToken: token, key })]);

    const entries: BillingEntry[] = details.map((d) => ({
      amount: Number(d.charge_info?.detail_amount ?? 0),
      type: String(d.charge_info?.detail_type ?? ""),
      subType: String(d.charge_info?.detail_sub_type ?? ""),
      label: String(d.charge_info?.transaction_detail ?? ""),
      orderIds: ids(d.sales_info, d.items_info, d.order_id == null ? undefined : [{ order_id: d.order_id }]),
    }));
    const billedIds = [...new Set(entries.flatMap((e) => e.orderIds))];
    const orders = billedIds.length
      ? await prisma.mercadoLivreOrder.findMany({
          where: { sellerUserId: s.sellerId, mlOrderId: { in: billedIds } },
          select: { mlOrderId: true, marketplaceFeeTotal: true, shippingCost: true, profit: true },
        })
      : [];
    const check = checkBilling(
      entries,
      orders.map((o) => ({
        mlOrderId: o.mlOrderId,
        fee: o.marketplaceFeeTotal == null ? null : Number(o.marketplaceFeeTotal),
        shipping: o.shippingCost == null ? null : Number(o.shippingCost),
        profit: o.profit == null ? null : Number(o.profit),
      })),
    );
    const groups = groupBillingLines(
      [
        ...(summary.bill_includes?.charges ?? []).map((c) => ({ label: String(c.label ?? ""), type: String(c.type ?? ""), amount: Number(c.amount ?? 0) })),
        ...(summary.bill_includes?.bonuses ?? []).map((c) => ({ label: String(c.label ?? ""), type: String(c.type ?? ""), amount: -Math.abs(Number(c.amount ?? 0)) })),
      ].filter((l) => Number.isFinite(l.amount) && l.amount !== 0),
    );
    return NextResponse.json(
      {
        key,
        status: String(chosen.period_status ?? "").toUpperCase() || null,
        dateFrom: chosen.period?.date_from ?? summary.period?.date_from ?? null,
        dateTo: chosen.period?.date_to ?? summary.period?.date_to ?? null,
        total: Number(summary.bill_includes?.total_amount ?? chosen.amount ?? 0),
        groups,
        periods: periods.map((p) => ({ key: p.key, status: String(p.period_status ?? "").toUpperCase() })),
        check,
      },
      { headers: { "cache-control": "private, max-age=900" } },
    );
  } catch (e) {
    const { status, error } = explain(e);
    return NextResponse.json({ error }, { status });
  }
}
