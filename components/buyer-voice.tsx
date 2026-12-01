"use client";

import { useEffect, useState } from "react";
import type { BuyerVoice as Voice } from "@/lib/buyer-voice";

type Payload = Voice & { ratingAverage: number | null; partial: boolean };

/** O que os compradores perguntam e reclamam deste anúncio, com a correção de cada tema. */
export function BuyerVoice({ mlItemId }: { mlItemId: string }) {
  const [data, setData] = useState<Payload | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let alive = true;
    setData(null);
    setError("");
    fetch("/api/ml/buyer-voice?id=" + encodeURIComponent(mlItemId), { cache: "no-store" })
      .then(async (r) => {
        const b = await r.json().catch(() => null);
        if (!r.ok || !b || !Array.isArray(b.themes)) throw new Error(b?.error ?? "Não consegui ler perguntas e opiniões agora.");
        if (alive) setData(b as Payload);
      })
      .catch((e) => alive && setError(e instanceof Error ? e.message : "Não consegui ler perguntas e opiniões agora."));
    return () => {
      alive = false;
    };
  }, [mlItemId]);

  if (error) return <section className="clean-panel voice"><p className="vr-eyebrow">O que os compradores dizem</p><p className="voice-muted">{error}</p></section>;
  if (!data) return <section className="clean-panel voice"><p className="vr-eyebrow">O que os compradores dizem</p><p className="voice-muted">Lendo perguntas e opiniões…</p></section>;
  return (
    <section className="clean-panel voice" aria-labelledby="voice-title">
      <p className="vr-eyebrow">O que os compradores dizem</p>
      <h2 id="voice-title">
        {data.themes.length ? "Dúvidas e reclamações que se repetem" : "Nenhuma dúvida ou reclamação repetida"}
      </h2>
      <p className="voice-muted">
        Li {data.questionsRead} pergunta(s) e {data.reviewsRead} opinião(ões)
        {data.ratingAverage != null ? " · nota média " + data.ratingAverage.toLocaleString("pt-BR", { maximumFractionDigits: 1 }) : ""}
        {data.negativeReviews ? " · " + data.negativeReviews + " opinião(ões) com nota 3 ou menos" : ""}.
        {data.partial ? " Parte dos dados não respondeu agora." : ""}
      </p>
      {data.themes.length > 0 && (
        <ul className="voice-themes">
          {data.themes.map((t) => (
            <li key={t.key} className={t.complaints ? "is-complaint" : ""}>
              <header>
                <strong>{t.label}</strong>
                <span>
                  {[t.complaints ? t.complaints + " reclamação(ões)" : "", t.questions ? t.questions + " pergunta(s)" : ""].filter(Boolean).join(" · ")}
                </span>
              </header>
              <p className="voice-fix">{t.fix}</p>
              {t.examples.length > 0 && (
                <ul className="voice-examples">
                  {t.examples.map((x, i) => <li key={i}>“{x}”</li>)}
                </ul>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
