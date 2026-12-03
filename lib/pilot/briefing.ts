// Briefing do Piloto: transforma pedidos, estoque e perguntas em ações do dia,
// ordenadas por dinheiro em jogo. Puro (sem banco nem rede) para ser testável.
// Regra da casa: nada é inventado. Sem custo, o lucro não é afirmado; sem
// imposto cadastrado, a conta usa 0% e diz isso.

export type PilotProduct = {
  mlItemId: string;
  title: string;
  thumbnail: string | null;
  permalink: string | null;
  price: number | null;
  stock: number;
  status: string;
  /** Custo líquido por unidade (já com desconto do fornecedor). */
  cost: number | null;
  supplier?: string | null;
  listingCreatedAt?: Date | null;
};

export type PilotSale = {
  mlItemId: string;
  quantity: number;
  unitPrice: number;
  /** Tarifa do ML por unidade, como vem no pedido. */
  saleFee: number | null;
  /** Parte do frete do pedido que cabe a esta linha (rateado pela receita). */
  shippingShare: number | null;
};

export type PilotQuestion = {
  id: string;
  itemId: string;
  text: string;
  dateCreated: string;
};

export type PilotSettings = {
  taxPercent: number | null;
  operatingCost: number;
  targetMarginPercent: number;
  leadTimeDays: number;
  safetyDays: number;
  coverageDays: number;
};

export type PilotActionKind =
  | "RESTOCK"
  | "BELOW_FLOOR"
  | "LOSS"
  | "ADD_COST"
  | "QUESTION"
  | "IDLE_STOCK"
  | "BUYBOX"
  | "SALES_DROP";

export type PilotAction = {
  id: string;
  kind: PilotActionKind;
  mlItemId: string;
  title: string;
  thumbnail: string | null;
  permalink: string | null;
  headline: string;
  detail: string;
  /** Valor em R$ que justifica a ordem da lista (sempre explicado em stakeLabel). */
  stake: number;
  stakeLabel: string;
  /** Conta mostrada ao vendedor, para ele conferir. */
  formula: string | null;
  cta: { label: string; href: string };
  /** Ação que o Piloto pode executar com um clique (sempre com confirmação). */
  execute?:
    | { type: "PRICE"; current: number; suggested: number }
    | { type: "ANSWER"; questionId: string; question: string }
    | { type: "COST" };
};

export type ProductEconomics = {
  units: number;
  revenue: number;
  avgPrice: number | null;
  feePerUnit: number | null;
  feeRate: number | null;
  shippingPerUnit: number | null;
  dailyUnits: number;
};

import { priceGuard } from "./guards";
import { isLosingBuyBox, type CatalogSignal, type SalesDropSignal } from "./signals-rules";

const round2 = (v: number) => Math.round(v * 100) / 100;
const ceilCents = (v: number) => Math.ceil(v * 100 - 1e-6) / 100;
const brl = (v: number) =>
  v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

export function economicsFor(sales: PilotSale[], days: number): ProductEconomics {
  const units = sales.reduce((s, r) => s + r.quantity, 0);
  const revenue = sales.reduce((s, r) => s + r.unitPrice * r.quantity, 0);
  const withFee = sales.filter((r) => r.saleFee != null);
  const feeUnits = withFee.reduce((s, r) => s + r.quantity, 0);
  const feeTotal = withFee.reduce((s, r) => s + (r.saleFee as number) * r.quantity, 0);
  const feeRevenue = withFee.reduce((s, r) => s + r.unitPrice * r.quantity, 0);
  const withShip = sales.filter((r) => r.shippingShare != null);
  const shipUnits = withShip.reduce((s, r) => s + r.quantity, 0);
  const shipTotal = withShip.reduce((s, r) => s + (r.shippingShare as number), 0);
  return {
    units,
    revenue,
    avgPrice: units ? revenue / units : null,
    feePerUnit: feeUnits ? feeTotal / feeUnits : null,
    feeRate: feeRevenue > 0 ? feeTotal / feeRevenue : null,
    shippingPerUnit: shipUnits ? shipTotal / shipUnits : null,
    dailyUnits: units / Math.max(1, days),
  };
}

/**
 * Lucro por venda no preço atual e o piso de preço para a meta de margem.
 * Usa a tarifa e o frete REALIZADOS nos seus pedidos (média do período).
 */
export function unitEconomics(input: {
  price: number;
  cost: number;
  feeRate: number;
  shippingPerUnit: number;
  taxRate: number;
  operatingCost: number;
  targetMargin: number;
}) {
  const variable = input.feeRate + input.taxRate;
  const fixed = input.cost + input.shippingPerUnit + input.operatingCost;
  const profit = input.price * (1 - variable) - fixed;
  const denominator = 1 - variable - input.targetMargin;
  const floor = denominator > 0.05 ? fixed / denominator : null;
  const maxCost =
    input.price * (1 - variable - input.targetMargin) -
    input.shippingPerUnit -
    input.operatingCost;
  return {
    profit: round2(profit),
    marginPercent: input.price > 0 ? round2((profit / input.price) * 100) : null,
    floor: floor == null ? null : round2(floor),
    maxCost: round2(maxCost),
  };
}

export function buildBriefing(input: {
  products: PilotProduct[];
  sales: PilotSale[];
  questions: PilotQuestion[];
  settings: PilotSettings;
  historyComplete: boolean;
  days: number;
  now?: Date;
  /** Situação no catálogo (price_to_win) dos anúncios de catálogo. */
  catalog?: CatalogSignal[];
  /** Quedas de vendas estatisticamente significativas, já com a causa provável. */
  drops?: SalesDropSignal[];
}) {
  const now = input.now ?? new Date();
  const s = input.settings;
  const taxRate = (s.taxPercent ?? 0) / 100;
  const target = s.targetMarginPercent / 100;
  const actions: PilotAction[] = [];
  const assumptions: string[] = [];
  if (s.taxPercent == null)
    assumptions.push("Imposto não cadastrado: as contas usam 0%. Cadastre em Configurações.");
  if (!input.historyComplete)
    assumptions.push("Histórico de pedidos incompleto: reposição só aparece depois de sincronizar 30 dias.");

  const byItem = new Map<string, PilotSale[]>();
  for (const sale of input.sales) {
    const list = byItem.get(sale.mlItemId) ?? [];
    list.push(sale);
    byItem.set(sale.mlItemId, list);
  }
  const products = new Map(input.products.map((p) => [p.mlItemId, p]));
  const catalog = new Map((input.catalog ?? []).map((c) => [c.mlItemId, c]));
  const drops = new Map((input.drops ?? []).map((d) => [d.mlItemId, d]));
  const catalogLosing = (id: string) => {
    const c = catalog.get(id);
    return c != null && isLosingBuyBox(c);
  };
  const pctBr = (v: number) => v.toLocaleString("pt-BR", { maximumFractionDigits: 1 });

  for (const product of input.products) {
    if (product.status !== "active" && product.status !== "paused") continue;
    const econ = economicsFor(byItem.get(product.mlItemId) ?? [], input.days);
    const price = product.price ?? econ.avgPrice;
    const base = {
      mlItemId: product.mlItemId,
      title: product.title,
      thumbnail: product.thumbnail,
      permalink: product.permalink,
    };
    const unit =
      price != null && product.cost != null && econ.feeRate != null
        ? unitEconomics({
            price,
            cost: product.cost,
            feeRate: econ.feeRate,
            shippingPerUnit: econ.shippingPerUnit ?? 0,
            taxRate,
            operatingCost: s.operatingCost,
            targetMargin: target,
          })
        : null;
    const unitFormula =
      unit && price != null
        ? `${brl(price)} − tarifa ${(econ.feeRate! * 100).toLocaleString("pt-BR", { minimumFractionDigits: 1, maximumFractionDigits: 1 })}% − frete ${brl(econ.shippingPerUnit ?? 0)} − imposto ${(taxRate * 100).toLocaleString("pt-BR", { minimumFractionDigits: 1, maximumFractionDigits: 1 })}% − operação ${brl(s.operatingCost)} − custo ${brl(product.cost!)} = ${brl(unit.profit)} por venda`
        : null;

    // 1. Reposição: acaba antes de o fornecedor entregar.
    if (input.historyComplete && econ.dailyUnits > 0 && product.status === "active") {
      const stockDays = product.stock / econ.dailyUnits;
      const window = s.leadTimeDays + s.safetyDays;
      if (stockDays <= window) {
        const qty = Math.max(1, Math.ceil(econ.dailyUnits * Math.max(s.coverageDays, window)) - product.stock);
        const monthly = econ.dailyUnits * 30 * (price ?? 0);
        const coverage = stockDays < 1 ? "menos de 1 dia" : Math.floor(stockDays) === 1 ? "1 dia" : `${Math.floor(stockDays)} dias`;
        actions.push({
          id: `restock:${product.mlItemId}`,
          kind: "RESTOCK",
          ...base,
          headline:
            product.stock === 0
              ? "Estoque esgotado"
              : `Estoque para ${coverage}`,
          detail: `Estimativa de reposição de ${qty} un. Vende ${econ.dailyUnits.toFixed(1).replace(".", ",")} un./dia, tem ${product.stock} em estoque e o fornecedor leva ${s.leadTimeDays} dias (+${s.safetyDays} de segurança).`,
          stake: round2(monthly),
          stakeLabel: `${brl(monthly)}/mês em vendas`,
          formula: unit ? `Teto de compra para ${s.targetMarginPercent}% de margem: ${brl(unit.maxCost)}` : null,
          cta: { label: "Revisar reposição", href: "/reposicao?item=" + encodeURIComponent(product.mlItemId) },
        });
      }
    }

    // 2. Vende sem custo: lucro desconhecido.
    if (product.cost == null && econ.units > 0) {
      actions.push({
        id: `cost:${product.mlItemId}`,
        kind: "ADD_COST",
        ...base,
        headline: "Cadastre o custo para apurar o lucro",
        detail: `${econ.units} un. vendidas no período sem custo cadastrado.`,
        stake: round2(econ.revenue),
        stakeLabel: `${brl(econ.revenue)} vendidos sem lucro conhecido`,
        formula: null,
        cta: { label: "Ver produtos sem custo", href: "/vendas?filtro=sem-custo" },
        execute: { type: "COST" },
      });
    }

    // 3. Prejuízo ou abaixo do piso de margem.
    if (unit && price != null && econ.units > 0) {
      if (unit.profit < 0) {
        const loss = -unit.profit * econ.units;
        actions.push({
          id: `loss:${product.mlItemId}`,
          kind: "LOSS",
          ...base,
          headline: `Cada venda dá prejuízo de ${brl(-unit.profit)}${unit.floor ? `. Piso: ${brl(unit.floor)}` : ""}`,
          detail: `No preço atual (${brl(price)}), com a tarifa e o frete que o Mercado Livre cobrou nos seus pedidos.`,
          stake: round2(loss),
          stakeLabel: `${brl(loss)} perdidos no período`,
          formula: unitFormula,
          cta: { label: "Ver anúncio", href: product.permalink ?? "/anuncios" },
          ...priceExecute(product.price, unit.floor),
        });
      } else if (unit.floor != null && price < unit.floor - 0.01 && (unit.floor - price) * econ.units >= 1) {
        const gap = (unit.floor - price) * econ.units;
        // Fora do destaque do catálogo, subir o preço afasta ainda mais da venda: avisa e não oferece o botão.
        const lostBuyBox = catalogLosing(product.mlItemId);
        actions.push({
          id: `floor:${product.mlItemId}`,
          kind: "BELOW_FLOOR",
          ...base,
          headline: `Abaixo da sua meta: lucro de ${brl(unit.profit)} (${(unit.marginPercent ?? 0).toLocaleString("pt-BR")}%). Piso para ${s.targetMarginPercent}%: ${brl(unit.floor)}`,
          detail: lostBuyBox
            ? `Preço atual ${brl(price)}. Você está fora do destaque do catálogo: subir o preço afasta ainda mais as vendas. Negocie custo abaixo de ${brl(Math.max(0, unit.maxCost))}.`
            : `Preço atual ${brl(price)}. Subir até o piso ou negociar custo abaixo de ${brl(Math.max(0, unit.maxCost))}.`,
          stake: round2(gap),
          stakeLabel: `${brl(gap)} abaixo da meta no período`,
          formula: unitFormula,
          cta: { label: "Ver anúncio", href: product.permalink ?? "/anuncios" },
          ...(lostBuyBox ? {} : priceExecute(product.price, unit.floor)),
        });
      }
    }

    // 4. Estoque parado: dinheiro empatado sem venda.
    if (
      input.historyComplete &&
      econ.units === 0 &&
      product.stock > 0 &&
      product.cost != null &&
      product.status === "active" &&
      // Anúncio publicado há menos tempo que o período ainda não teve chance de vender.
      product.listingCreatedAt != null &&
      now.getTime() - product.listingCreatedAt.getTime() >= input.days * 86_400_000
    ) {
      const capital = product.cost * product.stock;
      actions.push({
        id: `idle:${product.mlItemId}`,
        kind: "IDLE_STOCK",
        ...base,
        headline: `${product.stock} un. paradas há ${input.days} dias`,
        detail: "Nenhuma venda paga no período. Confira as visitas, a ficha técnica e os anúncios similares encontrados para este produto.",
        stake: round2(capital),
        stakeLabel: `${brl(capital)} empatados`,
        formula: null,
        cta: { label: "Ver sugestões", href: `/melhorar-anuncio?item=${product.mlItemId}` },
      });
    }
    // 5. Destaque do catálogo perdido: quanto custa recuperar e se ainda dá lucro.
    const buyBox = catalog.get(product.mlItemId);
    if (buyBox && product.status === "active" && isLosingBuyBox(buyBox)) {
      const ptw = buyBox.priceToWin;
      const current = product.price ?? buyBox.currentPrice;
      const atWin =
        ptw != null && product.cost != null && econ.feeRate != null
          ? unitEconomics({
              price: ptw,
              cost: product.cost,
              feeRate: econ.feeRate,
              shippingPerUnit: econ.shippingPerUnit ?? 0,
              taxRate,
              operatingCost: s.operatingCost,
              targetMargin: target,
            })
          : null;
      const boosts = buyBox.missingBoosts.length ? `O vencedor tem ${buyBox.missingBoosts.join(", ")} e você não.` : "";
      let headline: string;
      let detail: string;
      let exec: Pick<PilotAction, "execute"> = {};
      if (ptw == null) {
        headline = "Você está fora do destaque do catálogo";
        detail = (boosts || "O Mercado Livre não informou um preço para ganhar.") + " Quem está no destaque leva quase todas as vendas do catálogo.";
      } else if (!atWin) {
        headline = `Você perdeu o destaque do catálogo. Preço para ganhar: ${brl(ptw)}`;
        detail = `Cadastre o custo${econ.feeRate == null ? " e venda pelo menos uma vez" : ""} para o Radar dizer se ainda sobra lucro nesse preço. ${boosts}`.trim();
      } else if (atWin.profit <= 0) {
        headline = `Destaque perdido: para ganhar seria ${brl(ptw)}, com prejuízo de ${brl(-atWin.profit)} por venda`;
        detail = `Não vale baixar o preço. ${boosts || "Negocie o custo ou compita por prazo e reputação."}`.trim();
      } else if (atWin.floor != null && ptw < atWin.floor - 0.005) {
        headline = `Destaque perdido: em ${brl(ptw)} você ganha e lucra ${brl(atWin.profit)} por venda (${pctBr(atWin.marginPercent ?? 0)}%)`;
        detail = `Fica abaixo da sua meta de ${s.targetMarginPercent}% (piso ${brl(atWin.floor)}). Decida se o volume compensa. ${boosts}`.trim();
      } else {
        headline = `Destaque perdido: em ${brl(ptw)} você volta a ganhar e ainda lucra ${brl(atWin.profit)} por venda`;
        detail = `Margem de ${pctBr(atWin.marginPercent ?? 0)}% nesse preço, dentro da sua meta de ${s.targetMarginPercent}%. ${boosts}`.trim();
        if (current != null) {
          const suggested = ceilCents(ptw);
          if (priceGuard({ current, proposed: suggested, floor: atWin.floor }) == null)
            exec = { execute: { type: "PRICE", current, suggested } };
        }
      }
      const stake = econ.revenue > 0 ? econ.revenue : current ?? 0;
      actions.push({
        id: `buybox:${product.mlItemId}`,
        kind: "BUYBOX",
        ...base,
        headline,
        detail,
        stake: round2(stake),
        stakeLabel: econ.revenue > 0 ? `${brl(econ.revenue)} vendidos em ${input.days} dias neste anúncio` : "vendas do catálogo em jogo",
        formula:
          atWin && ptw != null
            ? `${brl(ptw)} − tarifa ${pctBr(econ.feeRate! * 100)}% − frete ${brl(econ.shippingPerUnit ?? 0)} − imposto ${pctBr(taxRate * 100)}% − operação ${brl(s.operatingCost)} − custo ${brl(product.cost!)} = ${brl(atWin.profit)} por venda`
            : buyBox.winnerPrice != null
              ? `Preço do vencedor agora: ${brl(buyBox.winnerPrice)}`
              : null,
        cta: { label: "Ver anúncio", href: product.permalink ?? "/anuncios" },
        ...exec,
      });
    }

    // 6. Queda de vendas que não é oscilação: diz onde está o problema.
    const drop = drops.get(product.mlItemId);
    if (drop && product.status === "active" && product.stock > 0) {
      const lostPerWeek = (drop.expected - drop.observed) * (drop.baselineAvgPrice ?? price ?? 0);
      const reasons: string[] = [];
      if (drop.cause === "VISITS")
        reasons.push(`As visitas caíram ${Math.abs(drop.visitsChangePercent ?? 0)}%: menos gente está chegando ao anúncio. Confira posição na busca, anúncio pago e qualidade do anúncio.`);
      else if (drop.cause === "CONVERSION")
        reasons.push(`As visitas se mantiveram, mas a conversão caiu de ${pctBr(drop.conversionBefore ?? 0)}% para ${pctBr(drop.conversionAfter ?? 0)}%: as pessoas veem e não compram.`);
      else reasons.push(drop.visitsChangePercent == null ? "Não consegui ler as visitas para separar exposição de oferta." : "Visitas e conversão variaram pouco; a queda pode ser de época ou de concorrente novo.");
      if (drop.baselineAvgPrice != null && price != null && price > drop.baselineAvgPrice * 1.05)
        reasons.push(`Seu preço subiu de ${brl(drop.baselineAvgPrice)} (média das vendas anteriores) para ${brl(price)}.`);
      if (buyBox && isLosingBuyBox(buyBox)) reasons.push("Você também perdeu o destaque do catálogo.");
      actions.push({
        id: `drop:${product.mlItemId}`,
        kind: "SALES_DROP",
        ...base,
        headline: `Vendas caíram ${Math.abs(drop.changePercent)}%: ${drop.observed} ${drop.observed === 1 ? "pedido" : "pedidos"} em 7 dias, o normal seria ${pctBr(drop.expected)}`,
        detail: reasons.join(" "),
        stake: round2(Math.max(0, lostPerWeek)),
        stakeLabel: `${brl(Math.max(0, lostPerWeek))} a menos na semana`,
        formula: `Ritmo dos 28 dias anteriores: ${pctBr(drop.expected)} pedidos por semana. Chance de uma semana assim ser só oscilação: ${drop.pValue < 0.001 ? "menos de 0,1" : pctBr(drop.pValue * 100)}%.`,
        cta:
          drop.cause === "VISITS"
            ? { label: "Ver anúncio pago", href: "/publicidade" }
            : { label: "Ver sugestões", href: `/melhorar-anuncio?item=${product.mlItemId}` },
      });
    }
  }

  // 7. Perguntas sem resposta: cada uma é um comprador esperando.
  for (const q of input.questions) {
    const product = products.get(q.itemId);
    const hours = Math.max(0, (now.getTime() - Date.parse(q.dateCreated)) / 3_600_000);
    const price = product?.price ?? 0;
    actions.push({
      id: `question:${q.id}`,
      kind: "QUESTION",
      mlItemId: q.itemId,
      title: product?.title ?? q.itemId,
      thumbnail: product?.thumbnail ?? null,
      permalink: product?.permalink ?? null,
      headline: `Comprador esperando há ${hours < 1 ? "menos de 1 h" : `${Math.floor(hours)} h`}: “${q.text.slice(0, 140)}”`,
      detail: "Pergunta sem resposta. Quem responde rápido vende mais.",
      stake: round2(price),
      stakeLabel: price ? `uma venda de ${brl(price)}` : "uma venda",
      formula: null,
      cta: { label: "Abrir anúncio", href: product?.permalink ?? "/anuncios" },
      execute: { type: "ANSWER", questionId: q.id, question: q.text },
    });
  }

  actions.sort((a, b) => b.stake - a.stake);
  return {
    generatedAt: now.toISOString(),
    actions,
    totalStake: round2(actions.reduce((sum, a) => sum + a.stake, 0)),
    assumptions,
  };
}

/** Piso de margem de um anúncio, recalculado no servidor antes de mudar preço. */
export function floorFor(input: {
  product: PilotProduct;
  sales: PilotSale[];
  settings: PilotSettings;
  days: number;
}) {
  const econ = economicsFor(input.sales.filter((s) => s.mlItemId === input.product.mlItemId), input.days);
  const price = input.product.price ?? econ.avgPrice;
  if (price == null || input.product.cost == null || econ.feeRate == null) return null;
  return unitEconomics({
    price,
    cost: input.product.cost,
    feeRate: econ.feeRate,
    shippingPerUnit: econ.shippingPerUnit ?? 0,
    taxRate: (input.settings.taxPercent ?? 0) / 100,
    operatingCost: input.settings.operatingCost,
    targetMargin: input.settings.targetMarginPercent / 100,
  }).floor;
}

/** Só oferece o botão quando a trava de preço aceitaria o piso sugerido. */
function priceExecute(current: number | null, floor: number | null): Pick<PilotAction, "execute"> {
  if (current == null || floor == null) return {};
  const suggested = ceilCents(floor);
  return priceGuard({ current, proposed: suggested, floor: suggested }) == null
    ? { execute: { type: "PRICE", current, suggested } }
    : {};
}
