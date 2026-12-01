"use client";

import { useEffect, useState } from "react";
import type { ReturnImpact } from "@/lib/returns-impact";

type Payload = { days: number; ordersRead: number; products: ReturnImpact[] };

const money = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
const pct = (v: number) => v.toLocaleString("pt-BR", { maximumFractionDigits: 1 }) + "%";

/** Produtos com devolução ou reclamação e quanto isso tira do lucro de cada venda. */
export function ReturnsPanel() {
  const [data, setData] = useState<Payload | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let alive = true;
    fetch("/api/ml/returns-impact?days=90", { cache: "no-store" })
      .then(async (r) => {
        const b = await r.json().catch(() => null);
        if (!r.ok || !b || !Array.isArray(b.products)) throw new Error();
        if (alive) setData(b as Payload);
      })
      .catch(() => alive && setFailed(true));
    return () => {
      alive = false;
    };
  }, []);

  if (failed || !data) return null;
  return (
    <section className="clean-panel returns" aria-labelledby="returns-title">
      <p className="vr-eyebrow">Últimos {data.days} dias · {data.ordersRead} pedidos</p>
      <h2 id="returns-title">Devoluções e reclamações</h2>
      {data.products.length === 0 ? (
        <p className="returns-muted">Nenhum produto com devolução ou reclamação nos pedidos importados. Ótimo sinal.</p>
      ) : (
        <>
          <p className="returns-muted">
            O lucro que aparece nas vendas esconde o que se perde quando o comprador devolve. Aqui está o lucro de verdade por venda,
            contando o frete que você pagou nas vendas devolvidas.
          </p>
          <ul className="returns-list">
            {data.products.map((p) => {
              const drop = p.apparentProfitPerUnit != null && p.realProfitPerUnit != null ? p.apparentProfitPerUnit - p.realProfitPerUnit : null;
              return (
                <li key={p.mlItemId} className={p.returnRatePercent >= 10 ? "is-risk" : p.returnRatePercent >= 5 ? "is-warn" : ""}>
                  <strong className="returns-title">{p.title}</strong>
                  <span className="returns-stats">
                    {p.returnedUnits} de {p.units} vendas devolvidas ({pct(p.returnRatePercent)})
                    {p.claims ? ` · ${p.claims} ${p.claims > 1 ? "reclamações" : "reclamação"}` : ""}
                  </span>
                  {p.realProfitPerUnit != null && p.apparentProfitPerUnit != null ? (
                    <span className="returns-profit">
                      Lucro por venda: <s>{money.format(p.apparentProfitPerUnit)}</s> → <b>{money.format(p.realProfitPerUnit)}</b>
                      {drop != null && drop >= 0.01 ? <small> (−{money.format(drop)} por venda, por causa das devoluções)</small> : null}
                    </span>
                  ) : (
                    <span className="returns-profit returns-muted">Cadastre o custo para ver o lucro de verdade.</span>
                  )}
                  {p.shippingLost > 0 ? <span className="returns-muted">Frete perdido: {money.format(p.shippingLost)}</span> : null}
                  <span className="returns-tip">
                    {p.returnRatePercent >= 10
                      ? "Devolução alta: veja em Melhorar anúncio o que os compradores reclamam e confira se a foto e a descrição prometem o que chega."
                      : "Acompanhe: se subir, veja as reclamações em Melhorar anúncio."}
                  </span>
                  <a className="returns-link" href={`/melhorar-anuncio?item=${p.mlItemId}`}>Ver o que reclamam →</a>
                </li>
              );
            })}
          </ul>
        </>
      )}
    </section>
  );
}
