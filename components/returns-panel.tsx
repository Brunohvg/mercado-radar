"use client";

import { useEffect, useState } from "react";
import type { ReturnCause, ReturnImpact } from "@/lib/returns-impact";

type Payload = { days: number; period?: { key: string; label: string }; ordersRead: number; products: ReturnImpact[] };

const money = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
const pct = (v: number) => v.toLocaleString("pt-BR", { maximumFractionDigits: 1 }) + "%";
const CAUSE: Record<ReturnCause, string> = {
  buyer: "comprador desistiu",
  shipping: "transportadora",
  return: "devolvido após entrega",
  seller: "cancelado por você",
  other: "motivo não informado",
};
const tone = (rate: number) => (rate >= 10 ? "is-risk" : rate >= 5 ? "is-warn" : "is-ok");

/** Produtos com devolução ou reclamação e quanto isso tira do lucro de cada venda. */
export function ReturnsPanel({ query = "days=90" }: { query?: string } = {}) {
  const [data, setData] = useState<Payload | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let alive = true;
    setFailed(false);
    fetch("/api/ml/returns-impact?" + query, { cache: "no-store" })
      .then(async (r) => {
        const b = await r.json().catch(() => null);
        if (!r.ok || !b || !Array.isArray(b.products)) throw new Error();
        if (alive) setData(b as Payload);
      })
      .catch(() => alive && setFailed(true));
    return () => {
      alive = false;
    };
  }, [query]);

  if (failed || !data) return null;
  const lost = data.products.reduce((s, p) => s + p.shippingLost, 0);
  const high = data.products.filter((p) => p.returnRatePercent >= 10).length;
  const bySeller = data.products.reduce((s, p) => s + (p.causes?.seller ?? 0), 0);
  return (
    <section className="clean-panel rc-panel" aria-labelledby="returns-title">
      <header className="rc-head">
        <div>
          <p className="rc-kicker">{data.period?.label ?? `Últimos ${data.days} dias`} · {data.ordersRead} pedidos</p>
          <h3 id="returns-title">Devoluções e cancelamentos</h3>
          <p className="rc-sub">Quanto isso tira do lucro de cada venda. Cancelamento do comprador ou da transportadora não pesa na sua reputação: o Mercado Livre só conta o que foi causado pelo vendedor.</p>
        </div>
        {data.products.length ? (
          <div className="rc-chips">
            <span className="rc-pill">{data.products.length} {data.products.length === 1 ? "produto" : "produtos"}</span>
            <span className={"rc-pill " + (bySeller ? "is-risk" : "is-good")}>{bySeller ? `${bySeller} por sua causa` : "nenhum por sua causa"}</span>
            {high ? <span className="rc-pill is-warn">{high} com taxa acima de 10%</span> : null}
            {lost > 0 ? <span className="rc-pill is-warn">{money.format(lost)} de frete perdido</span> : null}
          </div>
        ) : null}
      </header>

      {data.products.length === 0 ? (
        <p className="rc-empty">Nenhum produto com devolução, cancelamento ou reclamação nos pedidos importados. Ótimo sinal.</p>
      ) : (
        <>
          <div className="rc-table-wrap">
            <table className="rc-table">
              <thead>
                <tr>
                  <th scope="col">Produto</th>
                  <th scope="col">Devolução</th>
                  <th scope="col">Motivo</th>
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
                    <td data-label="Motivo">
                      <div className="rc-causes">
                        {(Object.keys(CAUSE) as ReturnCause[])
                          .filter((k) => p.causes?.[k])
                          .map((k) => (
                            <small key={k} className={k === "seller" ? "is-risk" : ""}>
                              {p.causes[k]} {CAUSE[k]}
                            </small>
                          ))}
                        {!p.returnedUnits && <small>só reclamação</small>}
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
            O frete perdido só conta devoluções depois do envio; cancelamento antes do envio não cobra frete. Se um produto passa de 10% de devolução após a entrega, veja em Melhorar anúncio o que os compradores reclamam e confira se a foto e a descrição prometem o que chega.
          </p>
        </>
      )}
    </section>
  );
}
