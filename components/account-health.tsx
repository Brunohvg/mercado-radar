"use client";

import { useEffect, useState } from "react";
import { formatReputationPercent, LEVEL_LABEL, QUALITY_METRICS, reputationPeriodLabel, type AccountHealth as Health } from "@/lib/account-health";

type AtRisk = {
  mlItemId: string;
  title: string;
  permalink: string | null;
  score: number | null;
  color: string | null;
  label: string | null;
  pausedByReputation: boolean;
  problems: number | null;
  advice: string | null;
};
type Listings = { checked: number; of: number; atRisk: AtRisk[] };
const NATIVE_REPUTATION = "https://vendedores.mercadolivre.com.br/reputacao#from=seller-menu";
const LEVELS = [1, 2, 3, 4, 5] as const;
const ITEM_COLOR: Record<string, string> = { yellow: "Amarelo", orange: "Laranja", red: "Vermelho" };

async function read(path: string, fallback: string) {
  const response = await fetch(path, { cache: "no-store" });
  const body = await response.json().catch(() => null);
  if (!response.ok || !body) throw new Error(body?.error ?? fallback);
  return body;
}

export function AccountHealth() {
  const [health, setHealth] = useState<Health | null>(null);
  const [error, setError] = useState("");
  const [listings, setListings] = useState<Listings | null>(null);
  const [listingsError, setListingsError] = useState("");
  useEffect(() => {
    let alive = true;
    const healthError = "Não consegui ler sua reputação agora.";
    const itemError = "Não consegui ler a experiência dos anúncios agora.";
    read("/api/ml/account-health", healthError)
      .then((body) => {
        if (!body.health || !body.health.ratings || !Array.isArray(body.health.metrics)) throw new Error(healthError);
        if (alive) setHealth(body.health);
      })
      .catch((e) => { if (alive) setError(e instanceof Error ? e.message : healthError); });
    read("/api/ml/account-health?view=listings", itemError)
      .then((body) => {
        if (!body.listings || !Array.isArray(body.listings.atRisk)) throw new Error(itemError);
        if (alive) setListings(body.listings);
      })
      .catch(() => { if (alive) setListingsError(itemError); });
    return () => { alive = false; };
  }, []);
  if (error) return <section className="clean-panel account-health account-health--error" role="status">
    <p className="vr-eyebrow">Reputação da loja</p>
    <p>{error} <a href={NATIVE_REPUTATION} target="_blank" rel="noreferrer">Conferir no Mercado Livre</a></p>
  </section>;
  if (!health) return <section className="clean-panel account-health" role="status">Consultando a reputação da loja…</section>;
  const period = reputationPeriodLabel(health.period);
  const ratingPeriod = reputationPeriodLabel(health.ratings.period);
  const neutralOnly = health.ratings.positivePercent === 0 && health.ratings.neutralPercent === 100 && health.ratings.negativePercent === 0;
  return (
    <section className={"clean-panel account-health tone-" + health.tone} aria-labelledby="account-health-title">
      <div className="account-health-head">
        <div>
          <p className="vr-eyebrow">Sua conta no Mercado Livre</p>
          <h2 id="account-health-title">
            Reputação da loja <span className={"health-pill lvl-" + (health.level ?? 0)}>{health.levelLabel}</span>
            {health.medal && <span className="health-medal">{health.medal}</span>}
          </h2>
          <p className="account-health-headline">{health.headline}</p>
          {health.realLevel && (
            <p className="account-health-protect">
              No Programa de Proteção{health.protectedUntil ? " até " + new Date(health.protectedUntil).toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" }) : ""}, o Mercado Livre também informa a cor sem a proteção: {LEVEL_LABEL[health.realLevel].toLowerCase()}.
            </p>
          )}
        </div>
        {health.level && (
          <ol className="health-scale" aria-label={"Sua cor: " + health.levelLabel}>
            {LEVELS.map((level) => (
              <li key={level} className={"lvl-" + level + (level === health.level ? " is-current" : "")} title={LEVEL_LABEL[level]} />
            ))}
          </ol>
        )}
      </div>

      <div>
        <h3>Indicadores da loja{period && " · " + period.toLowerCase()}</h3>
        <div className="account-health-metrics">
          {QUALITY_METRICS.map(({ key, name }) => {
            const metric = health.metrics.find((m) => m.key === key);
            const metricPeriod = reputationPeriodLabel(metric?.period);
            return <article key={key} className="health-metric">
              <header><span>{name}</span><strong>{metric?.ratePercent != null ? formatReputationPercent(metric.ratePercent) : "—"}</strong></header>
              <small>{metric?.ratePercent != null ? "Taxa do Mercado Livre" : "Taxa não informada"}
                {metricPeriod && metricPeriod !== period && " · " + metricPeriod.toLowerCase()}</small>
              {metric?.count != null && (metric.count > 0 || metric.ratePercent === null) && <small>{metric.count} {metric.count === 1 ? "caso informado" : "casos informados"} no indicador</small>}
            </article>;
          })}
        </div>
      </div>
      <p className="account-health-note">
        <strong>Avaliações de compradores, separadas da reputação: </strong>
        {neutralOnly
          ? "A API informou avaliações neutras no histórico. Isso não altera os indicadores da loja acima."
          : health.ratings.positivePercent !== null
            ? <>{formatReputationPercent(health.ratings.positivePercent)} de avaliações positivas{ratingPeriod && <> · {ratingPeriod.toLowerCase()}</>}</>
            : "O percentual de avaliações positivas não veio nesta consulta."}
      </p>
      <p className="account-health-note">
        A cor e os percentuais vêm da sua conta; o Radar não estima quando a reputação vai mudar.{" "}<a href={NATIVE_REPUTATION} target="_blank" rel="noreferrer">Conferir no Mercado Livre</a>
      </p>

      <div className="account-health-listings">
        <h3>Experiência de compra por anúncio</h3>
        <p className="account-health-note">É um indicador separado e não muda a cor da loja exibida acima.</p>
        {listingsError && <p className="account-health-note" role="status">{listingsError}</p>}
        {!listings && !listingsError && <p className="account-health-note" role="status">Conferindo os anúncios…</p>}
        {listings && (
          <p className="account-health-note">
            {listings.of === 0 ? "Ainda não há anúncios ativos ou pausados sincronizados." :
              listings.checked === 0 ? "O Mercado Livre não devolveu dados de experiência para os anúncios consultados." :
              `Dados disponíveis em ${listings.checked} de ${listings.of} anúncios consultados.`}
            {listings.checked > 0 && listings.atRisk.length === 0 && " Não há alertas confirmados na amostra consultada."}
          </p>
        )}
        {!!listings?.atRisk.length && (
          <ul>
            {listings.atRisk.slice(0, 5).map((r) => (
              <li key={r.mlItemId}>
                <div>
                  <strong title={r.title}>{r.title}</strong>
                  <small>
                    {r.pausedByReputation && "Pausado pelo Mercado Livre por experiência de compra · "}
                    {r.label ?? ITEM_COLOR[r.color ?? ""] ?? "Condição informada pelo Mercado Livre"}
                    {r.score != null && " · nota " + r.score}
                    {r.problems != null && " · " + r.problems + " problema(s) informado(s)"}
                  </small>
                  {r.advice && <span>{r.advice}</span>}
                </div>
                {r.permalink && <a href={r.permalink} target="_blank" rel="noreferrer">Ver anúncio</a>}
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
