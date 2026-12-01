"use client";

import { useEffect, useState } from "react";

type Level = 1 | 2 | 3 | 4 | 5;
type Metric = {
  key: "claims" | "cancellations" | "delayed";
  name: string;
  count: number;
  base: number;
  ratePercent: number;
  level: Level;
  counting: boolean;
  limitPercent: number | null;
  headroom: number | null;
  message: string;
};
type Health = {
  level: Level | null;
  levelLabel: string;
  realLevel: Level | null;
  protectedUntil: string | null;
  medal: string | null;
  period: string | null;
  sales: number;
  metrics: Metric[];
  weakest: Metric | null;
  headline: string;
  tone: "good" | "warn" | "risk" | "muted";
};
type AtRisk = {
  mlItemId: string;
  title: string;
  permalink: string | null;
  score: number | null;
  label: string | null;
  pausedByReputation: boolean;
  problems: number | null;
  advice: string | null;
};
type Payload = { health: Health; listings: { checked: number; of: number; atRisk: AtRisk[] } };

const LEVELS: Array<{ level: Level; label: string }> = [
  { level: 1, label: "Vermelho" },
  { level: 2, label: "Laranja" },
  { level: 3, label: "Amarelo" },
  { level: 4, label: "Verde-claro" },
  { level: 5, label: "Verde" },
];
// Limites oficiais MLB (mesma tabela de lib/account-health.ts), só para desenhar a régua.
const LIMITS: Record<Metric["key"], number[]> = {
  claims: [1, 2, 4.5, 8],
  cancellations: [0.5, 1.5, 3.5, 4],
  delayed: [6, 10, 18, 22],
};
const pct = (v: number) => v.toLocaleString("pt-BR", { maximumFractionDigits: 1 }) + "%";
const period = (p: string | null) => {
  const days = Number.parseInt(String(p ?? ""), 10);
  return Number.isFinite(days) ? `últimos ${days} dias` : "período do Mercado Livre";
};

function Ruler({ metric }: { metric: Metric }) {
  const limits = LIMITS[metric.key];
  const max = limits[3] * 1.25;
  const pos = Math.min(100, (metric.ratePercent / max) * 100);
  return (
    <div className="health-ruler" aria-hidden="true">
      <div className="health-ruler-track">
        {[0, ...limits].map((from, i) => {
          const to = i < limits.length ? limits[i] : max;
          return <span key={i} className={"health-band lvl-" + (5 - i)} style={{ width: ((to - from) / max) * 100 + "%" }} />;
        })}
      </div>
      <i className="health-ruler-mark" style={{ left: pos + "%" }} />
    </div>
  );
}

/** Saúde da conta: reputação com aviso antes de cair de cor. */
export function AccountHealth() {
  const [data, setData] = useState<Payload | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let alive = true;
    fetch("/api/ml/account-health", { cache: "no-store" })
      .then(async (r) => {
        const body = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(body.error ?? "Não consegui ler sua reputação agora.");
        // Resposta fora do formato (HTML, proxy, versão antiga) não pode derrubar o Início.
        if (!body?.health || !Array.isArray(body.health.metrics) || !Array.isArray(body.listings?.atRisk))
          throw new Error("Não consegui ler sua reputação agora.");
        return body as Payload;
      })
      .then((b) => alive && setData(b))
      .catch((e) => alive && setError(e instanceof Error ? e.message : "Não consegui ler sua reputação agora."));
    return () => {
      alive = false;
    };
  }, []);
  if (error) return <section className="clean-panel account-health account-health--error"><p className="vr-eyebrow">Saúde da conta</p><p>{error}</p></section>;
  if (!data) return null;
  const { health, listings } = data;
  return (
    <section className={"clean-panel account-health tone-" + health.tone} aria-labelledby="account-health-title">
      <div className="account-health-head">
        <div>
          <p className="vr-eyebrow">Saúde da conta · {period(health.period)}</p>
          <h2 id="account-health-title">
            Reputação <span className={"health-pill lvl-" + (health.level ?? 0)}>{health.levelLabel}</span>
            {health.medal && <span className="health-medal">{health.medal}</span>}
          </h2>
          <p className="account-health-headline">{health.headline}</p>
          {health.realLevel && (
            <p className="account-health-protect">
              Você está em proteção{health.protectedUntil ? " até " + new Date(health.protectedUntil).toLocaleDateString("pt-BR") : ""}. Sem ela, a cor seria{" "}
              {LEVELS.find((l) => l.level === health.realLevel)?.label.toLowerCase()}.
            </p>
          )}
        </div>
        {health.level && (
          <ol className="health-scale" aria-label={"Sua cor: " + health.levelLabel}>
            {LEVELS.map((l) => (
              <li key={l.level} className={"lvl-" + l.level + (l.level === health.level ? " is-current" : "")} title={l.label} />
            ))}
          </ol>
        )}
      </div>

      {health.metrics.length > 0 && (
        <div className="account-health-metrics">
          {health.metrics.map((m) => (
            <article key={m.key} className={"health-metric" + (health.weakest?.key === m.key ? " is-weakest" : "")}>
              <header>
                <span>{m.name}</span>
                <strong>{pct(m.ratePercent)}</strong>
              </header>
              <Ruler metric={m} />
              <small>
                {m.count} de {m.base} {m.key === "delayed" ? "envios" : "vendas"}
                {m.counting ? "" : " · ainda não pesa"}
              </small>
              <p>{m.message}</p>
            </article>
          ))}
        </div>
      )}

      {listings.atRisk.length > 0 && (
        <div className="account-health-listings">
          <h3>Anúncios com experiência de compra ruim</h3>
          <ul>
            {listings.atRisk.slice(0, 5).map((r) => (
              <li key={r.mlItemId}>
                <div>
                  <strong title={r.title}>{r.title}</strong>
                  <small>
                    {r.pausedByReputation ? "Pausado pelo Mercado Livre por experiência de compra · " : ""}
                    {r.label ?? "Fora do verde"}
                    {r.score != null ? " · nota " + r.score : ""}
                    {r.problems != null ? " · " + r.problems + " problema(s) em 180 dias" : ""}
                  </small>
                  {r.advice && <span>{r.advice}</span>}
                </div>
                {r.permalink && (
                  <a href={r.permalink} target="_blank" rel="noreferrer">
                    Ver anúncio
                  </a>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
      <p className="account-health-note">
        Dados oficiais da sua conta no Mercado Livre. Cores pela tabela de reputação do Brasil; a folga considera o mesmo volume de vendas.
        {listings.of > 0 && ` Experiência de compra conferida em ${listings.checked} dos ${listings.of} anúncios que mais vendem.`}
      </p>
    </section>
  );
}
