// Onde está o dinheiro da loja: curva ABC do faturamento e estoque parado (dinheiro empatado).
// Puro: usa só vendas importadas e o custo cadastrado; sem custo, o valor parado fica em branco.

export type StockProduct = {
  mlItemId: string;
  title: string;
  status: string;
  price: number | null;
  stock: number;
  /** Custo líquido por unidade anunciada, quando cadastrado. */
  netCost: number | null;
  listingCreatedAt: Date | null;
  permalink?: string | null;
  thumbnail?: string | null;
};

export type StockSales = { mlItemId: string; units: number; revenue: number; profit: number | null; lastSaleAt: Date | null };

export type AbcClass = "A" | "B" | "C";
export type StockFlag = "PARADO" | "LENTO" | null;

export type StockRow = {
  mlItemId: string;
  title: string;
  status: string;
  permalink: string | null;
  thumbnail: string | null;
  abc: AbcClass | null;
  revenue: number;
  revenueShare: number;
  units: number;
  profit: number | null;
  stock: number;
  capital: number | null;
  coverDays: number | null;
  daysSinceSale: number | null;
  flag: StockFlag;
  action: string | null;
};

export type StockMoney = {
  days: number;
  rows: StockRow[];
  abc: Record<AbcClass, { products: number; revenue: number; share: number }>;
  /** Quantos % dos produtos que venderam fazem 80% do faturamento. */
  topShareOfProducts: number;
  capital: { total: number; stuck: number; slow: number; withoutCost: number };
};

const DAY = 86_400_000;
const r2 = (v: number) => Math.round(v * 100) / 100;
export const STUCK_DAYS = 60;
export const SLOW_COVER_DAYS = 120;

export function stockMoney(products: StockProduct[], sales: StockSales[], now: Date, days = 90): StockMoney {
  const byId = new Map(sales.map((s) => [s.mlItemId, s]));
  const total = sales.reduce((s, x) => s + Math.max(0, x.revenue), 0);

  // Curva ABC pelo faturamento do período: A até 80% acumulado, B até 95%, C o resto.
  const ranked = [...sales].filter((s) => s.revenue > 0).sort((a, b) => b.revenue - a.revenue);
  const abcOf = new Map<string, AbcClass>();
  let acc = 0;
  for (const s of ranked) {
    const before = total ? acc / total : 0;
    abcOf.set(s.mlItemId, before < 0.8 ? "A" : before < 0.95 ? "B" : "C");
    acc += s.revenue;
  }

  const rows: StockRow[] = products.map((p) => {
    const s = byId.get(p.mlItemId);
    const units = s?.units ?? 0;
    const daily = units / days;
    const capital = p.netCost != null && p.stock > 0 ? r2(p.netCost * p.stock) : p.stock > 0 ? null : 0;
    const lastSale = s?.lastSaleAt ?? null;
    const daysSinceSale = lastSale ? Math.floor((now.getTime() - lastSale.getTime()) / DAY) : null;
    // Sem data de publicação não dá para saber se é novo: não marca como parado.
    const ageDays = p.listingCreatedAt ? (now.getTime() - p.listingCreatedAt.getTime()) / DAY : 0;
    const coverDays = p.stock > 0 && daily > 0 ? Math.round(p.stock / daily) : null;
    let flag: StockFlag = null;
    // Anúncio novo (menos de 30 dias) ainda não teve tempo de vender: não marca.
    if (p.stock > 0 && ageDays >= 30) {
      if (units === 0 || (daysSinceSale != null && daysSinceSale >= STUCK_DAYS)) flag = "PARADO";
      else if (coverDays != null && coverDays > SLOW_COVER_DAYS) flag = "LENTO";
    }
    const action =
      flag === "PARADO"
        ? p.status === "active"
          ? "Não compre mais. Faça uma promoção ou um kit para girar; se em 30 dias não vender, liquide."
          : "Está pausado com estoque: reative com preço de promoção ou liquide para recuperar o dinheiro."
        : flag === "LENTO"
          ? `O estoque dura ${(coverDays ?? 0) > 365 ? "mais de um ano" : `uns ${Math.floor((coverDays ?? 0) / 30)} meses`}. Segure as compras e teste um preço um pouco menor ou um kit.`
          : null;
    return {
      mlItemId: p.mlItemId,
      title: p.title,
      status: p.status,
      permalink: p.permalink ?? null,
      thumbnail: p.thumbnail ?? null,
      abc: abcOf.get(p.mlItemId) ?? null,
      revenue: r2(s?.revenue ?? 0),
      revenueShare: total ? r2(((s?.revenue ?? 0) / total) * 100) : 0,
      units,
      profit: s?.profit ?? null,
      stock: p.stock,
      capital,
      coverDays,
      daysSinceSale,
      flag,
      action,
    };
  });

  const abc = { A: { products: 0, revenue: 0, share: 0 }, B: { products: 0, revenue: 0, share: 0 }, C: { products: 0, revenue: 0, share: 0 } };
  for (const s of ranked) {
    const c = abc[abcOf.get(s.mlItemId)!];
    c.products += 1;
    c.revenue = r2(c.revenue + s.revenue);
  }
  for (const k of ["A", "B", "C"] as const) abc[k].share = total ? r2((abc[k].revenue / total) * 100) : 0;

  const withStock = rows.filter((r) => r.stock > 0);
  return {
    days,
    rows,
    abc,
    topShareOfProducts: ranked.length ? r2((abc.A.products / ranked.length) * 100) : 0,
    capital: {
      total: r2(withStock.reduce((s, r) => s + (r.capital ?? 0), 0)),
      stuck: r2(withStock.filter((r) => r.flag === "PARADO").reduce((s, r) => s + (r.capital ?? 0), 0)),
      slow: r2(withStock.filter((r) => r.flag === "LENTO").reduce((s, r) => s + (r.capital ?? 0), 0)),
      withoutCost: withStock.filter((r) => r.capital == null).length,
    },
  };
}
