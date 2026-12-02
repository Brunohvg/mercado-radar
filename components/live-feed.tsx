"use client";

import { useEffect, useState } from "react";

type Entry = { kind: string; title: string; href: string; at: string; ref: string | null; repeats: number; detail: string | null; pending: boolean | null };
type Question = { id: string; itemId: string; title: string; text: string; at: string };
type Payload = { receiving: boolean; lastAt: string | null; unansweredQuestions: number | null; questions?: Question[]; callbackUrl: string; feed: Entry[] };

async function post<T>(url: string, body: unknown): Promise<T> {
  const r = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const b = await r.json().catch(() => null);
  if (!r.ok) throw new Error(b?.error ?? "Não deu certo agora.");
  return b as T;
}

/** Uma pergunta do comprador com resposta ali mesmo: rascunho da IA opcional e envio só com o clique. */
function QuestionRow({ q, onAnswered }: { q: Question; onAnswered: (id: string) => void }) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState<"" | "draft" | "send">("");
  const [error, setError] = useState("");
  async function draft() {
    setBusy("draft");
    setError("");
    try {
      const r = await post<{ draft: string; problems?: string[] }>(`/api/pilot/questions/${q.id}/draft`, {});
      setText(r.draft);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Não consegui sugerir agora.");
    } finally {
      setBusy("");
    }
  }
  async function send() {
    setBusy("send");
    setError("");
    try {
      await post(`/api/pilot/questions/${q.id}/answer`, { text, confirm: true });
      onAnswered(q.id);
    } catch (e) {
      setError(e instanceof Error ? e.message : "O Mercado Livre recusou a resposta.");
    } finally {
      setBusy("");
    }
  }
  return (
    <li className={"qa-row" + (open ? " is-open" : "")}>
      <div className="qa-head">
        <div>
          <strong>“{q.text}”</strong>
          <small>{q.title} · {ago(q.at) === "agora" ? "agora" : "há " + ago(q.at)}</small>
        </div>
        {!open ? (
          <button type="button" className="vr-btn vr-btn--small" onClick={() => setOpen(true)}>Responder</button>
        ) : null}
      </div>
      {open ? (
        <div className="qa-box">
          <textarea value={text} onChange={(e) => setText(e.target.value)} rows={3} maxLength={2000} placeholder="Escreva a resposta como se fosse no Mercado Livre." aria-label="Resposta" />
          {error ? <p className="qa-error" role="alert">{error}</p> : null}
          <div className="qa-actions">
            <button type="button" className="vr-btn vr-btn--small vr-btn--ghost" disabled={busy !== ""} onClick={() => void draft()}>
              {busy === "draft" ? "Pensando…" : "Sugerir com IA"}
            </button>
            <button type="button" className="vr-btn vr-btn--small" disabled={busy !== "" || text.trim().length < 2} onClick={() => void send()}>
              {busy === "send" ? "Enviando…" : "Enviar resposta"}
            </button>
            <button type="button" className="qa-cancel" onClick={() => setOpen(false)}>Fechar</button>
          </div>
          <small className="qa-note">A resposta vai para o Mercado Livre só quando você clicar em Enviar.</small>
        </div>
      ) : null}
    </li>
  );
}

const ICON: Record<string, string> = { question: "?", order: "$", claim: "!", price: "R$", catalog: "★", promotion: "%", item: "▤", shipment: "➜", message: "✉", other: "•" };

function ago(iso: string) {
  const min = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
  if (min < 1) return "agora";
  if (min < 60) return min + " min";
  const h = Math.round(min / 60);
  return h < 24 ? h + " h" : Math.round(h / 24) + " d";
}

/** Avisos do Mercado Livre em tempo quase real (atualiza a cada minuto com a tela aberta). */
export function LiveFeed() {
  const [data, setData] = useState<Payload | null>(null);
  useEffect(() => {
    let alive = true;
    const load = () =>
      fetch("/api/notifications/feed", { cache: "no-store" })
        .then(async (r) => {
          const b = await r.json().catch(() => null);
          if (alive && r.ok && b && Array.isArray(b.feed)) setData(b as Payload);
        })
        .catch(() => undefined);
    void load();
    const timer = setInterval(() => document.visibilityState === "visible" && void load(), 60_000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, []);
  if (!data) return null;
  return (
    <section className="clean-panel live-feed" aria-labelledby="live-feed-title">
      <p className="vr-eyebrow">Agora na sua loja</p>
      <h2 id="live-feed-title">
        {data.unansweredQuestions ? data.unansweredQuestions + " pergunta(s) esperando resposta" : "Avisos do Mercado Livre"}
      </h2>
      {data.questions?.length ? (
        <ul className="qa-list" aria-label="Perguntas sem resposta, das mais antigas para as mais novas">
          {data.questions.map((q) => (
            <QuestionRow
              key={q.id}
              q={q}
              onAnswered={(id) =>
                setData((d) => (d ? { ...d, questions: d.questions?.filter((x) => x.id !== id), unansweredQuestions: Math.max(0, (d.unansweredQuestions ?? 1) - 1) } : d))
              }
            />
          ))}
        </ul>
      ) : null}
      {data.questions?.length ? <p className="live-feed-muted">Responder rápido ajuda a vender: muita gente compra de quem responde primeiro.</p> : null}
      {!data.receiving ? (
        <div className="live-feed-setup">
          <p>O Mercado Livre ainda não mandou nenhum aviso para o Radar. Para receber pergunta, venda e reclamação na hora, cadastre esta URL de notificações no seu aplicativo do DevCenter:</p>
          <code>{data.callbackUrl}</code>
          <p className="live-feed-muted">Marque os tópicos: questions, orders_v2, items, claims, items_prices, catalog_item_competition_status e public_candidates.</p>
        </div>
      ) : !data.feed.length ? (
        <p className="live-feed-muted">Nada novo nas últimas 48 horas.</p>
      ) : (
        <ul>
          {data.feed.slice(0, 8).map((e) => (
            <li key={e.kind + e.ref + e.at} className={"kind-" + e.kind + (e.pending ? " is-pending" : "")}>
              <span className="live-feed-icon" aria-hidden="true">{ICON[e.kind] ?? "•"}</span>
              <a href={e.href} target={e.href.startsWith("http") ? "_blank" : undefined} rel="noreferrer">
                <strong>{e.title}</strong>
                {e.detail && <small>“{e.detail.length > 90 ? e.detail.slice(0, 87) + "…" : e.detail}”</small>}
                {e.kind === "question" && e.pending === false && <small>Já respondida.</small>}
              </a>
              <time dateTime={e.at}>{ago(e.at)}</time>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
