export type Sponsorship =
  | "unknown"
  | "none"
  | "group"
  | { spent: number; directUnits: number };

export type AdsEvidence = {
  price: number;
  stock: number;
  fresh: boolean;
  complete: boolean;
  units: number;
  orders: number;
  profit: number | null;
  averagePrice: number;
  visits: number | null;
  targetMargin: number;
  leadDays: number;
  median: number | null;
  offers: number;
  sponsorship: Sponsorship;
};

const floorMoney = (value: number) => Math.floor(value * 100 + 1e-8) / 100;
export function assessSponsorship(e: AdsEvidence) {
  const result = (
    action:
      | "Pausar e revisar"
      | "Testar Ads"
      | "Revisar oferta"
      | "Manter"
      | "Aguardar dados"
      | "Sem aporte",
    reason: string,
    daily = 0,
    perUnit = 0,
  ) => ({
    action,
    reason,
    daily,
    total: Math.round(daily * 700) / 100,
    perUnit,
  });
  if (!e.fresh || !e.complete)
    return result(
      "Aguardar dados",
      "Sincronize anúncios e pedidos completos dos últimos 30 dias.",
    );
  if (e.stock <= 0) return result("Sem aporte", "Estoque esgotado.");
  if (
    !e.orders &&
    typeof e.sponsorship === "object" &&
    e.sponsorship.spent > 0 &&
    e.sponsorship.directUnits === 0
  )
    return result(
      "Pausar e revisar",
      "Houve gasto sem pedidos pagos e sem unidades atribuídas diretamente na janela analisada.",
    );
  if (!e.orders)
    return e.visits != null && e.visits >= 100
      ? result(
          "Revisar oferta",
          "Pelo menos 100 visitas sem pedido pago em 30 dias.",
        )
      : result(
          "Aguardar dados",
          "Ainda faltam vendas pagas para medir a margem.",
        );
  if (e.profit == null || e.price <= 0 || e.units <= 0)
    return result(
      "Aguardar dados",
      "Revise custos, frete e impostos dos pedidos em Vendas.",
    );
  // Price increases are not treated as realized profit. Pass decreases through in full.
  const net = e.profit / e.units + Math.min(0, e.price - e.averagePrice);
  const room = floorMoney(net - (e.price * e.targetMargin) / 100);
  if (room <= 0)
    return result(
      typeof e.sponsorship === "object" ? "Pausar e revisar" : "Sem aporte",
      "O lucro por unidade já está abaixo ou no limite da margem desejada.",
    );
  if (typeof e.sponsorship === "object") {
    const { spent, directUnits } = e.sponsorship;
    if (spent > room * Math.max(1, directUnits))
      return result(
        "Pausar e revisar",
        "O gasto supera o teto sustentado pelas unidades atribuídas diretamente.",
        0,
        room,
      );
    return result(
      "Manter",
      "Campanha existente. Acompanhe vendas totais antes de ampliar o investimento.",
      0,
      room,
    );
  }
  if (e.sponsorship === "group")
    return result(
      "Manter",
      "Patrocínio identificado em grupo. O gasto individual não está isolado.",
    );
  if (e.sponsorship === "unknown")
    return result(
      "Aguardar dados",
      "Não foi possível confirmar a situação deste anúncio no Mercado Ads.",
    );
  if (e.median != null && e.price > e.median * 1.15)
    return result(
      "Revisar oferta",
      "Preço mais de 15% acima da mediana das ofertas comparáveis. Confira frete e composição do kit.",
    );
  if (e.orders < 3 || e.visits == null || e.visits < e.orders)
    return result(
      "Aguardar dados",
      "O teste requer visitas válidas e ao menos três pedidos pagos em 30 dias.",
    );
  if (e.orders / e.visits < 0.01)
    return result(
      "Revisar oferta",
      "Menos de um pedido a cada 100 visitas. Revise a conversão antes de comprar tráfego.",
    );
  const spare = e.stock - Math.ceil((e.units / 30) * Math.max(7, e.leadDays));
  if (spare < 1)
    return result(
      "Sem aporte",
      "O ritmo atual de vendas já compromete o estoque até a reposição.",
    );
  // Trial scenario: at most one extra unit for every five sold in a week, capped by spare stock.
  const trialUnits = Math.min(
    spare,
    Math.max(1, Math.floor((e.units / 30) * 7 * 0.2)),
  );
  const daily = floorMoney((trialUnits * room) / 7);
  if (daily <= 0)
    return result(
      "Sem aporte",
      "A margem disponível não sustenta um teste de sete dias.",
    );
  return result(
    "Testar Ads",
    "Teste de sete dias para " +
      trialUnits +
      " unidade(s) adicional(is). Se o mínimo da plataforma superar este teto, mantenha o orgânico.",
    daily,
    room,
  );
}
export type PortfolioItem = ReturnType<typeof assessSponsorship> & {
  id: string;
  title: string;
  orders: number;
  visits: number | null;
  stock: number;
  median: number | null;
  offers: number;
};
export type Portfolio = {
  checkedAt: string;
  items: PortfolioItem[];
  targetMargin: number;
};
