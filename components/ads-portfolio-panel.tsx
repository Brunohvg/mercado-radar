"use client";

import { useEffect, useState } from "react";
import type { Portfolio } from "@/lib/ads-portfolio";

const brl = new Intl.NumberFormat("pt-BR", {
  style: "currency",
  currency: "BRL",
});
const groups = ["Prioridades", "Toda a carteira"] as const;
const priorities = ["Pausar e revisar", "Testar Ads", "Aumentar orçamento", "Revisar oferta"];
const tones: Record<string, string> = {
  "Testar Ads": "good",
  "Aumentar orçamento": "good",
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
  const [term, setTerm] = useState("");
  const selected = group === "Prioridades" ? urgent : items.filter(item =>
    (item.title + " " + item.id).toLocaleLowerCase("pt-BR").includes(term.trim().toLocaleLowerCase("pt-BR")));
  const needsSync = items.some(i => i.action === "Aguardar dados" && i.reason.startsWith("Sincronize"));
  const [syncing, setSyncing] = useState(false);
  const [applying, setApplying] = useState<string | null>(null);
  async function applyCost(mlItemId: string, supplierPrice: number) {
    setApplying(mlItemId);
    setError("");
    try {
      const res = await fetch("/api/ml/products/cost", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ mlItemId, supplierPrice }),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok) throw new Error(body?.error || "Não foi possível salvar o custo.");
      setAttempt((value) => value + 1);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Não foi possível salvar o custo.");
    } finally {
      setApplying(null);
    }
  }
  async function syncAndReview() {
    setSyncing(true);
    setError("");
    try {
      for (const url of ["/api/ml/products?refresh=1", "/api/ml/sales?days=30&refresh=1"]) {
        const res = await fetch(url, {cache:"no-store"});
        const body = await res.json();
        if (!res.ok || body.error) throw new Error(body.error || "Falha na sincronização.");
        if (body.sync?.truncated) throw new Error("Histórico parcial. Confira a sincronização em Vendas.");
      }
      setAttempt(value => value + 1);
    } catch(e) {setError(e instanceof Error ? e.message : "Falha na sincronização.");}
    finally {setSyncing(false);}
  }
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
          disabled={loading || syncing}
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
          {items.length > 0 && (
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
          {group === "Prioridades" && !urgent.length && items.length > 0 && <div className="ads-decision-empty">
            <strong>{needsSync ? "Atualize o histórico para avaliar novos testes" : "Nenhum novo teste indicado agora"}</strong>
            {needsSync ? <button className="clean-primary" disabled={syncing || loading} onClick={syncAndReview}>{syncing ? "Sincronizando…" : "Sincronizar 30 dias e avaliar"}</button> :
              <p>Consulte a carteira para ver o motivo de cada decisão.</p>}
          </div>}
          {!items.length && (
            <p>
              Sincronize seus anúncios ativos na integração Mercado Livre para
              receber recomendações.
            </p>
          )}
          {group === "Toda a carteira" && <label className="ads-search">Buscar na carteira<input type="search" placeholder="Nome ou código MLB" value={term} onChange={event => { setTerm(event.target.value); setLimit(6); }} /></label>}
          {group === "Toda a carteira" && term && !selected.length && <p>Nenhum anúncio corresponde à busca.</p>}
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
                  {["Testar Ads", "Pausar e revisar", "Aumentar orçamento"].includes(i.action) && <a href="https://ads.mercadolivre.com.br/" target="_blank" rel="noreferrer">Abrir gerenciador de Ads ↗</a>}
                  {i.action === "Aguardar dados" && i.reason.startsWith("Revise custos") && i.costSuggestion &&
                    <div className="ads-cost-suggestion">
                      <small>{i.costSuggestion.reason}</small>
                      <button type="button" className="clean-secondary" disabled={applying === i.id} onClick={() => applyCost(i.id, i.costSuggestion!.supplierPrice)}>
                        {applying === i.id ? "Salvando…" : "Usar custo de " + brl.format(i.costSuggestion.supplierPrice)}
                      </button>
                    </div>}
                  {i.action === "Aguardar dados" && i.reason.startsWith("Revise custos") && !i.costSuggestion &&
                    <a href={"/produtos?item=" + encodeURIComponent(i.id)}>Informar o custo deste produto</a>}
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
                        Cada venda vinda do anúncio pode custar até{" "}
                        {brl.format(i.perUnit)}
                        {i.acosTarget != null ? " (ACOS máximo de " + i.acosTarget.toLocaleString("pt-BR") + "%)" : ""}.
                      </p>
                    )}
                  </details>
                </div>
                {i.daily > 0 && <div className="ads-review-budget">
                  <small>Aporte adicional</small>
                  <strong>
                    {brl.format(i.daily)}
                    {i.daily > 0 && <small> / dia</small>}
                  </strong>
                  {i.daily > 0 && (
                    <span>Até {brl.format(i.total)} em 7 dias</span>
                  )}
                </div>}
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
