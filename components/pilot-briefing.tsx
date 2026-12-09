"use client";

import { useEffect, useState } from "react";
import { parseNumber } from "@/components/sourcing/format";
import type { PilotAction } from "@/lib/pilot/briefing";
import { canSayNoPriorities, homePriorities } from "@/lib/home-priorities";

type Briefing = {
  generatedAt: string;
  actions: PilotAction[];
  totalStake: number;
  historyComplete?: boolean;
  assumptions: string[];
  error?: string;
};

const money = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });

export function PilotBriefing({ historyComplete = true }: { historyComplete?: boolean }) {
  const [data, setData] = useState<Briefing | null>(null);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [disconnected, setDisconnected] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const [done, setDone] = useState<Record<string, string>>({});

  useEffect(() => {
    let active = true;
    fetch("/api/pilot/briefing", { cache: "no-store" })
      .then(async (r) => {
        if (r.status === 409) { if (active) setDisconnected(true); return null; }
        const body = (await r.json().catch(() => ({}))) as Briefing;
        if (!r.ok || !Array.isArray(body.actions)) throw new Error("Não foi possível carregar as prioridades.");
        // O aviso de imposto já aparece no topo do Início; não repete aqui.
        return { ...body, assumptions: Array.isArray(body.assumptions) ? body.assumptions.filter((a: string) => !a.startsWith("Imposto")) : [] };
      })
      .then((body) => { if (active) setData(body); })
      .catch((e) => { if (active) setError(e instanceof Error ? e.message : "Falha no briefing."); });
    return () => { active = false; };
  }, [attempt]);

  if (disconnected) return (
    <section className="clean-panel pilot" aria-labelledby="pilot-title">
      <h2 id="pilot-title">Confira sua conexão</h2>
      <p className="pilot-sub">O Radar não conseguiu consultar sua conta do Mercado Livre.</p>
      <a className="vr-btn vr-btn--small" href="/integracoes">Ver conexão</a>
    </section>
  );
  if (error) return (
    <section className="clean-panel pilot" aria-label="Prioridades">
      <h2>Não foi possível carregar as prioridades</h2>
      <button className="vr-btn vr-btn--small" onClick={() => { setError(""); setAttempt((value) => value + 1); }}>Tentar novamente</button>
    </section>
  );
  if (!data)
    return (
      <section className="clean-panel pilot" aria-busy="true">
        <p className="page-kicker">Prioridades</p>
        <h2>Lendo seus pedidos, estoque e perguntas…</h2>
      </section>
    );

  const complete = historyComplete && data.historyComplete === true;
  const priorities = homePriorities(data.actions, complete);
  const featured = priorities.filter(priority => !priority.repeated).slice(0, 3);
  const more = priorities.length - featured.length;
  const visible = showAll ? priorities : featured;
  const trustworthyEmpty = canSayNoPriorities({
    dashboardHistoryComplete: historyComplete,
    briefingHistoryComplete: data.historyComplete,
    omitted: data.actions.length - priorities.length,
    assumptions: data.assumptions,
  });
  return (
    <section className="clean-panel pilot" aria-labelledby="pilot-title">
      <header className="pilot-head">
        <div>
          <p className="vr-eyebrow">PRÓXIMAS AÇÕES</p>
          <h2 id="pilot-title">O que merece atenção</h2>
          <p className="pilot-sub">
            {priorities.length ? "Veja o motivo e o próximo passo para cada anúncio."
              : trustworthyEmpty ? "Nenhuma pendência encontrada nos dados conferidos."
              : "Ainda não há uma prioridade confirmada. Parte dos dados pode estar faltando."}
          </p>
        </div>
      </header>
      {!complete && priorities.length > 0 && <p className="home-note">Histórico incompleto. As sugestões de reposição ficam ocultas até a conferência.</p>}
      {!!visible.length && (
        <ol className="pilot-list" id="home-priority-list">
          {visible.map(({ action, title, reason, label, tone, href, inline, plainDetail }) => (
            <li key={action.id} className={`pilot-item pilot-item--${tone}`}>
              <div className="pilot-item-main">
                <strong className="pilot-headline">{title}</strong>
                <p className="pilot-product" title={action.title}>{action.title}</p>
                <p className="pilot-plain-reason">{reason}</p>
                {plainDetail && (
                  <details className="pilot-formula"><summary>Ver detalhe</summary><p>{action.detail}</p></details>
                )}
                {done[action.id] && <p className="pilot-done" role="status">{done[action.id]}</p>}
              </div>
              <div className="pilot-item-side">
                {!done[action.id] && (inline ? (
                  <details className="pilot-inline-action">
                    <summary>{label}</summary>
                    <PilotExecute action={action} onDone={(message) => setDone((d) => ({ ...d, [action.id]: message }))} />
                  </details>
                ) : (
                  <a className="vr-btn vr-btn--small" href={href} {...(/^https?:/.test(href) ? { target: "_blank", rel: "noreferrer" } : {})}>{label}</a>
                ))}
              </div>
            </li>
          ))}
        </ol>
      )}
      {more > 0 && (
        <button type="button" className="secondary pilot-more" aria-expanded={showAll} aria-controls="home-priority-list" onClick={() => setShowAll((v) => !v)}>
          {showAll ? "Mostrar só as principais" : `Ver mais ${more} ${more === 1 ? "ação" : "ações"}`}
        </button>
      )}
      {!!data.assumptions.length && (
        <details className="pilot-formula pilot-coverage"><summary>O que o Radar conseguiu conferir</summary>
          <ul className="pilot-notes">{data.assumptions.map((item, i) => <li key={i}>{item}</li>)}</ul>
        </details>
      )}
    </section>
  );
}

async function post<T>(url: string, body: unknown): Promise<T> {
  const response = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = (await response.json().catch(() => ({}))) as T & { error?: string };
  if (!response.ok) throw new Error(data.error || "Não foi possível concluir.");
  return data;
}

function PilotExecute({ action, onDone }: { action: PilotAction; onDone: (message: string) => void }) {
  const exec = action.execute;
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [text, setText] = useState("");
  if (!exec || exec.type === "PRICE") return null;

  if (exec.type === "COST") {
    const value = parseNumber(text) ?? NaN;
    const save = async () => {
      setBusy(true); setError("");
      try {
        const r = await fetch("/api/ml/products/cost", {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ mlItemId: action.mlItemId, supplierPrice: value }),
        });
        const body = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(body.error ?? "Não foi possível salvar.");
        onDone(`Custo de ${money.format(value)} salvo.`);
      } catch (e) { setError(e instanceof Error ? e.message : "Não foi possível salvar."); }
      finally { setBusy(false); }
    };
    return (
      <div className="pilot-exec pilot-exec--inline">
        <div className="pilot-exec-row">
          <input aria-label={`Custo por unidade de ${action.title}`} inputMode="decimal" placeholder="R$ por unidade" value={text} onChange={(e) => setText(e.target.value)} />
          <button type="button" className="vr-btn vr-btn--small" disabled={busy || !(value > 0)} onClick={() => void save()}>
            {busy ? "Salvando…" : "Salvar custo"}
          </button>
        </div>
        {error && <p className="pilot-exec-error" role="alert">{error}</p>}
      </div>
    );
  }

  const question = exec;
  async function draft() {
    setBusy(true); setError("");
    try {
      const r = await post<{ draft: string; problems: string[] }>(`/api/pilot/questions/${question.questionId}/draft`, {});
      setText(r.draft);
      setConfirming(false);
      if (r.problems.length) setError(r.problems.join(" "));
    } catch (e) { setError(e instanceof Error ? e.message : "Não foi possível preparar o texto."); }
    finally { setBusy(false); }
  }

  async function apply() {
    setBusy(true); setError("");
    try {
      await post(`/api/pilot/questions/${question.questionId}/answer`, { text, confirm: true });
      onDone("Resposta publicada no Mercado Livre.");
    } catch (e) { setError(e instanceof Error ? e.message : "Não foi possível responder."); }
    finally { setBusy(false); }
  }

  return (
    <div className="pilot-exec">
      <label className="pilot-exec-label" htmlFor={`reply-${question.questionId}`}>Sua resposta</label>
      <textarea id={`reply-${question.questionId}`} rows={3} value={text} maxLength={1000} onChange={(e) => { setText(e.target.value); setConfirming(false); }} />
      <div className="pilot-exec-row">
        <button type="button" className="secondary" disabled={busy} onClick={() => void draft()}>Sugerir resposta</button>
        {!confirming && <button type="button" className="vr-btn vr-btn--small" disabled={busy || !text.trim()} onClick={() => setConfirming(true)}>Revisar envio</button>}
      </div>
      {confirming && <div className="pilot-exec-confirm">
        <p>Enviar esta resposta ao comprador pelo Mercado Livre?</p>
        <button type="button" className="secondary" disabled={busy} onClick={() => setConfirming(false)}>Voltar</button>
        <button type="button" className="vr-btn vr-btn--small" disabled={busy || !text.trim()} onClick={() => void apply()}>Confirmar resposta</button>
      </div>}
      {error && <p className="pilot-exec-error" role="alert">{error}</p>}
    </div>
  );
}
