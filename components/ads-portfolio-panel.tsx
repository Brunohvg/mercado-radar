"use client";

import { useEffect, useState } from "react";
import type { Portfolio } from "@/lib/ads-portfolio";

const brl = new Intl.NumberFormat("pt-BR", {
  style: "currency",
  currency: "BRL",
});
const groups = ["Prioridades", "Toda a carteira"] as const;
const priorities = ["Testar Ads", "Pausar e revisar", "Revisar oferta"];
const tones: Record<string, string> = {
  "Testar Ads": "good",
  "Pausar e revisar": "risk",
  "Revisar oferta": "warn",
};

export function AdsPortfolioPanel() {
  const [review, setReview] = useState<Portfolio | null>(null);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [loading, setLoading] = useState(true);
  const [group, setGroup] = useState<(typeof groups)[number]>("Prioridades");
  const [limit, setLimit] = useState(6);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError("");
    async function load() {
      try {
        const res = await fetch("/api/ml/ads/recommendations", {
          method: attempt ? "POST" : "GET",
          cache: "no-store",
          signal: controller.signal,
        });
        const body = await res.json();
        if (!res.ok)
          throw new Error(body.error || "Falha ao carregar a análise.");
        setReview(body);
      } catch (e) {
        if (!controller.signal.aborted)
          setError(
            e instanceof Error ? e.message : "Falha ao carregar a análise.",
          );
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }
    void load();
    return () => controller.abort();
  }, [attempt]);

  const items = review?.items ?? [];
  const urgent = items.filter((i) => priorities.includes(i.action));
  const selected = group === "Prioridades" && urgent.length ? urgent : items;
  return (
    <section
      className="clean-panel ads-margin-panel"
      aria-labelledby="ads-portfolio-title"
    >
      <div className="ads-margin-head">
        <div>
          <h2 id="ads-portfolio-title">Onde investir</h2>
          <p className="ads-review-meta">
            {review
              ? items.length +
                " anúncios ativos sincronizados · margem desejada de " +
                review.targetMargin +
                "% · " +
                new Date(review.checkedAt).toLocaleString("pt-BR", {
                  dateStyle: "short",
                  timeStyle: "short",
                })
              : "Análise da carteira dos últimos 30 dias"}
          </p>
        </div>
        <button
          className="clean-secondary"
          type="button"
          disabled={loading}
          onClick={() => setAttempt((a) => a + 1)}
        >
          {loading ? "Analisando…" : "Reavaliar carteira"}
        </button>
      </div>
      {error && (
        <p role="alert" className="ads-note">
          {error}
        </p>
      )}
      {review && (
        <>
          {!!urgent.length && (
            <div className="ads-chips" aria-label="Filtrar recomendações">
              {groups.map((g) => (
                <button
                  type="button"
                  key={g}
                  aria-pressed={group === g}
                  className={"ads-chip" + (group === g ? " is-active" : "")}
                  onClick={() => {
                    setGroup(g);
                    setLimit(6);
                  }}
                >
                  {g} · {g === "Prioridades" ? urgent.length : items.length}
                </button>
              ))}
            </div>
          )}
          {!items.length && (
            <p>
              Sincronize seus anúncios ativos na integração Mercado Livre para
              receber recomendações.
            </p>
          )}
          <ul className="ads-margin-list">
            {selected.slice(0, limit).map((i) => (
              <li
                key={i.id}
                className={
                  "ads-margin-row tone-" + (tones[i.action] ?? "muted")
                }
              >
                <div className="ads-review-copy">
                  <span
                    className={
                      "ads-verdict tone-" + (tones[i.action] ?? "muted")
                    }
                  >
                    {i.action}
                  </span>
                  <strong>{i.title}</strong>
                  <p>{i.reason}</p>
                  {i.action === "Revisar oferta" && <a href={"/melhorar-anuncio?item=" + encodeURIComponent(i.id)}>Revisar este anúncio →</a>}
                  <details>
                    <summary>Ver dados da decisão</summary>
                    <p>
                      {i.id} · {i.orders} pedidos pagos · {i.visits ?? "—"}{" "}
                      visitas em 30 dias · {i.stock} em estoque
                    </p>
                    <p>
                      {i.median == null
                        ? "Amostra de mercado insuficiente para calcular a mediana."
                        : "Mediana de " +
                          i.offers +
                          " ofertas semelhantes: " +
                          brl.format(i.median) +
                          "."}
                    </p>
                    {i.perUnit > 0 && (
                      <p>
                        Teto de publicidade por unidade adicional:{" "}
                        {brl.format(i.perUnit)}.
                      </p>
                    )}
                  </details>
                </div>
                <div className="ads-review-budget">
                  <small>Aporte adicional</small>
                  <strong>
                    {brl.format(i.daily)}
                    {i.daily > 0 && <small> / dia</small>}
                  </strong>
                  {i.daily > 0 && (
                    <span>Até {brl.format(i.total)} em 7 dias</span>
                  )}
                </div>
              </li>
            ))}
          </ul>
          {selected.length > limit && (
            <button
              type="button"
              className="clean-secondary"
              onClick={() => setLimit((n) => n + 12)}
            >
              Mostrar mais {Math.min(12, selected.length - limit)}
            </button>
          )}
        </>
      )}
    </section>
  );
}
