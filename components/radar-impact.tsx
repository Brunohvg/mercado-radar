"use client";

import { useEffect, useState } from "react";

type Impact = {
  status: "MEASURING" | "UP" | "DOWN" | "SAME" | "FEW_SALES";
  afterDays: number;
  daysLeft: number;
  beforePerDay: number;
  afterPerDay: number;
  changePercent: number | null;
};
type Row = { id: string; mlItemId: string; title: string; label: string; at: string; impact: Impact };

const n = (v: number) => v.toLocaleString("pt-BR", { maximumFractionDigits: 1 });

function verdict(i: Impact) {
  if (i.status === "MEASURING") return { tone: "muted", text: "Medindo · faltam " + i.daysLeft + " dia(s)" };
  if (i.status === "FEW_SALES") return { tone: "muted", text: "Poucas vendas para concluir" };
  const change = i.changePercent == null ? "" : " (" + (i.changePercent > 0 ? "+" : "") + i.changePercent + "%)";
  if (i.status === "UP") return { tone: "good", text: "Vendas subiram" + change };
  if (i.status === "DOWN") return { tone: "risk", text: "Vendas caíram" + change };
  return { tone: "brand", text: "Vendas estáveis" + change };
}

/** O que aconteceu com as vendas depois de cada ação feita pelo Radar. */
export function RadarImpact() {
  const [rows, setRows] = useState<Row[] | null>(null);
  useEffect(() => {
    let alive = true;
    fetch("/api/pilot/impact", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : { actions: [] }))
      .then((b) => alive && setRows(b.actions ?? []))
      .catch(() => alive && setRows([]));
    return () => {
      alive = false;
    };
  }, []);
  if (rows == null) return null;
  return (
    <section className="clean-panel radar-impact" aria-labelledby="radar-impact-title">
      <p className="vr-eyebrow">Resultado das suas ações</p>
      <h2 id="radar-impact-title">O que mudou depois</h2>
      {!rows.length ? (
        <p className="radar-impact-empty">
          Quando você aplicar uma ação pelo Radar (preço, anúncio, promoção ou anúncio pago), ele compara aqui as vendas por dia
          dos 14 dias antes com os dias depois.
        </p>
      ) : (
        <ul>
          {rows.map((r) => {
            const v = verdict(r.impact);
            return (
              <li key={r.id}>
                <div>
                  <strong>{r.label}</strong>
                  <span title={r.title}>{r.title}</span>
                  <small>
                    {new Date(r.at).toLocaleDateString("pt-BR")} ·{" "}
                    {r.impact.status === "MEASURING"
                      ? "antes: " + n(r.impact.beforePerDay) + " venda(s) por dia"
                      : n(r.impact.beforePerDay) + " → " + n(r.impact.afterPerDay) + " venda(s) por dia"}
                  </small>
                </div>
                <em className={"radar-impact-tag tone-" + v.tone}>{v.text}</em>
              </li>
            );
          })}
        </ul>
      )}
      <p className="radar-impact-note">Compara antes e depois do mesmo produto. Época do ano e concorrentes também mexem nas vendas.</p>
    </section>
  );
}
