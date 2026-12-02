"use client";

import Link from "next/link";
import { useState } from "react";
import type { AssistantAnswer } from "@/lib/assistant/answer";

const SUGGESTIONS = [
  "O que eu faço hoje?",
  "Quanto preciso de estoque para 15 dias?",
  "Onde vale fazer anúncio pago?",
  "Quanto faturei nos últimos 7 dias?",
  "Quais produtos dão prejuízo?",
  "Minha reputação está em risco?",
];

type Reply = { question: string; answer: AssistantAnswer; text: string | null };

/** Pergunte ao Radar: perguntas em português, respostas com os números da loja. */
export function RadarAssistant({ compact = false }: { compact?: boolean }) {
  const [question, setQuestion] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [reply, setReply] = useState<Reply | null>(null);

  async function ask(q: string) {
    const text = q.trim();
    if (text.length < 2 || busy) return;
    setBusy(true);
    setError("");
    try {
      const res = await fetch("/api/assistant", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ question: text }),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok || !body?.answer) throw new Error(body?.error || "Não consegui responder agora.");
      setReply({ question: text, answer: body.answer, text: body.text ?? null });
      setQuestion("");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Não consegui responder agora.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className={"radar-ask" + (compact ? " is-compact" : "")} aria-labelledby="radar-ask-title">
      <div className="radar-ask-head">
        <span className="radar-ask-icon" aria-hidden="true">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M12 3v2M12 19v2M5 12H3M21 12h-2M6.3 6.3 4.9 4.9M19.1 19.1l-1.4-1.4M6.3 17.7l-1.4 1.4M19.1 4.9l-1.4 1.4" /><circle cx="12" cy="12" r="4" /></svg>
        </span>
        <div>
          <p className="radar-ask-kicker">Pergunte ao Radar</p>
          <h2 id="radar-ask-title">Pergunte com as suas palavras</h2>
        </div>
      </div>
      <p className="radar-ask-sub">Respondo com os números reais da sua loja: vendas, estoque, lucro e anúncios.</p>

      <form
        className="radar-ask-form"
        onSubmit={(event) => {
          event.preventDefault();
          void ask(question);
        }}
      >
        <label className="sr-only" htmlFor="radar-ask-input">Sua pergunta</label>
        <input
          id="radar-ask-input"
          value={question}
          onChange={(event) => setQuestion(event.target.value)}
          placeholder="Ex.: vale fazer anúncio pago na cola quente?"
          maxLength={500}
          autoComplete="off"
        />
        <button type="submit" disabled={busy || question.trim().length < 2}>
          {busy ? "Pensando…" : "Perguntar"}
        </button>
      </form>

      {!reply && (
        <div className="radar-ask-chips" aria-label="Sugestões de pergunta">
          {SUGGESTIONS.map((s) => (
            <button type="button" key={s} onClick={() => void ask(s)} disabled={busy}>
              {s}
            </button>
          ))}
        </div>
      )}

      {error && <p className="radar-ask-error" role="alert">{error}</p>}

      {reply && (
        <div className="radar-ask-answer" aria-live="polite">
          <p className="radar-ask-q">“{reply.question}”</p>
          <strong>{reply.answer.title}</strong>
          {reply.text ? (
            <p>{reply.text}</p>
          ) : (
            reply.answer.lines.map((line, i) => <p key={i}>{line}</p>)
          )}
          {!!reply.answer.candidates?.length && (
            <div className="radar-ask-chips">
              {reply.answer.candidates.map((c) => (
                <button type="button" key={c.id} onClick={() => void ask(reply.question + " " + c.title)} disabled={busy}>
                  {c.title}
                </button>
              ))}
            </div>
          )}
          <div className="radar-ask-actions">
            {reply.answer.link && <Link href={reply.answer.link.href}>{reply.answer.link.label} →</Link>}
            <button type="button" onClick={() => setReply(null)}>Nova pergunta</button>
          </div>
        </div>
      )}
    </section>
  );
}
