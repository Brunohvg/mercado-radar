// "Pergunte ao Radar": responde perguntas do lojista com os números da própria loja.
// Puro e determinístico: entende a intenção, acha o produto e calcula. A IA (quando
// ligada) só reescreve em linguagem natural usando estes mesmos números.

import { formatReputationPercent, reputationPeriodLabel, type AccountHealth } from "@/lib/account-health";

export type ProductFact = {
  id: string;
  title: string;
  price: number | null;
  stock: number;
  /** Unidades vendidas nos últimos 30 dias (pedidos pagos). */
  units30: number;
  revenue30: number;
  /** Lucro por unidade antes da publicidade, quando o custo é conhecido. */
  profitPerUnit: number | null;
  cost: number | null;
  ads: {
    action: string;
    reason: string;
    daily: number;
    perUnit: number;
    acosTarget: number | null;
    evidence?: { directUnits: number; indirectUnits: number | null; spent: number } | null;
  } | null;
};

export type StoreFacts = {
  storeName: string;
  products: ProductFact[];
  /** Totais por período (dias) dos pedidos pagos. */
  totals: Record<7 | 30 | 90, { revenue: number; orders: number; units: number; profit: number | null; profitCoverage: number }>;
  /** Totais de calendário (horário de Brasília): hoje, ontem, este mês e mês passado. */
  calendar?: Partial<Record<CalendarKey, { revenue: number; orders: number; units: number; profit: number | null; profitCoverage: number }>>;
  leadTimeDays: number;
  historyComplete: boolean;
  /** Reputação oficial da conta, quando o ML respondeu. */
  reputation?: AccountHealth | null;
};

export type AssistantAnswer = {
  intent: "STOCK" | "ADS" | "ADS_ORIGIN" | "REVENUE" | "PROFIT" | "BEST" | "LOSS" | "TODAY" | "PRODUCT" | "REPUTATION" | "UNKNOWN";
  title: string;
  lines: string[];
  product?: { id: string; title: string } | null;
  /** Produtos parecidos quando a pergunta não deixa claro qual é. */
  candidates?: { id: string; title: string }[];
  link?: { href: string; label: string } | null;
};

const brl = (v: number) => v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const num = (v: number, d = 0) => v.toLocaleString("pt-BR", { maximumFractionDigits: d });
const norm = (s: string) =>
  s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
const STOP = new Set(
  "de da do das dos para pra com sem um uma o a os as e em no na nos nas que qual quanto quantos quantas meu minha meus minhas esse essa este esta isso produto produtos anuncio anuncios fazer faco devo vale pena preciso precisa estoque repor comprar ads publicidade dias dia semana mes faturamento faturei lucro margem vendi venda vendas ter tenho acha voce radar me diga sobre como esta estao".split(" "),
);

function tokens(s: string) {
  return norm(s)
    .replace(/[^a-z0-9º°\s]/g, " ")
    .split(/\s+/)
    .filter((t) => t.length >= 2 && !STOP.has(t));
}

/** Acha o produto citado. Devolve o melhor e, se houver empate, os parecidos. */
export function findProduct(question: string, products: ProductFact[]) {
  const idMatch = question.toUpperCase().match(/MLB-?\d+/);
  if (idMatch) {
    const id = idMatch[0].replace("-", "");
    const exact = products.find((p) => p.id === id);
    if (exact) return { product: exact, candidates: [] as ProductFact[] };
  }
  // "15 dias" é prazo, não parte do nome do produto.
  const q = tokens(question.replace(/\d{1,3}\s*(dias?|semanas?|meses|mes)\b/gi, " "));
  if (!q.length) return { product: null, candidates: [] as ProductFact[] };
  const scored = products
    .map((p) => {
      const t = new Set(tokens(p.title));
      const hits = q.filter((w) => t.has(w) || [...t].some((x) => x.length >= 4 && (x.startsWith(w) || w.startsWith(x))));
      // Desempate: a frase citada aparece no título (e melhor ainda, no começo dele).
      const phrase = hits.join(" ");
      const title = tokens(p.title).join(" ");
      const bonus = hits.length > 1 && title.includes(phrase) ? (title.startsWith(phrase) ? 0.3 : 0.2) : 0;
      return { p, score: hits.length / q.length + bonus, hits: hits.length };
    })
    .filter((s) => s.hits > 0)
    .sort((a, b) => b.score - a.score || b.p.units30 - a.p.units30);
  if (!scored.length) return { product: null, candidates: [] as ProductFact[] };
  const top = scored[0];
  const close = scored.filter((s) => s.score >= top.score - 0.0001);
  if (close.length > 1 && top.score < 1.2)
    return { product: null, candidates: close.slice(0, 5).map((s) => s.p) };
  return { product: top.p, candidates: close.slice(1, 4).map((s) => s.p) };
}

export type CalendarKey = "hoje" | "ontem" | "mes" | "mes-passado";
const CALENDAR_LABEL: Record<CalendarKey, string> = { hoje: "Hoje", ontem: "Ontem", mes: "Neste mês", "mes-passado": "No mês passado" };
const CALENDAR_NAME: Record<CalendarKey, string> = { hoje: "hoje", ontem: "ontem", mes: "este mês", "mes-passado": "o mês passado" };

/** "hoje", "ontem", "este mês", "mês passado": períodos de calendário, não os últimos N dias. */
export function detectCalendar(question: string): CalendarKey | null {
  const q = norm(question);
  if (/\b(mes passado|ultimo mes|mes anterior)\b/.test(q)) return "mes-passado";
  if (/\b(esse|este|neste|nesse|desse|deste) mes\b|\bno mes\b|\bdo mes\b/.test(q)) return "mes";
  if (/\bontem\b/.test(q)) return "ontem";
  if (/\bhoje\b/.test(q)) return "hoje";
  return null;
}

export function detectDays(question: string, fallback: number) {
  const q = norm(question);
  const m = q.match(/(\d{1,3})\s*(dias?|d\b)/);
  if (m) return Math.min(180, Math.max(1, Number(m[1])));
  if (/\bsemana\b/.test(q)) return 7;
  if (/\bquinzena\b/.test(q)) return 15;
  if (/\b(trimestre|3 meses|tres meses)\b/.test(q)) return 90;
  if (/\bmes\b/.test(q)) return 30;
  return fallback;
}

export function detectIntent(question: string): AssistantAnswer["intent"] {
  const q = norm(question);
  if (/\b(reputacao|termometro|cor da (minha )?conta|reclamac|cancelament|atrasad|mercadolider|medalha)/.test(q)) return "REPUTATION";
  if (/\b(organica?s?|organicos?)\b/.test(q) ||
      (/\b(vendas?|vendeu|vendi|compras?|pedido|origem)\b/.test(q) &&
        /\b(veio|vieram|saiu|foram?|atribui\w*|origem|sem|por)\b.{0,38}\b(ads|publicidade|patrocin\w*)\b/.test(q)))
    return "ADS_ORIGIN";
  if (/\b(estoque|repor|reposicao|comprar|compra|quantos? (preciso|devo)|acaba|durar)/.test(q)) return "STOCK";
  if (/\b(ads|publicidade|patrocin|impulsion|anunciar|anuncio pago|campanha|investir em anuncio|fazer (um )?anuncio)/.test(q)) return "ADS";
  if (/\b(prejuizo|perdendo|perda|nao da lucro|no vermelho)/.test(q)) return "LOSS";
  if (/\b(mais vend|campe|melhor(es)? produto|melhores|top)/.test(q)) return "BEST";
  if (/\b(lucro|margem|ganhei|ganho|sobrou|sobra)/.test(q)) return "PROFIT";
  if (/\b(fatur|receita|vendi|vendeu|vendas|quanto entrou)/.test(q)) return "REVENUE";
  if (/\b(o que (eu )?(faco|fazer)|hoje|prioridade|comecar|focar)/.test(q)) return "TODAY";
  return "UNKNOWN";
}

function stockAnswer(p: ProductFact, days: number, lead: number): AssistantAnswer {
  const daily = p.units30 / 30;
  if (daily <= 0)
    return {
      intent: "STOCK",
      title: p.title,
      product: { id: p.id, title: p.title },
      lines: [
        "Este produto não teve venda paga nos últimos 30 dias, então não dá para calcular o estoque pelo ritmo de vendas.",
        "Hoje você tem " + num(p.stock) + " unidade(s). Antes de comprar mais, veja se o anúncio precisa de ajuste de preço ou de fotos.",
      ],
      link: { href: "/melhorar-anuncio?item=" + p.id, label: "Revisar este anúncio" },
    };
  const need = Math.ceil(daily * days);
  const buy = Math.max(0, need - p.stock);
  const lasts = Math.floor(p.stock / daily);
  const lines = [
    "Você vende em média " + num(daily, 1) + " unidade(s) por dia (" + num(p.units30) + " nos últimos 30 dias).",
    "Para " + days + " dias de venda são necessárias " + num(need) + " unidades. Você tem " + num(p.stock) + ", que duram cerca de " + num(lasts) + " dia(s).",
    buy > 0
      ? "Compre " + num(buy) + " unidade(s)" + (p.cost != null ? ", cerca de " + brl(buy * p.cost) + " pelo custo cadastrado" : "") + "."
      : "Não precisa comprar agora: o estoque atual cobre os " + days + " dias.",
  ];
  if (buy > 0 && lead > 0 && lasts <= lead)
    lines.push("Atenção: o fornecedor leva cerca de " + lead + " dias para entregar e o estoque acaba antes disso. Faça o pedido hoje.");
  return {
    intent: "STOCK",
    title: p.title,
    product: { id: p.id, title: p.title },
    lines,
    link: { href: "/reposicao", label: "Montar pedido de compra" },
  };
}

function adsAnswer(p: ProductFact): AssistantAnswer {
  const base = { intent: "ADS" as const, title: p.title, product: { id: p.id, title: p.title }, link: { href: "/publicidade", label: "Abrir Publicidade" } };
  if (!p.ads)
    return { ...base, lines: ["Ainda não tenho a análise de publicidade deste produto. Abra Publicidade e clique em Reavaliar."] };
  const a = p.ads;
  const verdict: Record<string, string> = {
    "Testar Ads": "Sim, vale testar um anúncio pago.",
    "Aumentar orçamento": "Sim. O anúncio que já existe dá lucro e pode receber mais verba.",
    Manter: "Pode manter como está.",
    "Pausar e revisar": "Vale pausar ou revisar antes de investir mais.",
    "Revisar oferta": "Ainda não. Primeiro ajuste o anúncio: as pessoas visitam, mas pouca gente compra.",
    "Sem aporte": "Não agora.",
    "Aguardar dados": "Ainda não dá para decidir com segurança.",
  };
  const lines = [verdict[a.action] ?? a.action, a.reason];
  if (a.action === "Testar Ads" && a.daily > 0)
    lines.push(
      "Como configurar: orçamento de " + brl(a.daily) + " por dia durante 7 dias (até " + brl(a.daily * 7) + ")" +
        (a.acosTarget != null ? " e ACOS máximo de " + num(a.acosTarget, 1) + "%" : "") +
        ". ACOS é quanto do valor da venda vai para o anúncio.",
    );
  if (a.evidence) lines.push("Em 30 dias: " + brl(a.evidence.spent) + " em Ads, " + num(a.evidence.directUnits) +
    " unidade(s) atribuída(s) diretamente; " + (a.evidence.indirectUnits == null ? "indiretas não informadas" :
    num(a.evidence.indirectUnits) + " atribuída(s) indiretamente em outros produtos") + ".");
  if (p.profitPerUnit != null)
    lines.push("Cada venda deste produto deixa " + brl(p.profitPerUnit) + " de lucro antes do anúncio.");
  return { ...base, lines };
}

/** Responde com os dados da loja. Nunca inventa número: sem dado, diz o que falta. */
export function answerQuestion(question: string, facts: StoreFacts): AssistantAnswer {
  const intent = detectIntent(question);
  const { product, candidates } = findProduct(question, facts.products);
  const ask = (lines: string[]): AssistantAnswer => ({
    intent,
    title: "Qual produto?",
    lines,
    candidates: candidates.map((c) => ({ id: c.id, title: c.title })),
  });

  if (intent === "ADS_ORIGIN") {
    const evidence = product?.ads?.evidence;
    return {
      intent,
      title: "Origem da venda",
      lines: [
        "O Mercado Ads informa totais, mas não identifica se um pedido específico veio de publicidade. Sem confirmação, o Radar não marca o pedido como orgânico.",
        ...(evidence && product ? ["Para " + product.title + ", o Mercado Ads informa " + num(evidence.directUnits) +
          " unidade(s) atribuída(s) diretamente nos últimos 30 dias. Esse total não identifica o seu pedido."] : []),
      ],
      link: { href: "/publicidade", label: "Conferir em Publicidade" },
    };
  }

  if (intent === "STOCK") {
    const days = detectDays(question, 15);
    if (product) return stockAnswer(product, days, facts.leadTimeDays);
    if (candidates.length) return ask(["Encontrei mais de um produto parecido. Qual deles?"]);
    const daily = facts.products
      .filter((p) => p.units30 > 0)
      .map((p) => ({ p, lasts: p.stock / (p.units30 / 30) }))
      .filter((x) => x.lasts < days)
      .sort((a, b) => a.lasts - b.lasts)
      .slice(0, 5);
    return {
      intent,
      title: "Estoque para " + days + " dias",
      lines: daily.length
        ? ["Estes produtos não chegam a " + days + " dias com o estoque atual:", ...daily.map((x) => "• " + x.p.title + ": dura cerca de " + num(Math.floor(x.lasts)) + " dia(s). Compre " + num(Math.max(0, Math.ceil((x.p.units30 / 30) * days) - x.p.stock)) + " un.")]
        : ["Todos os produtos com venda têm estoque para pelo menos " + days + " dias."],
      link: { href: "/reposicao", label: "Montar pedido de compra" },
    };
  }

  if (intent === "ADS") {
    if (product) return adsAnswer(product);
    if (candidates.length) return ask(["Encontrei mais de um produto parecido. Qual deles?"]);
    const good = facts.products.filter((p) => p.ads && ["Testar Ads", "Aumentar orçamento"].includes(p.ads.action));
    const bad = facts.products.filter((p) => p.ads?.action === "Pausar e revisar");
    return {
      intent,
      title: "Onde vale anunciar",
      lines: [
        good.length ? "Vale investir em: " + good.slice(0, 5).map((p) => p.title).join("; ") + "." : "Nenhum produto está pronto para receber anúncio pago agora.",
        ...(bad.length ? ["Pause ou revise: " + bad.slice(0, 5).map((p) => p.title).join("; ") + "."] : []),
      ],
      link: { href: "/publicidade", label: "Abrir Publicidade" },
    };
  }

  if (intent === "REVENUE" || intent === "PROFIT") {
    const days = detectDays(question, 30);
    const period = days <= 7 ? 7 : days <= 30 ? 30 : 90;
    if (product) {
      const lines = [
        "Nos últimos 30 dias: " + num(product.units30) + " unidade(s) vendidas, " + brl(product.revenue30) + " em vendas.",
      ];
      if (product.profitPerUnit != null)
        lines.push("Lucro antes de anúncios: cerca de " + brl(product.profitPerUnit * product.units30) + " (" + brl(product.profitPerUnit) + " por venda).");
      else lines.push("Cadastre o custo deste produto para eu calcular o lucro.");
      // Por produto só tenho os últimos 30 dias: não respondo "ontem" com o número do mês.
      const askedCal = detectCalendar(question);
      if (askedCal) {
        lines.unshift("Por produto eu só tenho os últimos 30 dias. Para " + CALENDAR_NAME[askedCal] + ", abra Vendas e lucro nesse período.");
        return { intent, title: product.title, product: { id: product.id, title: product.title }, lines, link: { href: "/vendas?periodo=" + askedCal, label: "Ver vendas de " + CALENDAR_NAME[askedCal].replace(/^o /, "") } };
      }
      return { intent, title: product.title, product: { id: product.id, title: product.title }, lines, link: { href: "/vendas", label: "Ver vendas" } };
    }
    const cal = detectCalendar(question);
    const calTotals = cal ? facts.calendar?.[cal] : undefined;
    const t = calTotals ?? facts.totals[period as 7 | 30 | 90];
    const lines = [
      (calTotals && cal ? CALENDAR_LABEL[cal] : "Nos últimos " + period + " dias") + " você vendeu " + brl(t.revenue) + " em " + num(t.orders) + " pedido(s) (" + num(t.units) + " unidades).",
    ];
    if (t.profit != null)
      lines.push(
        "Lucro conhecido: " + brl(t.profit) + (t.profitCoverage < 100 ? " (só dos pedidos com custo, " + num(t.profitCoverage) + "% das vendas)." : "."),
      );
    if (!calTotals && period !== days) lines.push("Mostrei o período de " + period + " dias, o mais próximo do que você pediu.");
    if (intent === "PROFIT" && t.profit == null) lines.push("Ainda não há pedidos com custo neste período para calcular o lucro.");
    if (!facts.historyComplete) lines.push("O histórico de pedidos não está completo. Clique em Atualizar dados no Início.");
    return { intent, title: intent === "PROFIT" ? "Lucro" : "Faturamento", lines, link: { href: calTotals && cal ? "/vendas?periodo=" + cal : "/vendas", label: "Ver vendas e lucro" } };
  }

  if (intent === "BEST") {
    const top = [...facts.products].sort((a, b) => b.revenue30 - a.revenue30).filter((p) => p.units30 > 0).slice(0, 5);
    return {
      intent,
      title: "Mais vendidos em 30 dias",
      lines: top.length ? top.map((p, i) => i + 1 + ". " + p.title + ": " + brl(p.revenue30) + " (" + num(p.units30) + " un.)") : ["Ainda não há vendas pagas nos últimos 30 dias."],
      link: { href: "/vendas", label: "Ver vendas" },
    };
  }

  if (intent === "LOSS") {
    const loss = facts.products.filter((p) => p.profitPerUnit != null && p.profitPerUnit <= 0 && p.units30 > 0);
    return {
      intent,
      title: "Produtos no prejuízo",
      lines: loss.length
        ? loss.slice(0, 6).map((p) => "• " + p.title + ": perde " + brl(Math.abs(p.profitPerUnit!)) + " por venda.")
        : ["Nenhum produto com custo cadastrado está dando prejuízo."],
      link: { href: "/vendas", label: "Ver vendas e lucro" },
    };
  }

  if (product) {
    const a = adsAnswer(product);
    const s = stockAnswer(product, 15, facts.leadTimeDays);
    return { intent: "PRODUCT", title: product.title, product: a.product, lines: [s.lines[0], s.lines[s.lines.length - 1], a.lines[0]], link: { href: "/anuncios", label: "Abrir anúncios" } };
  }

  if (intent === "REPUTATION") {
    const rep = facts.reputation;
    if (!rep) return { intent, title: "Reputação", lines: ["Não consegui ler sua reputação no Mercado Livre agora. Tente de novo em alguns minutos."], link: null };
    const lines = [rep.headline];
    const neutralOnly = rep.ratings.positivePercent === 0 && rep.ratings.neutralPercent === 100 && rep.ratings.negativePercent === 0;
    if (!neutralOnly && rep.ratings.positivePercent !== null)
      lines.push(formatReputationPercent(rep.ratings.positivePercent) + " de avaliações positivas (indicador separado do termômetro).");
    for (const m of rep.metrics) {
      const period = reputationPeriodLabel(m.period);
      const rate = m.ratePercent !== null ? formatReputationPercent(m.ratePercent) : "taxa não informada";
      lines.push(m.name + ": " + rate + (m.count !== null ? " (" + m.count + " caso(s) informado(s))" : "") + (period ? " · " + period.toLowerCase() : "") + ".");
    }
    if (rep.realLevel) lines.push("O Mercado Livre também informou uma cor diferente sem a proteção.");
    if (rep.metrics.length === 0) lines.push("Os indicadores de reclamações, cancelamentos e atrasos não vieram nesta consulta.");
    return { intent, title: "Sua reputação: " + rep.levelLabel, lines, link: { href: "https://vendedores.mercadolivre.com.br/reputacao#from=seller-menu", label: "Conferir no Mercado Livre" } };
  }

  if (intent === "TODAY") {
    const lines: string[] = [];
    const out = facts.products.filter((p) => p.units30 > 0 && p.stock / (p.units30 / 30) < Math.max(7, facts.leadTimeDays));
    if (out.length) lines.push("Repor estoque: " + out.slice(0, 3).map((p) => p.title).join("; ") + ".");
    const pause = facts.products.filter((p) => p.ads?.action === "Pausar e revisar");
    if (pause.length) lines.push("Pausar anúncio pago que dá prejuízo: " + pause.slice(0, 3).map((p) => p.title).join("; ") + ".");
    const test = facts.products.filter((p) => p.ads && ["Testar Ads", "Aumentar orçamento"].includes(p.ads.action));
    if (test.length) lines.push("Investir em anúncio: " + test.slice(0, 3).map((p) => p.title).join("; ") + ".");
    const noCost = facts.products.filter((p) => p.cost == null && p.units30 > 0);
    if (noCost.length) lines.push("Cadastrar o custo de " + noCost.length + " produto(s) que vendem, para saber o lucro real.");
    return { intent, title: "O que fazer hoje", lines: lines.length ? lines : ["Nada urgente hoje. Sua loja está em dia."], link: null };
  }

  return {
    intent: "UNKNOWN",
    title: "Posso ajudar com isto",
    lines: [
      "Pergunte, por exemplo: \"quanto preciso de estoque de cola quente para 15 dias?\", \"vale fazer anúncio pago no arame 22?\", \"quanto faturei nos últimos 7 dias?\" ou \"quais produtos dão prejuízo?\".",
    ],
    candidates: candidates.map((c) => ({ id: c.id, title: c.title })),
  };
}
