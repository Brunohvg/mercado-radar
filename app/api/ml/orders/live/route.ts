import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getMlSession, getOrderShipment } from "@/lib/mercado-livre";
import { syncMercadoLivreOrders } from "@/lib/ml-sync";
import { orderStatusLabel, shipmentStatusLabel, startOfSaoPauloDay, todaySummary } from "@/lib/live-orders";

export const dynamic = "force-dynamic";

/**
 * Acompanhamento de vendas: pedidos de hoje e dos últimos dias, com status do envio.
 * refresh=1 busca no Mercado Livre os pedidos dos últimos 2 dias antes de responder.
 */
export async function GET(request: Request) {
  let session;
  try {
    session = await getMlSession();
  } catch {
    return NextResponse.json({ error: "Conecte o Mercado Livre para acompanhar as vendas." }, { status: 409 });
  }
  const seller = session.account.mercadoLivreUserId;
  let syncError: string | null = null;
  if (new URL(request.url).searchParams.get("refresh") === "1") {
    await syncMercadoLivreOrders(2).catch((e) => {
      syncError = e instanceof Error ? e.message : "Falha ao buscar pedidos novos.";
    });
  }
  try {
    const now = new Date();
    const from = new Date(startOfSaoPauloDay(now).getTime() - 7 * 86_400_000);
    const orders = await prisma.mercadoLivreOrder.findMany({
      where: { sellerUserId: seller, dateCreated: { gte: from } },
      include: { items: { select: { mlItemId: true, title: true, quantity: true, unitPrice: true } } },
      orderBy: { dateCreated: "desc" },
      take: 400,
    });
    const summary = todaySummary(
      orders.map((o) => ({
        dateCreated: o.dateCreated,
        status: o.status,
        total: Number(o.totalAmount),
        profit: o.profit == null ? null : Number(o.profit),
        units: o.items.reduce((s, i) => s + i.quantity, 0),
      })),
      now,
    );
    const recent = orders.slice(0, 30);
    // Status do envio direto no Mercado Livre, só para os pedidos mais novos.
    const shipments = new Map(
      await Promise.all(
        recent
          .filter((o) => o.shippingId && o.status === "paid")
          .slice(0, 12)
          .map(async (o) => {
            const s = await getOrderShipment({ accessToken: session.accessToken, orderId: o.mlOrderId }).catch(() => null);
            const raw = (Array.isArray(s?.raw) ? s?.raw[0] : s?.raw) as { status?: string; substatus?: string | null } | undefined;
            return [o.id, raw?.status ?? null] as const;
          }),
      ),
    );
    const thumbs = new Map(
      (
        await prisma.mercadoLivreProduct.findMany({
          where: { sellerUserId: seller, mlItemId: { in: [...new Set(recent.flatMap((o) => o.items.map((i) => i.mlItemId)))] } },
          select: { mlItemId: true, thumbnail: true },
        })
      ).map((p) => [p.mlItemId, p.thumbnail]),
    );
    return NextResponse.json({
      checkedAt: now.toISOString(),
      syncError,
      today: summary,
      orders: recent.map((o) => ({
        id: o.mlOrderId,
        at: o.dateCreated.toISOString(),
        status: o.status,
        statusLabel: orderStatusLabel(o.status),
        // Product Ads exposes aggregate metrics, not the attribution of this order.
        saleOrigin: null,
        shipment: shipmentStatusLabel(shipments.get(o.id)),
        buyer: o.buyerNickname,
        total: Number(o.totalAmount),
        profit: o.profit == null ? null : Number(o.profit),
        items: o.items.map((i) => ({ id: i.mlItemId, title: i.title, quantity: i.quantity, unitPrice: Number(i.unitPrice), thumbnail: thumbs.get(i.mlItemId) ?? null })),
      })),
    });
  } catch {
    return NextResponse.json({ error: "Não consegui ler os pedidos agora. Tente de novo em instantes." }, { status: 503 });
  }
}
