// Avisos do Mercado Livre (webhook) em frases simples para o Início.
// Puro: recebe as notificações guardadas e devolve o que mostrar, sem repetir o mesmo recurso.

export type StoredNotification = { topic: string; resource: string; createdAt: Date | string };

export type FeedKind = "question" | "order" | "claim" | "price" | "catalog" | "promotion" | "item" | "shipment" | "message" | "other";

export type FeedEntry = {
  kind: FeedKind;
  topic: string;
  resource: string;
  /** Código do anúncio, pedido ou pergunta tirado do recurso. */
  ref: string | null;
  title: string;
  href: string;
  at: string;
  /** Quantos avisos do ML vieram para o mesmo recurso (o ML repete). */
  repeats: number;
};

const TOPICS: Array<{ test: RegExp; kind: FeedKind; title: string; href: (ref: string | null) => string }> = [
  { test: /^questions$/, kind: "question", title: "Pergunta nova de comprador", href: () => "/" },
  { test: /^orders(_v2)?$/, kind: "order", title: "Venda nova ou pedido atualizado", href: () => "/pedidos" },
  { test: /^claims/, kind: "claim", title: "Reclamação aberta ou atualizada", href: () => "https://www.mercadolivre.com.br/vendas/reclamacoes" },
  { test: /^(items_prices|price_suggestion)$/, kind: "price", title: "Preço alterado ou sugestão de preço do ML", href: (ref) => (ref ? "/anuncios?item=" + ref : "/anuncios") },
  { test: /^catalog_item_competition/, kind: "catalog", title: "Mudou quem ganha o destaque no catálogo", href: (ref) => (ref ? "/anuncios?item=" + ref : "/anuncios") },
  { test: /^(public_candidates|public_offers|promotions?)/, kind: "promotion", title: "Convite para promoção", href: () => "/promocoes" },
  { test: /^(items|stock-locations|fbm_stock_operations|user-products-families)$/, kind: "item", title: "Anúncio ou estoque mudou no Mercado Livre", href: (ref) => (ref ? "/anuncios?item=" + ref : "/anuncios") },
  { test: /^shipments$/, kind: "shipment", title: "Envio atualizado", href: () => "/pedidos" },
  { test: /^messages/, kind: "message", title: "Mensagem de comprador", href: () => "https://www.mercadolivre.com.br/vendas/omni/lista" },
];

export function refFromResource(resource: string) {
  const m = /(MLB[A-Z]?\d+)|\/(?:orders|questions|claims|shipments|messages)\/(\d+)/i.exec(resource);
  return m ? (m[1] ?? m[2]).toUpperCase() : null;
}

export function buildFeed(rows: StoredNotification[], limit = 15): FeedEntry[] {
  const byResource = new Map<string, FeedEntry>();
  const sorted = [...rows].sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  for (const row of sorted) {
    const key = row.topic + "|" + row.resource;
    const existing = byResource.get(key);
    if (existing) {
      existing.repeats += 1;
      continue;
    }
    const def = TOPICS.find((t) => t.test.test(row.topic));
    const ref = refFromResource(row.resource);
    byResource.set(key, {
      kind: def?.kind ?? "other",
      topic: row.topic,
      resource: row.resource,
      ref,
      title: def?.title ?? "Aviso do Mercado Livre (" + row.topic + ")",
      href: def ? def.href(ref) : "/",
      at: new Date(row.createdAt).toISOString(),
      repeats: 1,
    });
  }
  return [...byResource.values()].slice(0, limit);
}
