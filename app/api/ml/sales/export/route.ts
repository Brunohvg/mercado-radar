import { getMlSession } from "@/lib/mercado-livre";
import { prisma } from "@/lib/prisma";
import { buildCsv } from "@/lib/csv";
import { resolvePeriod } from "@/lib/period";

// Data e hora de Brasília, como o vendedor vê no Mercado Livre (a planilha não entende ISO/UTC).
const brDateTime = (d: Date) =>
  new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }).format(d).replace(",", "");

export const dynamic = "force-dynamic";
export async function GET(request: Request) {
  const session = await getMlSession();
  const period = resolvePeriod(new URL(request.url).searchParams);
  const orders = await prisma.mercadoLivreOrder.findMany({
    where: {
      sellerUserId: session.account.mercadoLivreUserId,
      dateCreated: { gte: period.from, lt: period.to },
    },
    orderBy: { dateCreated: "desc" },
    include: { items: true },
  });
  const decimal = (value: unknown) =>
    value == null ? "" : Number(value).toFixed(2).replace(".", ",");
  const rows: unknown[][] = [
    [
      "Pedido",
      "Data",
      "Situação",
      "Moeda",
      "Receita",
      "Tarifa",
      "Frete",
      "Imposto aplicado (%)",
      "Operação aplicada",
      "Lucro antes de Ads",
      "Margem (%)",
      "Apuração",
      "Produtos",
    ],
  ];
  for (const order of orders) {
    const ready =
      order.status === "paid" &&
      !order.refundDetected &&
      order.economicsVersion === 1 &&
      order.profitabilityStatus === "REALIZED";
    rows.push([
      order.mlOrderId,
      brDateTime(order.dateCreated),
      order.refundDetected ? "Devolvido" : ({ paid: "Pago", cancelled: "Cancelado", confirmed: "Confirmado", payment_required: "Aguardando pagamento", payment_in_process: "Pagamento em análise", partially_paid: "Pago em parte", invalid: "Inválido" } as Record<string, string>)[order.status] ?? order.status,
      order.currencyId,
      decimal(order.totalAmount),
      decimal(order.marketplaceFeeTotal),
      decimal(order.shippingCost),
      decimal(order.taxPercentApplied),
      decimal(order.operatingCostApplied),
      ready ? decimal(order.profit) : "",
      ready ? decimal(order.marginPercent) : "",
      ({ REALIZED: "Apurado", AWAITING_PRODUCT_COST: "Falta custo do produto", AWAITING_SETTINGS: "Falta imposto nas configurações", AWAITING_FEE: "Falta tarifa", AWAITING_SHIPPING_COST: "Falta frete", AWAITING_COST: "Falta custo", NOT_SETTLED: "Não liquidado" } as Record<string, string>)[order.profitabilityStatus ?? ""] ?? order.profitabilityStatus ?? "",
      order.items.map((i) => `${i.quantity}x ${i.title}`).join(" | "),
    ]);
  }
  return new Response(buildCsv(rows), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="radar-vendas-${period.fromDate}-a-${period.toDate}.csv"`,
      "Cache-Control": "private, no-store",
    },
  });
}
