"use client";

import { useCallback, useEffect, useState } from "react";
import type { MeiMeter } from "@/lib/mei";
import { TAX_DISCLAIMER } from "@/lib/fees-glossary";

type Payload = MeiMeter & { orders: number; tolerancePercent: number; source: string; daysSinceJan1: number };

const money = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL", maximumFractionDigits: 0 });
const MONTHS = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];
const dm = (iso: string) => new Date(iso + "T12:00:00").toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" });

/** Quanto já vendeu no ano e quanto falta para o teto do MEI, no ritmo atual. */
export function MeiPanel() {
  const [data, setData] = useState<Payload | null>(null);
  const [failed, setFailed] = useState(false);
  const [importing, setImporting] = useState(false);

  const load = useCallback(() => {
    return fetch("/api/ml/mei", { cache: "no-store" })
      .then(async (r) => {
        const b = await r.json().catch(() => null);
        if (!r.ok || !b || typeof b.limit !== "number") throw new Error();
        setData(b as Payload);
      })
      .catch(() => setFailed(true));
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  async function importYear() {
    if (!data) return;
    setImporting(true);
    await fetch(`/api/ml/sales?days=${Math.min(365, data.daysSinceJan1)}&refresh=1`, { cache: "no-store" }).catch(() => null);
    await load();
    setImporting(false);
  }

  if (failed || !data) return null;
  const now = new Date();
  const year = now.getFullYear();
  const fill = Math.min(100, (data.yearRevenue / (data.limit * (1 + data.tolerancePercent / 100))) * 100);
  const limitAt = (1 / (1 + data.tolerancePercent / 100)) * 100;
  const tone = data.status === "ok" ? "is-ok" : data.status === "attention" ? "is-warn" : "is-risk";
  const verdict = !data.fullYear
    ? `Pelo ritmo desde ${dm(data.coveredFrom)}, ${year} fecharia em cerca de ${money.format(data.projectedYear)}${data.projectedYear > data.limit ? ", acima do teto" : ", dentro do teto"}. Importe as vendas do ano para ver o número real.`
    : data.status === "excess"
      ? `Você passou mais de ${data.tolerancePercent}% do teto do MEI neste ano. Converse com um contador logo.`
      : data.status === "over"
        ? "Você passou do teto do MEI, mas dentro da tolerância de 20%."
        : data.crossesInMonth != null
          ? `No ritmo atual, você passa do teto em ${MONTHS[data.crossesInMonth]}.`
          : `No ritmo atual, você fecha ${year} em cerca de ${money.format(data.projectedYear)}, dentro do teto.`;

  return (
    <section className="clean-panel rc-panel" aria-labelledby="mei-title">
      <header className="rc-head">
        <div>
          <p className="rc-kicker">Limite do MEI · {year}</p>
          <h3 id="mei-title">Quanto falta para o teto do MEI</h3>
          <p className="rc-sub">Pelas vendas do Mercado Livre neste ano. Se você vende em outros lugares, some essas vendas também.</p>
        </div>
        <span className={"rc-pill " + tone}>{data.usedPercent.toLocaleString("pt-BR", { maximumFractionDigits: 0 })}% do teto</span>
      </header>

      <div className="mei-gauge" role="img" aria-label={`${money.format(data.yearRevenue)} de ${money.format(data.limit)}`}>
        <div className="mei-track">
          <i className={"mei-fill " + tone} style={{ width: `${Math.max(1, fill)}%` }} />
          <span className="mei-mark" style={{ left: `${limitAt}%` }} />
        </div>
        <div className="mei-scale">
          <span>R$ 0</span>
          <span style={{ left: `${limitAt}%` }}>Teto {money.format(data.limit)}</span>
          <span>+20% {money.format(data.limit * (1 + data.tolerancePercent / 100))}</span>
        </div>
      </div>

      <div className="rc-kpis">
        <div className="rc-kpi">
          <span>Vendido em {MONTHS[now.getMonth()]}</span>
          <strong>{money.format(data.monthRevenue)}</strong>
          <small>até hoje</small>
        </div>
        <div className="rc-kpi">
          <span>{data.fullYear ? `Vendido em ${year}` : `Estimado em ${year}`}</span>
          <strong>{money.format(data.yearRevenue)}</strong>
          <small>{data.fullYear ? `${data.orders} pedidos pagos` : `${money.format(data.importedRevenue)} importados desde ${dm(data.coveredFrom)}`}</small>
        </div>
        <div className={"rc-kpi " + (data.remaining > 0 ? "" : "is-risk")}>
          <span>Falta para o teto</span>
          <strong>{money.format(data.remaining)}</strong>
          <small>média de {money.format(data.monthlyAverage)} por mês</small>
        </div>
        <div className={"rc-kpi " + (data.projectedYear > data.limit ? "is-risk" : "")}>
          <span>Projeção do ano</span>
          <strong>{money.format(data.projectedYear)}</strong>
          <small>no ritmo atual</small>
        </div>
      </div>

      <div className={"mei-verdict " + tone}>
        <strong>{verdict}</strong>
        <span>
          Ainda no CPF? Se abrir o MEI neste mês, o teto até 31/12 é de {money.format(data.openingNowLimit)} ({money.format(data.monthlyLimit)} por mês).{" "}
          {data.monthlyAverage > data.monthlyLimit
            ? `Sua média de ${money.format(data.monthlyAverage)} por mês passa disso: vale conversar com um contador sobre microempresa.`
            : `Sua média de ${money.format(data.monthlyAverage)} por mês cabe nesse limite.`}
        </span>
      </div>

      {!data.fullYear ? (
        <div className="mei-import">
          <span>O Radar só tem as suas vendas desde {dm(data.coveredFrom)}, por isso o ano foi estimado pelo ritmo.</span>
          <button type="button" className="vr-btn vr-btn--small" disabled={importing} onClick={() => void importYear()}>
            {importing ? "Importando…" : `Importar as vendas de ${year}`}
          </button>
        </div>
      ) : null}

      <p className="rc-note">
        {TAX_DISCLAIMER} Teto conferido em{" "}
        <a href={data.source} target="_blank" rel="noreferrer">gov.br</a>; o aumento para R$ 110 mil ainda é proposta, não lei.
      </p>
    </section>
  );
}
