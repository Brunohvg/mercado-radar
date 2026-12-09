export type Sponsorship =
  | "unknown"
  | "none"
  | "group"
  | { spent: number; directUnits: number; indirectUnits?: number | null };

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
const brl = (value: number) =>
  value.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
/** Gasto abaixo disso, sem venda, ainda é ruído: não manda pausar. */
export const ADS_NOISE_SPEND = 10;
/** ACOS máximo abaixo disso não sustenta um teste real de Mercado Ads. */
export const MIN_TEST_ACOS = 5;
export function assessSponsorship(e: AdsEvidence) {
  const result = (
    action:
      | "Pausar e revisar"
      | "Testar Ads"
      | "Revisar oferta"
      | "Manter"
      | "Aguardar dados"
      | "Sem aporte"
      | "Aumentar orçamento",
    reason: string,
    daily = 0,
    perUnit = 0,
    acosTarget: number | null = null,
  ) => ({
    action,
    reason,
    daily,
    total: Math.round(daily * 700) / 100,
    /** Quanto cada venda vinda do anúncio pode custar sem dar prejuízo (teste: metade do lucro). */
    perUnit,
    acosTarget,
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
    e.sponsorship.spent >= ADS_NOISE_SPEND &&
    e.sponsorship.directUnits === 0 &&
    e.sponsorship.indirectUnits !== null &&
    !(e.sponsorship.indirectUnits && e.sponsorship.indirectUnits > 0)
  )
    return result(
      "Pausar e revisar",
      "Gastou " + brl(e.sponsorship.spent) + " em 30 dias sem nenhuma venda. Pause ou revise o anúncio.",
    );
  if (!e.orders)
    return e.visits != null && e.visits >= 100
      ? result(
          "Revisar oferta",
          "Pelo menos 100 visitas sem pedido pago em 30 dias.",
        )
      : result(
          "Aguardar dados",
          "Ainda faltam vendas pagas para medir o lucro.",
        );
  if (e.profit == null || e.price <= 0 || e.units <= 0)
    return result(
      "Aguardar dados",
      "Revise custos, frete e impostos dos pedidos em Vendas.",
    );
  // Lucro por unidade ANTES dos anúncios. Aumento de preço não vira lucro realizado; redução entra inteira.
  const net = floorMoney(
    e.profit / e.units + Math.min(0, e.price - e.averagePrice),
  );
  if (net <= 0)
    return result(
      typeof e.sponsorship === "object" ? "Pausar e revisar" : "Sem aporte",
      "O produto não deixa lucro nem antes da publicidade. Revise preço ou custo antes de patrocinar.",
    );
  // A decisão é pelo lucro em reais: o anúncio vale enquanto cada venda que ele traz
  // custa menos do que o produto deixa. A margem desejada não bloqueia o anúncio;
  // ela só aparece como referência na tela.
  if (typeof e.sponsorship === "object") {
    const { spent, directUnits, indirectUnits } = e.sponsorship;
    const assisted = indirectUnits != null && indirectUnits > 0;
    if (spent === 0 && directUnits === 0 && !assisted)
      return result(
        "Aguardar dados",
        "O Mercado Ads registrou R$ 0,00 de gasto neste produto no período. Não aumente o orçamento só para gerar dados. Antes de testar, confira se há vendas suficientes, estoque e margem.",
        0,
        net,
      );
    if (indirectUnits === null && (directUnits === 0 || floorMoney(spent / directUnits) > net))
      return result("Aguardar dados", "O Mercado Ads não informou as vendas indiretas. Confira esses dados antes de sugerir uma pausa.", 0, net);
    if (assisted && (directUnits === 0 || floorMoney(spent / directUnits) > net))
      return result(
        "Aguardar dados",
        "O Mercado Ads atribuiu " + indirectUnits + " unidade(s) de outros produtos a este anúncio. Não use só as vendas diretas para decidir se deve pausar; confira a margem dessas vendas indiretas.",
        0,
        net,
      );
    if (directUnits === 0)
      return spent >= Math.max(ADS_NOISE_SPEND, net)
        ? result(
            "Pausar e revisar",
            "Gastou " + brl(spent) + " sem nenhuma venda direta atribuída. Pause ou revise o anúncio.",
            0,
            net,
          )
        : result(
            "Aguardar dados",
            "Gasto de " + brl(spent) + " ainda pequeno para concluir. Reavalie quando passar de " + brl(Math.max(ADS_NOISE_SPEND, net)) + ".",
            0,
            net,
          );
    const perSale = floorMoney(spent / directUnits);
    if (perSale > net)
      return result(
        "Pausar e revisar",
        "Cada venda pelo anúncio custa " + brl(perSale) + " e o produto deixa " + brl(net) + ". O anúncio dá prejuízo por venda.",
        0,
        net,
      );
    if (perSale <= net / 2 && directUnits >= 5 && e.stock > directUnits && indirectUnits !== null)
      return result(
        "Aumentar orçamento",
        "Cada venda pelo anúncio custa " + brl(perSale) + " e ainda sobram " + brl(net - perSale) + " de lucro. Há espaço para investir mais.",
        0,
        net,
      );
    return result(
      "Manter",
      "Cada venda pelo anúncio custa " + brl(perSale) + " e sobram " + brl(net - perSale) + " de lucro.",
      0,
      net,
    );
  }
  if (e.sponsorship === "group")
    return result(
      "Manter",
      "Já está no Mercado Ads junto com outras variações, e o Mercado Livre não separa quanto foi gasto só com este anúncio. Por isso o Radar não manda mexer.",
    );
  if (e.sponsorship === "unknown")
    return result(
      "Aguardar dados",
      "Não foi possível confirmar no Mercado Ads se este anúncio já é patrocinado.",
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
  // Teste de sete dias: o anúncio pode custar até metade do lucro de cada venda,
  // mirando metade do ritmo atual em vendas extras (mínimo de duas), limitado ao estoque livre.
  const perSale = floorMoney(net / 2);
  const weeklyExtra = Math.min(
    spare,
    Math.max(2, Math.ceil((e.units / 30) * 7 * 0.5)),
  );
  const daily = floorMoney((weeklyExtra * perSale) / 7);
  if (daily <= 0 || perSale <= 0)
    return result(
      "Sem aporte",
      "O lucro por venda não sustenta um teste de sete dias.",
    );
  const acos = Math.floor((perSale / e.price) * 1000) / 10;
  // Um teste que só se paga com ACOS abaixo de 5% não acontece na prática: o Mercado Ads
  // raramente entrega venda tão barata, e o orçamento vira centavos por dia.
  if (acos < MIN_TEST_ACOS)
    return result(
      "Sem aporte",
      "Cada venda deixa só " + brl(net) + ". Para o anúncio se pagar, ele teria que custar menos de " + acos.toLocaleString("pt-BR") + "% da venda (ACOS), abaixo do que o Mercado Ads costuma entregar. Melhore preço ou custo antes de patrocinar.",
    );
  return result(
    "Testar Ads",
    "Teste de 7 dias mirando " + weeklyExtra + " venda(s) extra(s). Configure ACOS máximo de " + acos.toLocaleString("pt-BR") + "%: cada venda pelo anúncio pode custar até " + brl(perSale) + " e ainda sobra metade do lucro.",
    daily,
    perSale,
    acos,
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
  adsLookup?: "item" | "not_sponsored" | "inseparable" | "unavailable";
  adsEvidence?: { directUnits: number; indirectUnits: number | null; spent: number } | null;
  costSuggestion?: { supplierPrice: number; reason: string } | null;
};
export type Portfolio = {
  checkedAt: string;
  evidenceVersion?: number;
  items: PortfolioItem[];
  targetMargin: number;
};
