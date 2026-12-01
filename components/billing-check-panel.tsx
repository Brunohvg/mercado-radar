"use client";

import { useEffect, useState } from "react";
import type { BillingCheck } from "@/lib/billing-check";

type Payload = {
  key: string;
  status: string | null;
  dateFrom: string | null;
  dateTo: string | null;
  total: number;
  lines: Array<{ label: string; amount: number }>;
  periods: Array<{ key: string; status: string }>;
  check: BillingCheck;
};

const money = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
const day = (d: string | null) => (d ? new Date(d + "T12:00:00").toLocaleDateString("pt-BR", { day: "2-digit", month: "short" }) : "");
const month = (k: string) => {
  const t = new Date(k + "T12:00:00").toLocaleDateString("pt-BR", { month: "long", year: "numeric" });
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
        if (!r.ok || !b?.check) throw new Error(b?.error ?? "Não consegui ler a fatura do Mercado Livre agora.");
        if (alive) setData(b as Payload);
      })
      .catch((e) => alive && setError(e instanceof Error ? e.message : "Não consegui ler a fatura do Mercado Livre agora."))
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [key]);

  const c = data?.check;
  return (
    <section className="clean-panel billing" aria-labelledby="billing-title">
      <div className="billing-head">
        <div>
          <p className="vr-eyebrow">Fatura do Mercado Livre{data ? ` · ${day(data.dateFrom)} a ${day(data.dateTo)}` : ""}</p>
          <h2 id="billing-title">Lucro conferido com a fatura</h2>
        </div>
        {data && data.periods.length > 1 ? (
          <select className="billing-period" value={data.key} onChange={(e) => setKey(e.target.value)} aria-label="Mês da fatura">
            {data.periods.map((p) => (
              <option key={p.key} value={p.key}>
                {month(p.key)}{p.status === "OPEN" ? " (em aberto)" : ""}
              </option>
            ))}
          </select>
        ) : null}
      </div>

      {error ? <p className="billing-muted">{error}</p> : null}
      {!error && loading && !data ? <p className="billing-muted">Lendo a fatura…</p> : null}

      {!error && data && c ? (
        <>
          {data.status === "OPEN" ? <p className="billing-muted">Esta fatura ainda está em aberto: os valores podem mudar até o fechamento.</p> : null}
          {c.ordersMatched > 0 ? (
            <div className={"billing-verdict " + (Math.abs(c.difference) < 1 ? "is-ok" : c.difference > 0 ? "is-risk" : "is-good")}>
              <strong>
                {Math.abs(c.difference) < 1
                  ? "O Radar bateu com a fatura."
                  : c.difference > 0
                    ? `O Mercado Livre cobrou ${money.format(c.difference)} a mais do que o Radar contava.`
                    : `O Mercado Livre cobrou ${money.format(-c.difference)} a menos do que o Radar contava.`}
              </strong>
              <span>
                Em {c.ordersMatched} pedidos da fatura: tarifa de venda {money.format(c.billedFee)} (Radar: {money.format(c.radarFee)}) e frete{" "}
                {money.format(c.billedShipping)} (Radar: {money.format(c.radarShipping)}).
              </span>
              {c.radarProfit != null && c.realProfit != null ? (
                <span>
                  Lucro desses pedidos: <s>{money.format(c.radarProfit)}</s> → <b>{money.format(c.realProfit)}</b> pela fatura.
                </span>
              ) : (
                <span className="billing-muted">Cadastre o custo dos produtos para ver o lucro pela fatura.</span>
              )}
            </div>
          ) : (
            <p className="billing-muted">Nenhum pedido desta fatura está importado no Radar ainda. Atualize as vendas para conferir pedido a pedido.</p>
          )}

          <div className="billing-grid">
            <div>
              <h3>O que a fatura cobrou</h3>
              <ul className="billing-lines">
                {data.lines.slice(0, 8).map((l) => (
                  <li key={l.label}>
                    <span>{l.label}</span>
                    <b className={l.amount < 0 ? "is-good" : ""}>{l.amount < 0 ? "−" + money.format(-l.amount) : money.format(l.amount)}</b>
                  </li>
                ))}
                <li className="billing-total">
                  <span>Total da fatura</span>
                  <b>{money.format(data.total)}</b>
                </li>
              </ul>
              {c.totals.ads > 0 ? <p className="billing-muted">Publicidade nesta fatura: {money.format(c.totals.ads)}. Ela não entra no lucro por pedido.</p> : null}
            </div>
            {c.biggestGaps.length ? (
              <div>
                <h3>Pedidos com maior diferença</h3>
                <ul className="billing-lines">
                  {c.biggestGaps.map((g) => (
                    <li key={g.mlOrderId}>
                      <span>Pedido {g.mlOrderId}</span>
                      <b className={g.gap > 0 ? "is-risk" : "is-good"}>
                        {g.gap > 0 ? "+" : "−"}
                        {money.format(Math.abs(g.gap))}
                      </b>
                    </li>
                  ))}
                </ul>
                <p className="billing-muted">Diferença entre tarifa + frete cobrados e o que o Radar calculou no pedido.</p>
              </div>
            ) : null}
          </div>
        </>
      ) : null}
    </section>
  );
}
