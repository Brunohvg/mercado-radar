"use client";

import { useEffect, useState } from "react";
import { AccountHealth } from "@/components/account-health";
import { formatReputationPercent } from "@/lib/account-health";

type Tile = { key: string; label: string; value: string; sub: string; tone: "good" | "warn" | "risk" | "muted"; href?: string };

const money = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL", maximumFractionDigits: 0 });
const get = (url: string) => fetch(url, { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
const unavailable = (key: string, label: string, href?: string): Tile => ({
  key, label, value: "Não conferido", sub: "Dados indisponíveis nesta consulta", tone: "muted", href,
});
const LEVEL: Record<number, string> = { 1: "Vermelha", 2: "Laranja", 3: "Amarela", 4: "Verde-claro", 5: "Verde" };

/** Faixa de sinais da loja: reputação, MEI, dinheiro parado e devoluções. Cada um leva à tela certa. */
export function HomeSignals() {
  const [tiles, setTiles] = useState<Record<string, Tile>>({});
  const [openHealth, setOpenHealth] = useState(false);

  useEffect(() => {
    let alive = true;
    const set = (t: Tile) => alive && setTiles((s) => ({ ...s, [t.key]: t }));
    void get("/api/ml/account-health").then((b) => {
      const h = b?.health;
      if (!h) return set(unavailable("rep", "Reputação"));
      const positive = h.ratings?.positivePercent;
      const rates = new Map<string, number | null>(
        Array.isArray(h.metrics) ? h.metrics.map((m: { key: string; ratePercent: number | null }) => [m.key, m.ratePercent]) : [],
      );
      const noIssues = ["claims", "cancellations", "delayed"].every((key) => rates.get(key) === 0);
      const neutralOnly = positive === 0 && h.ratings?.neutralPercent === 100 && h.ratings?.negativePercent === 0;
      set({
        key: "rep",
        label: "Reputação",
        value: typeof h.levelLabel === "string" ? h.levelLabel : LEVEL[h.level] ?? "Não informada",
        sub: noIssues ? "0% em reclamações, cancelamentos e atrasos"
          : !neutralOnly && typeof positive === "number" && Number.isFinite(positive) && positive >= 0 && positive <= 100
            ? `${formatReputationPercent(positive)} de avaliações positivas`
            : h.level == null && h.levelLabel !== "Sem cor ainda" ? "Sem dado oficial nesta consulta" : "Cor informada pelo Mercado Livre",
        tone: h.tone ?? "muted",
      });
    });
    void get("/api/ml/mei").then((b) => {
      if (!b || typeof b.usedPercent !== "number") return set(unavailable("mei", "Teto do MEI", "/vendas#mei-title"));
      set({
        key: "mei",
        label: "Teto do MEI",
        value: `${Math.round(b.usedPercent)}%`,
        sub: b.fullYear ? `faltam ${money.format(b.remaining)} no ano` : "estimado; importe as vendas do ano",
        tone: b.status === "ok" ? "good" : b.status === "attention" ? "warn" : "risk",
        href: "/vendas#mei-title",
      });
    });
    void get("/api/ml/stock-money").then((b) => {
      if (!Number.isFinite(b?.capital?.stuck) || !Array.isArray(b?.rows)) return set(unavailable("stock", "Dinheiro parado", "/estoque"));
      const stuck = b.capital.stuck as number;
      const n = (b.rows as Array<{ flag: string | null }>).filter((r) => r.flag === "PARADO").length;
      set({
        key: "stock",
        label: "Dinheiro parado",
        value: money.format(stuck),
        sub: n ? `${n} produto(s) sem venda há 60+ dias` : "nada parado há 60+ dias",
        tone: stuck > 0 ? "warn" : "good",
        href: "/estoque",
      });
    });
    void get("/api/ml/returns-impact?days=90").then((b) => {
      if (!b || !Array.isArray(b.products)) return set(unavailable("ret", "Devoluções", "/vendas#returns-title"));
      const list = b.products as Array<{ causes?: Record<string, number> }>;
      const sum = (k: string) => list.reduce((s, p) => s + (p.causes?.[k] ?? 0), 0);
      const seller = sum("seller");
      const total = ["buyer", "shipping", "seller", "return", "other"].reduce((s, k) => s + sum(k), 0);
      set({
        key: "ret",
        label: "Devoluções",
        value: total ? `${total} pedido${total === 1 ? "" : "s"}` : list.length ? "Só reclamações" : "Nenhuma",
        sub: seller ? `${seller} por sua causa: podem pesar na reputação` : total ? "nenhuma por sua causa · 90 dias" : "nos últimos 90 dias",
        tone: seller ? "risk" : total ? "muted" : "good",
        href: "/vendas#returns-title",
      });
    });
    return () => {
      alive = false;
    };
  }, []);

  const order = ["rep", "mei", "stock", "ret"];
  return (
    <section className="home-signals" aria-labelledby="signals-title">
      <div className="home-section-head">
        <p className="vr-eyebrow">Sinais da loja</p>
        <h2 id="signals-title">Como está a saúde do negócio</h2>
      </div>
      <div className="home-signal-grid">
        {order.map((k) => {
          const t = tiles[k];
          if (!t) return <div key={k} className="home-signal is-loading" aria-hidden="true" />;
          const inner = (
            <>
              <span className="home-signal-label">
                <i className={"home-dot tone-" + t.tone} aria-hidden="true" />
                {t.label}
              </span>
              <strong>{t.value}</strong>
              <small>{t.sub}</small>
              <em aria-hidden="true">→</em>
            </>
          );
          return t.key === "rep" ? (
            <button key={k} type="button" className={"home-signal tone-" + t.tone} aria-expanded={openHealth} onClick={() => setOpenHealth((v) => !v)}>
              {inner}
            </button>
          ) : (
            <a key={k} className={"home-signal tone-" + t.tone} href={t.href}>
              {inner}
            </a>
          );
        })}
      </div>
      {openHealth ? <AccountHealth /> : null}
    </section>
  );
}
