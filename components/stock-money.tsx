"use client";

import { useEffect, useMemo, useState } from "react";
import type { StockMoney, StockRow } from "@/lib/stock-money";

const money = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL", maximumFractionDigits: 0 });
const pct = (v: number) => v.toLocaleString("pt-BR", { maximumFractionDigits: 0 }) + "%";

const ABC_TEXT = {
  A: { name: "Campeões", tip: "Fazem a maior parte do faturamento. Nunca deixe faltar estoque; vale investir em foto, anúncio e Ads." },
  B: { name: "Coadjuvantes", tip: "Vendem com regularidade. Mantenha estoque enxuto e teste melhorias no anúncio para virar campeão." },
  C: { name: "Pouca venda", tip: "Somam pouco do faturamento. Compre pouco ou sob pedido; são bons candidatos a kit com um campeão." },
} as const;

type Filter = "PROBLEM" | "PARADO" | "LENTO" | "ALL";

function sinceText(r: StockRow) {
  if (r.daysSinceSale == null) return "sem venda em 90 dias";
  if (r.daysSinceSale === 0) return "hoje";
  return `há ${r.daysSinceSale} dia${r.daysSinceSale > 1 ? "s" : ""}`;
}

/** Curva ABC do faturamento e dinheiro parado em estoque, com o que fazer em cada produto. */
export function StockMoneyDashboard() {
  const [data, setData] = useState<StockMoney | null>(null);
  const [error, setError] = useState("");
  const [filter, setFilter] = useState<Filter>("PROBLEM");

  useEffect(() => {
    let alive = true;
    fetch("/api/ml/stock-money", { cache: "no-store" })
      .then(async (r) => {
        const b = await r.json().catch(() => null);
        if (!r.ok || !b || !Array.isArray(b.rows)) throw new Error(b?.error ?? "Não consegui calcular agora.");
        if (alive) setData(b as StockMoney);
      })
      .catch((e) => alive && setError(e instanceof Error ? e.message : "Não consegui calcular agora."));
    return () => {
      alive = false;
    };
  }, []);

  const rows = useMemo(() => {
    if (!data) return [];
    const withStock = data.rows.filter((r) => r.stock > 0);
    const list =
      filter === "ALL" ? withStock : filter === "PROBLEM" ? withStock.filter((r) => r.flag) : withStock.filter((r) => r.flag === filter);
    return [...list].sort((a, b) => (b.capital ?? -1) - (a.capital ?? -1) || b.stock - a.stock);
  }, [data, filter]);

  const counts = data
    ? {
        PARADO: data.rows.filter((r) => r.flag === "PARADO").length,
        LENTO: data.rows.filter((r) => r.flag === "LENTO").length,
        ALL: data.rows.filter((r) => r.stock > 0).length,
      }
    : { PARADO: 0, LENTO: 0, ALL: 0 };

  return (
    <section className="stock-page">
      <header className="page-header clean-page-header">
        <div>
          <p className="page-kicker">Comprar</p>
          <h1>Dinheiro no estoque</h1>
          <p>Onde está o seu dinheiro: o que vende, o que está parado e o que fazer com cada produto. Últimos 90 dias de vendas.</p>
        </div>
      </header>

      {error ? <div className="error">{error}</div> : null}
      {!data && !error ? <div className="clean-loading">Calculando…</div> : null}

      {data ? (
        <>
          <div className="rc-kpis stock-kpis">
            <div className="rc-kpi">
              <span>Dinheiro em estoque</span>
              <strong>{money.format(data.capital.total)}</strong>
              <small>pelo custo que você cadastrou</small>
            </div>
            <div className={"rc-kpi " + (data.capital.stuck > 0 ? "is-risk" : "")}>
              <span>Parado</span>
              <strong>{counts.PARADO && !data.capital.stuck && data.rows.every((r) => r.flag !== "PARADO" || r.capital == null) ? "Sem custo" : money.format(data.capital.stuck)}</strong>
              <small>{counts.PARADO} produto(s) sem venda há 60+ dias</small>
            </div>
            <div className={"rc-kpi " + (data.capital.slow > 0 ? "is-warn" : "")}>
              <span>Girando devagar</span>
              <strong>{counts.LENTO && !data.capital.slow && data.rows.every((r) => r.flag !== "LENTO" || r.capital == null) ? "Sem custo" : money.format(data.capital.slow)}</strong>
              <small>{counts.LENTO} produto(s) com estoque para 4+ meses</small>
            </div>
            <div className="rc-kpi">
              <span>Sem custo</span>
              <strong>{data.capital.withoutCost}</strong>
              <small>
                <a href="/produtos">cadastre o custo</a> para entrar na conta
              </small>
            </div>
          </div>

          <section className="clean-panel rc-panel stock-panel" aria-labelledby="abc-title">
            <header className="rc-head">
              <div>
                <p className="rc-kicker">Curva ABC · faturamento de {data.days} dias</p>
                <h3 id="abc-title">
                  {data.abc.A.products
                    ? `${pct(data.topShareOfProducts)} dos seus produtos fazem 80% do faturamento`
                    : "Ainda não há vendas suficientes para a curva ABC"}
                </h3>
                <p className="rc-sub">Concentre estoque, preço e anúncio nos campeões; compre pouco do que vende pouco.</p>
              </div>
            </header>
            {data.abc.A.products ? (
              <>
                <div className="abc-bar" role="img" aria-label={`A ${pct(data.abc.A.share)}, B ${pct(data.abc.B.share)}, C ${pct(data.abc.C.share)} do faturamento`}>
                  {(["A", "B", "C"] as const).map((k) =>
                    data.abc[k].share > 0 ? (
                      <i key={k} className={"abc-" + k} style={{ width: `${Math.max(3, data.abc[k].share)}%` }}>
                        {data.abc[k].share >= 8 ? `${k} · ${pct(data.abc[k].share)}` : k}
                      </i>
                    ) : null,
                  )}
                </div>
                <div className="abc-cards">
                  {(["A", "B", "C"] as const).map((k) => (
                    <div key={k} className={"abc-card abc-card-" + k}>
                      <div className="abc-card-head">
                        <b className={"abc-badge abc-" + k}>{k}</b>
                        <span>{ABC_TEXT[k].name}</span>
                        <em>{data.abc[k].products} produto(s)</em>
                      </div>
                      <strong>{money.format(data.abc[k].revenue)}</strong>
                      <p>{ABC_TEXT[k].tip}</p>
                    </div>
                  ))}
                </div>
              </>
            ) : null}
          </section>

          <section className="clean-panel rc-panel stock-panel" aria-labelledby="stuck-title">
            <header className="rc-head">
              <div>
                <p className="rc-kicker">Estoque</p>
                <h3 id="stuck-title">O que fazer com cada produto</h3>
                <p className="rc-sub">Do que tem mais dinheiro parado para o que tem menos.</p>
              </div>
              <div className="rc-tabs" role="group" aria-label="Filtrar">
                <button type="button" aria-pressed={filter === "PROBLEM"} onClick={() => setFilter("PROBLEM")}>Precisa de atenção</button>
                <button type="button" aria-pressed={filter === "PARADO"} onClick={() => setFilter("PARADO")}>Parados <i>{counts.PARADO}</i></button>
                <button type="button" aria-pressed={filter === "LENTO"} onClick={() => setFilter("LENTO")}>Lentos <i>{counts.LENTO}</i></button>
                <button type="button" aria-pressed={filter === "ALL"} onClick={() => setFilter("ALL")}>Todos <i>{counts.ALL}</i></button>
              </div>
            </header>
            {rows.length === 0 ? (
              <p className="rc-empty">{filter === "ALL" ? "Nenhum anúncio com estoque." : "Nada parado ou lento. Seu estoque está girando bem."}</p>
            ) : (
              <div className="rc-table-wrap">
                <table className="rc-table stock-table">
                  <thead>
                    <tr>
                      <th scope="col">Produto</th>
                      <th scope="col">Curva</th>
                      <th scope="col" className="num">Estoque</th>
                      <th scope="col" className="num">Dinheiro parado</th>
                      <th scope="col">Última venda</th>
                      <th scope="col">O que fazer</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((r) => (
                      <tr key={r.mlItemId}>
                        <td className="rc-product" data-label="Produto">
                          <div className="stock-product">
                            {r.thumbnail ? <img src={r.thumbnail} alt="" width={40} height={40} loading="lazy" /> : <span className="stock-thumb" aria-hidden="true" />}
                            <div>
                              <strong title={r.title}>{r.title}</strong>
                              <small>
                                {r.mlItemId}
                                {r.status !== "active" ? " · pausado" : ""}
                              </small>
                            </div>
                          </div>
                        </td>
                        <td data-label="Curva">{r.abc ? <b className={"abc-badge abc-" + r.abc}>{r.abc}</b> : <span className="rc-was">sem venda</span>}</td>
                        <td className="num" data-label="Estoque">
                          <div>
                            <b>{r.stock} un.</b>
                            <small className="rc-was">{r.coverDays == null ? "não está saindo" : r.coverDays > 365 ? "dura mais de 1 ano" : `dura ~${r.coverDays} dias`}</small>
                          </div>
                        </td>
                        <td className="num" data-label="Dinheiro parado">
                          {r.capital != null ? <b className={r.flag === "PARADO" ? "is-risk" : ""}>{money.format(r.capital)}</b> : <a className="rc-was" href="/produtos">sem custo</a>}
                        </td>
                        <td data-label="Última venda">
                          <div>
                            {r.flag ? <span className={"rc-pill " + (r.flag === "PARADO" ? "is-risk" : "is-warn")}>{r.flag === "PARADO" ? "Parado" : "Lento"}</span> : null}
                            <small className="rc-of">{sinceText(r)}</small>
                          </div>
                        </td>
                        <td className="stock-action" data-label="O que fazer">
                          <div>
                            <span>{r.action ?? "Está girando. Reponha pela tela de Reposição quando precisar."}</span>
                            <span className="stock-links">
                              {r.flag ? <a href="/promocoes">Criar promoção</a> : <a href="/reposicao">Reposição</a>}
                              {r.permalink ? <a href={r.permalink} target="_blank" rel="noreferrer">Ver no ML</a> : null}
                            </span>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <p className="rc-note">
              Parado: tem estoque e não vende há 60 dias ou mais. Lento: o estoque dura mais de 4 meses no ritmo dos últimos 90 dias. Anúncios com menos de 30 dias
              não entram, porque ainda não tiveram tempo de vender.
            </p>
          </section>
        </>
      ) : null}
    </section>
  );
}
