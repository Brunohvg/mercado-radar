"use client";

import { useCallback, useEffect, useRef, useState } from "react";

type Order = {
  id: string;
  at: string;
  status: string;
  statusLabel: string;
  saleOrigin?: "without_ads" | "ads_direct" | "ads_indirect" | null;
  shipment: string | null;
  buyer: string | null;
  total: number;
  profit: number | null;
  items: Array<{ id: string; title: string; quantity: number; unitPrice: number; thumbnail: string | null }>;
};
type Payload = {
  checkedAt: string;
  syncError: string | null;
  today: {
    orders: number;
    units: number;
    revenue: number;
    profit: number | null;
    profitOrders: number;
    usualOrdersByNow: number;
    usualRevenueByNow: number;
  };
  orders: Order[];
};

const money = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
const REFRESH_MS = 3 * 60_000;
const time = (iso: string) => new Date(iso).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit", timeZone: "America/Sao_Paulo" });
const dayLabel = (iso: string) => {
  const d = new Date(iso).toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" });
  const today = new Date().toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" });
  const yesterday = new Date(Date.now() - 86_400_000).toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" });
  return d === today ? "Hoje" : d === yesterday ? "Ontem" : d;
};

const saleOriginLabel = {
  without_ads: "Sem Product Ads",
  ads_direct: "Ads direto",
  ads_indirect: "Ads indireto",
} as const;

function pace(t: Payload["today"]) {
  if (t.usualRevenueByNow <= 0) return t.orders ? "Primeiras vendas do período medido." : "Ainda sem vendas hoje.";
  const diff = Math.round(((t.revenue - t.usualRevenueByNow) / t.usualRevenueByNow) * 100);
  if (Math.abs(diff) < 10) return "No ritmo de sempre para este horário.";
  return diff > 0
    ? diff + "% acima do normal para este horário (média de " + money.format(t.usualRevenueByNow) + " até agora)."
    : Math.abs(diff) + "% abaixo do normal para este horário (média de " + money.format(t.usualRevenueByNow) + " até agora).";
}

/** Acompanhar vendas: pedidos de hoje, ritmo comparado aos outros dias e status de envio. */
export function LiveOrders() {
  const [data, setData] = useState<Payload | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const seen = useRef<Set<string> | null>(null);
  const [fresh, setFresh] = useState<Set<string>>(new Set());

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/ml/orders/live?refresh=1", { cache: "no-store" });
      const body = await res.json().catch(() => null);
      if (!res.ok || !body?.today) throw new Error(body?.error || "Não consegui ler os pedidos agora.");
      const ids = new Set<string>(body.orders.map((o: Order) => o.id));
      // Na primeira leitura nada é "novo"; depois, destaca o que chegou desde a última.
      if (seen.current) setFresh(new Set([...ids].filter((id) => !seen.current!.has(id))));
      seen.current = ids;
      setData(body);
      setError("");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Não consegui ler os pedidos agora.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") void load();
    }, REFRESH_MS);
    return () => clearInterval(timer);
  }, [load]);

  const t = data?.today;
  let lastDay = "";
  return (
    <section className="live-page">
      <header className="live-hero">
        <div>
          <p className="vr-eyebrow">Acompanhar vendas</p>
          <h1>{t ? (t.orders ? t.orders + (t.orders === 1 ? " venda hoje" : " vendas hoje") : "Nenhuma venda hoje ainda") : "Suas vendas de hoje"}</h1>
          <p className="live-lead">{t ? pace(t) : "Buscando seus pedidos no Mercado Livre…"}</p>
        </div>
        <div className="live-refresh">
          <span className={"live-dot" + (loading ? " is-loading" : "")} aria-hidden="true" />
          <small>{data ? "Atualizado às " + time(data.checkedAt) + " · a cada 3 min" : "Atualizando…"}</small>
          <button type="button" className="clean-secondary" disabled={loading} onClick={() => void load()}>
            {loading ? "Buscando…" : "Atualizar agora"}
          </button>
        </div>
      </header>

      {error && <p className="ads-note" role="alert">{error}</p>}
      {data?.syncError && <p className="ads-note">Não consegui buscar pedidos novos agora ({data.syncError}). Mostrando os já sincronizados.</p>}

      {t && (
        <section className="clean-kpi-grid live-kpis" aria-label="Hoje">
          <article className="clean-kpi-card">
            <i className="vr-chip vr-chip--blue" aria-hidden="true">R$</i>
            <span>Vendido hoje</span>
            <strong>{money.format(t.revenue)}</strong>
            <small>{t.orders} pedido(s) · {t.units} unidade(s)</small>
          </article>
          <article className="clean-kpi-card accent">
            <i className="vr-chip vr-chip--cyan" aria-hidden="true">$</i>
            <span>Lucro antes de Ads</span>
            <strong>{t.profit == null ? "A apurar" : money.format(t.profit)}</strong>
            <small>{t.profit == null ? "aparece quando houver custo cadastrado" : "de " + t.profitOrders + " pedido(s) com custo"}</small>
          </article>
          <article className="clean-kpi-card">
            <i className="vr-chip vr-chip--green" aria-hidden="true">↗</i>
            <span>Normal até agora</span>
            <strong>{money.format(t.usualRevenueByNow)}</strong>
            <small>média dos 7 dias anteriores neste horário</small>
          </article>
        </section>
      )}

      {data && (
        <section className="clean-panel live-orders-feed" aria-labelledby="live-feed-title">
          <h2 id="live-feed-title">Últimos pedidos</h2>
          {data.orders.some((o) => o.status === "paid") && <p className="live-origin-help">
            O Mercado Livre não informa a origem de cada pedido. Consulte os dados de publicidade do produto.
          </p>}
          {!data.orders.length && <p className="pub-empty">Nenhum pedido nos últimos 7 dias.</p>}
          <ol>
            {data.orders.map((o) => {
              const day = dayLabel(o.at);
              const header = day !== lastDay ? (lastDay = day) : null;
              const first = o.items[0];
              return (
                <li key={o.id} className={(o.status === "cancelled" ? "is-cancelled" : "") + (fresh.has(o.id) ? " is-new" : "")}>
                  {header && <p className="live-day">{header}</p>}
                  <div className="live-row">
                    <span className="live-time">{time(o.at)}</span>
                    {first?.thumbnail ? <img src={first.thumbnail} alt="" loading="lazy" /> : <span className="live-thumb" aria-hidden="true">{(first?.title ?? "?").slice(0, 1)}</span>}
                    <div className="live-what">
                      <strong title={first?.title}>
                        {fresh.has(o.id) && <em className="live-new">Nova</em>}
                        {first ? first.quantity + "× " + first.title : "Pedido " + o.id}
                      </strong>
                      <small>
                        {o.items.length > 1 ? "+" + (o.items.length - 1) + " item(ns) · " : ""}
                        {o.buyer ? o.buyer + " · " : ""}pedido {o.id}
                      </small>
                    </div>
                    <div className="live-tags">
                      <span className={"live-tag" + (o.status === "paid" ? " is-ok" : o.status === "cancelled" ? " is-risk" : "")}>{o.statusLabel}</span>
                      {o.status === "paid" && o.saleOrigin && <span className="live-tag live-origin">{saleOriginLabel[o.saleOrigin]}</span>}
                      {o.status === "paid" && first && /^MLB\d{6,20}$/.test(first.id) &&
                        <a className="live-ads-link" aria-label={"Ver Ads de " + first.title} href={"/publicidade?produto=" + encodeURIComponent(first.id)}>Ver Ads <span aria-hidden="true">↗</span></a>}
                      {o.shipment && <span className="live-tag is-brand">{o.shipment}</span>}
                    </div>
                    <div className="live-money">
                      <strong>{money.format(o.total)}</strong>
                      <small className={o.profit == null ? "" : o.profit < 0 ? "danger-value" : "good-value"}>
                        {o.profit == null ? "lucro a apurar" : money.format(o.profit) + " antes de Ads"}
                      </small>
                    </div>
                  </div>
                </li>
              );
            })}
          </ol>
        </section>
      )}
    </section>
  );
}
