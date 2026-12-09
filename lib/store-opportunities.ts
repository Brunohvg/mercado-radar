export const OPPORTUNITY_DAYS = 30;

export type StoreProduct = {
  id: string;
  title: string;
  status: string;
  stock: number;
  cost: number | null;
};
export type StoreSalesRow = { itemId: string; orderId: string; units: number };
export type StoreIdea = {
  kind: "EYELET" | "FLORAL" | "REPEAT";
  sourceId: string;
  sourceTitle: string;
  orderCount: number;
  soldUnits: number;
  stock: number;
  title: string;
  next: string;
  search: string;
  baseCost: number | null;
};

const normalize = (text: string) => text.normalize("NFD")
  .replace(/[\u0300-\u036f]/g, "").toLowerCase();

function propose(product: StoreProduct) {
  const title = normalize(product.title);
  if (/\b(?:ilhos|ilhoses)\b/.test(title) && !/\bmatri(?:z|zes)\b/.test(title)) {
    const number = title.match(/\bn[º°o.]?\s*(\d{1,3})\b/i)?.[1];
    return {
      kind: "EYELET" as const,
      title: "Teste um kit de ilhós com matriz",
      next: "Teste uma amostra de matriz no seu ilhós e confirme a compatibilidade com o aplicador antes de cotar um lote.",
      search: "matriz para ilhós" + (number ? " nº " + number : ""),
    };
  }
  if (/\barames? encapados?\b/.test(title) && !/\bfitas? flor(?:al|ais)\b/.test(title)) {
    return { kind: "FLORAL" as const, title: "Teste arame encapado com fita floral",
      next: "Monte uma amostra combinando bitola, comprimento e cor. Confirme o custo do kit e compare com ofertas de composição parecida.",
      search: "fita floral para arame encapado" };
  }
  if (/\b(?:kits?|pacotes?|lotes?|caixas?)\b|\b\d+\s*(?:unidades?|und|pecas?|rolos?)\b/.test(title)) return null;
  return { kind: "REPEAT" as const, title: "Estude uma embalagem com duas unidades de venda",
    next: "Confira se você já vende essa quantidade. Se ainda não vende, teste duas unidades do anúncio atual em um único pacote, sem comprar estoque adicional para o teste.",
    search: product.title };
}

export function buildStoreIdeas(products: StoreProduct[], sales: StoreSalesRow[]): StoreIdea[] {
  const evidence = new Map<string, {orders: Set<string>; units: number}>();
  for (const row of sales) {
    if (!Number.isSafeInteger(row.units) || row.units <= 0 || !row.orderId) continue;
    const sample = evidence.get(row.itemId) ?? {orders: new Set<string>(), units: 0};
    sample.orders.add(row.orderId);
    sample.units += row.units;
    evidence.set(row.itemId, sample);
  }
  const ranked = products
    .filter(p => p.status === "active" && p.stock > 0 && (evidence.get(p.id)?.orders.size ?? 0) >= 2)
    .sort((a, b) => evidence.get(b.id)!.orders.size - evidence.get(a.id)!.orders.size ||
      evidence.get(b.id)!.units - evidence.get(a.id)!.units || a.id.localeCompare(b.id));
  const used = new Set<string>();
  const results: StoreIdea[] = [];
  // Prefer specific complements with sales support over generic bundle scenarios.
  for (const kind of ["EYELET", "FLORAL", "REPEAT"]) {
    for (const p of ranked) {
      const idea = propose(p);
      if (!idea || idea.kind !== kind || (kind === "REPEAT" && p.stock < 2)) continue;
      const family = idea.kind === "REPEAT" ? normalize(p.title).replace(/\d/g, "").replace(/\s+/g," ").trim() : idea.kind;
      if (used.has(family)) continue;
      if (kind === "EYELET") {
        const size = idea.search.match(/(\d+)$/)?.[1];
        const alreadyListed = products.some(other => {
          const label = normalize(other.title);
          return other.id !== p.id && other.status === "active" && /\bilhos\b/.test(label) &&
            /\bmatri(?:z|zes)\b/.test(label) && (!size || new RegExp("\\b" + size + "\\b").test(label));
        });
        if (alreadyListed) continue;
      }
      if (kind === "FLORAL" && products.some(other => {
        const label = normalize(other.title);
        return other.id !== p.id && other.status === "active" && /\barames? encapados?\b/.test(label) &&
          /\bfitas? flor(?:al|ais)\b/.test(label);
      })) continue;
      used.add(family);
      const sample = evidence.get(p.id)!;
      results.push({ ...idea, sourceId:p.id, sourceTitle:p.title, orderCount:sample.orders.size,
        soldUnits:sample.units, stock:p.stock,
        baseCost:p.cost == null || !Number.isFinite(p.cost) || p.cost < 0 ? null :
          Math.round(p.cost * (idea.kind === "REPEAT" ? 2 : 1) * 100) / 100 });
      if (results.length === 3) return results;
    }
  }
  return results;
}

export function storePurchaseCeiling(input: {
  price: number | null; fee: number | null; shipping: number | null;
  tax: number | null; operating: number | null; margin: number | null; baseCost: number | null;
}) {
  const {price, fee, shipping, tax, operating, margin, baseCost} = input;
  if (price == null || price <= 0 || fee == null || shipping == null || tax == null || operating == null ||
      margin == null || [price, fee, shipping, tax, operating, margin].some(n => !Number.isFinite(n) || n < 0) ||
      margin > 100 || tax > 100 ||
      [price, fee, shipping, operating].some(n => n > 10_000_000 || Math.abs(n * 100 - Math.round(n * 100)) > 1e-6)) return null;
  const cents = (value: number) => Math.round(value * 100);
  const p = cents(price);
  const ceiling = p - cents(fee) - cents(shipping) - cents(operating) -
    Math.ceil(p * tax / 100 - 1e-9) - Math.ceil(p * margin / 100 - 1e-9);
  return {
    viable: ceiling > 0,
    total: Math.max(0, ceiling) / 100,
    remaining: baseCost == null || !Number.isFinite(baseCost) || baseCost < 0
      ? null : (ceiling - cents(baseCost)) / 100,
  };
}
