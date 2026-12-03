"use client";

import { useState } from "react";

export type DailyPoint = { date: string; revenue: number; orders: number; profit: number | null; partial?: boolean };

const money = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
const short = new Intl.NumberFormat("pt-BR", { notation: "compact", maximumFractionDigits: 1 });
const WEEKDAY = ["dom", "seg", "ter", "qua", "qui", "sex", "sáb"];
const label = (d: string) => d.slice(8, 10) + "/" + d.slice(5, 7);
const weekday = (d: string) => WEEKDAY[new Date(d + "T12:00:00Z").getUTCDay()];

/** Vendas por dia do período: uma barra por dia, detalhe ao passar o mouse ou tocar. */
export function DailySalesChart({ points }: { points: DailyPoint[] }) {
  const [active, setActive] = useState<number | null>(null);
  const [table, setTable] = useState(false);
  if (points.length < 2) return null;
  const max = Math.max(...points.map((p) => p.revenue), 1);
  // Hoje ainda não acabou: fica de fora da média e do "melhor dia".
  const full = points.filter((p) => !p.partial);
  const base = full.length ? full : points;
  const best = points.reduce((b, p, i) => (!p.partial && p.revenue > points[b].revenue ? i : b), points[0].partial && points.length > 1 ? 1 : 0);
  const avg = base.reduce((s, p) => s + p.revenue, 0) / base.length;
  const W = 1000;
  const H = 180;
  const gap = points.length > 60 ? 1 : 2;
  const bw = W / points.length;
  const every = Math.ceil(points.length / 10);
  const shown = active ?? best;
  const p = points[shown];
  return (
    <section className="clean-panel daily-chart" aria-labelledby="daily-chart-title">
      <header className="daily-chart-head">
        <div>
          <p className="daily-chart-kicker">Vendas por dia</p>
          <h3 id="daily-chart-title">
            {active == null ? "Melhor dia: " : ""}
            {label(p.date)} ({weekday(p.date)}){p.partial ? " até agora" : ""} · {money.format(p.revenue)}
          </h3>
          <p className="daily-chart-sub">
            {p.orders} pedido(s){p.profit != null ? " · lucro " + money.format(p.profit) : ""} · média do período {money.format(avg)} por dia
          </p>
        </div>
        <button type="button" className="inline-link-button" onClick={() => setTable((t) => !t)} aria-pressed={table}>
          {table ? "Ver gráfico" : "Ver tabela"}
        </button>
      </header>
      {table ? (
        <div className="clean-table-wrap daily-chart-table">
          <table className="clean-table">
            <thead>
              <tr><th>Dia</th><th className="num">Pedidos</th><th className="num">Vendas</th><th className="num">Lucro</th></tr>
            </thead>
            <tbody>
              {[...points].reverse().map((d) => (
                <tr key={d.date}>
                  <td>{label(d.date)} · {weekday(d.date)}{d.partial ? " (parcial)" : ""}</td>
                  <td className="num">{d.orders}</td>
                  <td className="num">{money.format(d.revenue)}</td>
                  <td className="num">{d.profit == null ? "—" : money.format(d.profit)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="daily-chart-plot" onMouseLeave={() => setActive(null)}>
          <span className="daily-chart-max">{short.format(max)}</span>
          <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label={`Vendas por dia, de ${label(points[0].date)} a ${label(points[points.length - 1].date)}`}>
            <line x1="0" x2={W} y1={H - (avg / max) * (H - 8)} y2={H - (avg / max) * (H - 8)} className="daily-chart-avg" vectorEffect="non-scaling-stroke" />
            {points.map((d, i) => {
              const h = d.revenue > 0 ? Math.max(2, (d.revenue / max) * (H - 8)) : 0;
              return (
                <g key={d.date} onMouseEnter={() => setActive(i)} onClick={() => setActive(i)}>
                  <rect x={i * bw} y={0} width={bw} height={H} fill="transparent" />
                  <rect
                    x={i * bw + gap / 2}
                    y={H - h}
                    width={Math.max(1, bw - gap)}
                    height={h}
                    rx={Math.min(4, (bw - gap) / 2)}
                    className={"daily-chart-bar" + (i === shown ? " is-active" : "") + (d.partial ? " is-partial" : "")}
                  />
                </g>
              );
            })}
          </svg>
          <div className="daily-chart-axis" aria-hidden="true">
            {points.map((d, i) => (
              <span key={d.date} style={{ left: `${((i + 0.5) / points.length) * 100}%` }}>
                {i % every === 0 ? label(d.date) : ""}
              </span>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
