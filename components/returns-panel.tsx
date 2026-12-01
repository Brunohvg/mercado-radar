"use client";

import { useEffect, useState } from "react";
import type { ReturnImpact } from "@/lib/returns-impact";

type Payload = { days: number; ordersRead: number; products: ReturnImpact[] };

const money = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
const pct = (v: number) => v.toLocaleString("pt-BR", { maximumFractionDigits: 1 }) + "%";
const tone = (rate: number) => (rate >= 10 ? "is-risk" : rate >= 5 ? "is-warn" : "is-ok");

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
  const lost = data.products.reduce((s, p) => s + p.shippingLost, 0);
  const high = data.products.filter((p) => p.returnRatePercent >= 10).length;
  return (
    <section className="clean-panel rc-panel" aria-labelledby="returns-title">
      <header className="rc-head">
        <div>
          <p className="rc-kicker">Últimos {data.days} dias · {data.ordersRead} pedidos</p>
          <h3 id="returns-title">Devoluções e reclamações</h3>
          <p className="rc-sub">Lucro de verdade por venda, já descontando o frete que você pagou nas vendas devolvidas.</p>
        </div>
        {data.products.length ? (
          <div className="rc-chips">
            <span className="rc-pill">{data.products.length} produtos</span>
            {high ? <span className="rc-pill is-risk">{high} com devolução alta</span> : null}
            {lost > 0 ? <span className="rc-pill is-warn">{money.format(lost)} de frete perdido</span> : null}
          </div>
        ) : null}
      </header>

      {data.products.length === 0 ? (
        <p className="rc-empty">Nenhum produto com devolução ou reclamação nos pedidos importados. Ótimo sinal.</p>
      ) : (
        <>
          <div className="rc-table-wrap">
            <table className="rc-table">
              <thead>
                <tr>
                  <th scope="col">Produto</th>
                  <th scope="col">Devolução</th>
                  <th scope="col" className="num">Reclamações</th>
                  <th scope="col" className="num">Lucro por venda</th>
                  <th scope="col" className="num">Frete perdido</th>
                  <th scope="col"><span className="sr-only">Ação</span></th>
                </tr>
              </thead>
              <tbody>
                {data.products.map((p) => (
                  <tr key={p.mlItemId}>
                    <td className="rc-product" data-label="Produto">
                      <strong title={p.title}>{p.title}</strong>
                      <small>{p.mlItemId}</small>
                    </td>
                    <td data-label="Devolução">
                      <div>
                        <span className={"rc-pill " + tone(p.returnRatePercent)}>{pct(p.returnRatePercent)}</span>
                        <small className="rc-of">{p.returnedUnits} de {p.units} vendas</small>
                      </div>
                    </td>
                    <td className="num" data-label="Reclamações">{p.claims || "—"}</td>
                    <td className="num" data-label="Lucro por venda">
                      {p.realProfitPerUnit != null && p.apparentProfitPerUnit != null ? (
                        <div>
                          <b className={p.realProfitPerUnit < 0 ? "is-risk" : ""}>{money.format(p.realProfitPerUnit)}</b>
                          <small className="rc-was">era {money.format(p.apparentProfitPerUnit)}</small>
                        </div>
                      ) : (
                        <small className="rc-was">sem custo</small>
                      )}
                    </td>
                    <td className="num" data-label="Frete perdido">{p.shippingLost > 0 ? money.format(p.shippingLost) : "—"}</td>
                    <td className="rc-action" data-label="">
                      <a href={`/melhorar-anuncio?item=${p.mlItemId}`}>Ver reclamações →</a>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="rc-note">
            Acima de 10% de devolução, veja em Melhorar anúncio o que os compradores reclamam e confira se a foto e a descrição prometem o que chega.
          </p>
        </>
      )}
    </section>
  );
}
