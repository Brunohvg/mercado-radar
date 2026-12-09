"use client";

import { useEffect, useId, useState } from "react";
import type { AdsOriginBreakdown } from "@/lib/ads-origin";
import { AdsSaleOrigin } from "@/components/ads-sale-origin";
import type { AdsDay } from "@/lib/ads-daily";

export type AdsTrend = { dateFrom?: string; dateTo?: string; status: string; points: AdsDay[] };
const money = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
const shortDate = (date: string) => date.slice(8, 10) + "/" + date.slice(5, 7);
const isNumber = (number: unknown): number is number => typeof number === "number" && Number.isFinite(number);

function dailyDates(from: string, to: string, days: number) {
  const start = Date.parse(from + "T00:00:00Z");
  if (!Number.isFinite(start)) return [];
  return Array.from({ length: days }, (_, i) => new Date(start + 86_400_000 * i).toISOString().slice(0, 10))
    .filter((date) => date <= to);
}

export function AdsPerformance({ days, version, campaign, saleOrigins, originsLoading }: { days: 7 | 30; version: number; campaign?: { id: string; name: string }; saleOrigins?: AdsOriginBreakdown; originsLoading?: boolean }) {
  const headingId = useId();
  const [view, setView] = useState<{ days: number; version: number; campaignId?: string; data: AdsTrend | null }>();
  const campaignId = campaign?.id;
  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/ml/ads/daily?days=" + days + (campaignId ? "&campanha=" + encodeURIComponent(campaignId) : ""), { signal: controller.signal, cache: "no-store" })
      .then(async (res) => res.ok ? await res.json() as AdsTrend : null)
      .then((data) => { if (!controller.signal.aborted) setView({ days, version, campaignId, data }); })
      .catch(() => { if (!controller.signal.aborted) setView({ days, version, campaignId, data: null }); });
    return () => controller.abort();
  }, [days, version, campaignId]);
  const pending = view?.days !== days || view?.version !== version || view?.campaignId !== campaignId;
  const trend = pending ? null : view?.data;
  const dates = trend?.dateFrom && trend.dateTo ? dailyDates(trend.dateFrom, trend.dateTo, days) : [];
  const byDate = new Map((trend?.points ?? []).map((day) => [day.date, day]));
  const plot = [
    { label: "Gasto com publicidade", key: "cost" as const, theme: "spend" },
    { label: "Vendas atribuídas aos anúncios", key: "revenue" as const, theme: "revenue" },
  ];

  return <section className="clean-panel pub-performance" aria-labelledby={headingId}>
    <div className="pub-section-head">
      <div><h2 id={headingId}>{campaign ? "Evolução da campanha: " + campaign.name : "Como os anúncios evoluíram"}</h2><p>Dados diários do Mercado Ads. Faturamento não é lucro.</p></div>
      {trend?.dateFrom && trend.dateTo && <small>{shortDate(trend.dateFrom)} a {shortDate(trend.dateTo)}</small>}
    </div>
    <AdsSaleOrigin values={saleOrigins} campaign={Boolean(campaign)} loading={originsLoading} />
    {pending ? <p className="pub-empty" role="status">Carregando gráfico…</p> :
      !trend?.points.length || !dates.length ? <p className="pub-empty">{campaign ? "Não foi possível confirmar os dados diários desta campanha. Os totais da conta não foram usados no lugar dela." : "O Mercado Ads não retornou dados diários para este período."}</p> :
      <>
        <div className="pub-charts">
          {plot.map(({ label, key, theme }) => {
            const max = Math.max(1, ...trend.points.map((point) => point[key]));
            return <figure key={key} className={"pub-chart " + theme}>
              <figcaption>{label}<small>Escala: até {money.format(max)}</small></figcaption>
              <div aria-hidden="true" className="pub-chart-plot" style={{ gridTemplateColumns: "repeat(" + dates.length + ", minmax(0, 1fr))" }}>
                {dates.map((date) => {
                  const value = byDate.get(date)?.[key];
                  return <i key={date} className={isNumber(value) ? "known" : "missing"} title={shortDate(date) + ": " + (isNumber(value) ? money.format(value) : "sem dado")} style={isNumber(value) ? { blockSize: Math.max(2, value / max * 100) + "%" } : undefined} />;
                })}
              </div>
              <div className="pub-chart-axis" aria-hidden="true"><span>{shortDate(dates[0])}</span><span>{shortDate(dates.at(-1)!)}</span></div>
            </figure>;
          })}
        </div>
        <p className="pub-empty">{trend.status === "partial" ? "Série parcial. Dias sem dado aparecem em cinza e não contam como zero. " : ""}O dia de hoje ainda pode mudar.</p>
        <details className="pub-daily">
          <summary>Ver valores por dia</summary>
          <table>
            <thead><tr><th scope="col">Dia</th><th scope="col">Gasto</th><th scope="col">Vendas atribuídas</th></tr></thead>
            <tbody>{dates.map((date) => {
              const row = byDate.get(date);
              return <tr key={date}><th scope="row">{shortDate(date)}</th><td>{row ? money.format(row.cost) : "Sem dado"}</td><td>{row ? money.format(row.revenue) : "Sem dado"}</td></tr>;
            })}</tbody>
          </table>
        </details>
      </>}
  </section>;
}
