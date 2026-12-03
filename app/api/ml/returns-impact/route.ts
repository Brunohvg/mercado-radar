import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getMlSession } from "@/lib/mercado-livre";
import { resolvePeriod } from "@/lib/period";
import { returnCause, returnsImpact, type ReturnOrderRow } from "@/lib/returns-impact";

export const dynamic = "force-dynamic";

const num = (v: unknown) => (v == null ? null : Number(v));

function hasClaim(raw: unknown) {
  const m = (raw as { mediations?: unknown } | null)?.mediations;
  return Array.isArray(m) && m.length > 0;
}

// Só leitura: devoluções e reclamações por produto, a partir dos pedidos já importados.
export async function GET(request: Request) {
  const period = resolvePeriod(new URL(request.url).searchParams, new Date(), 90);
  const days = period.syncDays;
  let session;
  try {
    session = await getMlSession();
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Conecte o Mercado Livre." }, { status: 401 });
  }
  const orders = await prisma.mercadoLivreOrder.findMany({
    where: { sellerUserId: session.account.mercadoLivreUserId, dateCreated: { gte: period.from, lt: period.to }, OR: [{ status: "paid" }, { refundDetected: true }] },
    select: { refundDetected: true, shippingCost: true, raw: true, items: { select: { mlItemId: true, title: true, quantity: true, unitPrice: true, profit: true } } },
  });
  const rows: ReturnOrderRow[] = [];
  for (const o of orders) {
    const claimed = hasClaim(o.raw);
    const cause = o.refundDetected ? returnCause(o.raw) : undefined;
    const total = o.items.reduce((s, i) => s + Number(i.unitPrice) * i.quantity, 0);
    const shipping = num(o.shippingCost);
    for (const i of o.items) {
      const share = total > 0 ? (Number(i.unitPrice) * i.quantity) / total : 1 / o.items.length;
      rows.push({
        mlItemId: i.mlItemId,
        title: i.title,
        quantity: i.quantity,
        unitPrice: Number(i.unitPrice),
        profit: num(i.profit),
        refunded: o.refundDetected,
        claimed,
        cause,
        shippingCost: shipping == null ? null : Math.round(shipping * share * 100) / 100,
      });
    }
  }
  return NextResponse.json(
    { days, period: { key: period.key, label: period.label }, ordersRead: orders.length, products: returnsImpact(rows).slice(0, 12) },
    { headers: { "cache-control": "private, max-age=300" } },
  );
}
