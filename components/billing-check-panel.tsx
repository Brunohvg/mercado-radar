"use client";

import { useEffect, useState } from "react";
import type { BillingCheck, BillingGroup } from "@/lib/billing-check";
import { BILLING_HELP } from "@/lib/fees-glossary";

type Payload = {
  key: string;
  status: string | null;
  dateFrom: string | null;
  dateTo: string | null;
  total: number;
  groups: BillingGroup[];
  periods: Array<{ key: string; status: string }>;
  check: BillingCheck;
};

const money = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
const signed = (v: number) => (v < 0 ? "−" : "+") + money.format(Math.abs(v));
const day = (d: string | null) => (d ? new Date(d + "T12:00:00").toLocaleDateString("pt-BR", { day: "2-digit", month: "short" }).replace(".", "") : "");
const monthShort = (k: string) => {
  const t = new Date(k + "T12:00:00").toLocaleDateString("pt-BR", { month: "short", year: "2-digit" }).replace(".", "").replace(" de ", "/");
  return t.charAt(0).toUpperCase() + t.slice(1);
};

/** Confere o lucro do Radar com o que o Mercado Livre cobrou de fato na fatura. */
export function BillingCheckPanel() {
  const [key, setKey] = useState("");
  const [data, setData] = useState<Payload | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError("");
    fetch("/api/ml/billing-check" + (key ? "?key=" + encodeURIComponent(key) : ""), { cache: "no-store" })
      .then(async (r) => {
        const b = await r.json().catch(() => null);
        if (!r.ok || !b?.check || !Array.isArray(b.groups)) throw new Error(b?.error ?? "Não consegui ler a fatura do Mercado Livre agora.");
        if (alive) setData(b as Payload);
      })
      .catch((e) => alive && setError(e instanceof Error ? e.message : "Não consegui ler a fatura do Mercado Livre agora."))
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [key]);

  const c = data?.check;
  const charged = data ? data.groups.reduce((s, g) => s + Math.max(0, g.amount), 0) : 0;
  const diffTone = !c ? "" : Math.abs(c.difference) < 1 ? "is-ok" : c.difference > 0 ? "is-risk" : "is-good";

  return (
    <section className="clean-panel rc-panel" aria-labelledby="billing-title" aria-busy={loading}>
      <header className="rc-head">
        <div>
          <p className="rc-kicker">Fatura do Mercado Livre</p>
          <h3 id="billing-title">Lucro conferido com a fatura</h3>
          <p className="rc-sub">
            {data ? `${day(data.dateFrom)} a ${day(data.dateTo)} · ${data.status === "OPEN" ? "fatura em aberto, pode mudar até fechar" : "fatura fechada"}` : "O que o Mercado Livre cobrou de fato, comparado com o que o Radar calculou."}
          </p>
        </div>
        {data && data.periods.length > 1 ? (
          <div className="rc-tabs" role="group" aria-label="Mês da fatura">
            {[...data.periods].reverse().map((p) => (
              <button key={p.key} type="button" aria-pressed={p.key === data.key} disabled={loading} onClick={() => setKey(p.key)}>
                {monthShort(p.key)}
                {p.status === "OPEN" ? <i>aberta</i> : null}
              </button>
            ))}
          </div>
        ) : null}
      </header>

      {error ? <p className="rc-empty">{error}</p> : null}
      {!error && !data ? <p className="rc-empty">Lendo a fatura…</p> : null}

      {!error && data && c ? (
        <>
          <div className="rc-kpis">
            <div className="rc-kpi">
              <span>Total da fatura</span>
              <strong>{money.format(data.total)}</strong>
              <small>tarifas, envios e publicidade</small>
            </div>
            <div className={"rc-kpi " + diffTone}>
              <span>Fatura × Radar</span>
              <strong>{c.ordersMatched ? (Math.abs(c.difference) < 1 ? "Bateu" : signed(c.difference)) : "—"}</strong>
              <small>
                {!c.ordersMatched
                  ? "nenhum pedido desta fatura no Radar"
                  : Math.abs(c.difference) < 1
                    ? "o Radar calculou certo"
                    : c.difference > 0
                      ? "o ML cobrou mais do que o Radar contava"
                      : "o ML cobrou menos do que o Radar contava"}
              </small>
            </div>
            <div className="rc-kpi">
              <span>Lucro pela fatura</span>
              <strong>{c.realProfit != null ? money.format(c.realProfit) : "—"}</strong>
              <small>{c.realProfit != null && c.radarProfit != null ? `Radar dizia ${money.format(c.radarProfit)}` : "falta custo de alguns produtos"}</small>
            </div>
            <div className="rc-kpi">
              <span>Pedidos conferidos</span>
              <strong>{c.ordersMatched}</strong>
              <small>de {c.ordersBilled} cobrados nesta fatura</small>
            </div>
          </div>

          <div className="rc-cols">
            <div className="rc-block">
              <h4>Para onde foi o dinheiro</h4>
              <ul className="rc-groups">
                {data.groups.map((g) => (
                  <li key={g.kind}>
                    <details>
                      <summary>
                        <span className="rc-group-name">{g.label}</span>
                        <b>{money.format(g.amount)}</b>
                        <span className="rc-bar" aria-hidden="true">
                          <i className={"k-" + g.kind} style={{ width: `${charged ? Math.max(2, (Math.max(0, g.amount) / charged) * 100) : 0}%` }} />
                        </span>
                      </summary>
                      <p className="rc-help">{BILLING_HELP[g.kind]}</p>
                      <ul className="rc-lines">
                        {g.lines.map((l, i) => (
                          <li key={l.label + i}>
                            <span>{l.label}</span>
                            <b className={l.amount < 0 ? "is-good" : ""}>{l.amount < 0 ? signed(l.amount) : money.format(l.amount)}</b>
                          </li>
                        ))}
                      </ul>
                    </details>
                  </li>
                ))}
              </ul>
              <p className="rc-note">Toque num grupo para ver as cobranças e bonificações dele.</p>
            </div>

            <div className="rc-block">
              <h4>Pedidos com maior diferença</h4>
              {c.biggestGaps.length ? (
                <>
                  <ul className="rc-orders">
                    {c.biggestGaps.map((g) => (
                      <li key={g.mlOrderId}>
                        <a href={`https://www.mercadolivre.com.br/vendas/${g.mlOrderId}/detalhe`} target="_blank" rel="noreferrer">
                          <span className="rc-order-id">Pedido …{g.mlOrderId.slice(-6)}</span>
                          <small>Radar {money.format(g.radarCost)} · fatura {money.format(g.billedCost)}</small>
                        </a>
                        <b className={g.gap > 0 ? "rc-pill is-risk" : "rc-pill is-good"}>{signed(g.gap)}</b>
                      </li>
                    ))}
                  </ul>
                  <p className="rc-note">Tarifa + frete cobrados no pedido menos o que o Radar calculou. Vermelho: o ML cobrou mais.</p>
                </>
              ) : (
                <p className="rc-empty">{c.ordersMatched ? "Nenhum pedido com diferença acima de R$ 0,50." : "Atualize as vendas para conferir pedido a pedido."}</p>
              )}
            </div>
          </div>
        </>
      ) : null}
    </section>
  );
}
