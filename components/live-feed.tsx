"use client";

import { useEffect, useState } from "react";

type Entry = { kind: string; title: string; href: string; at: string; ref: string | null; repeats: number; detail: string | null; pending: boolean | null };
type Payload = { receiving: boolean; lastAt: string | null; unansweredQuestions: number | null; callbackUrl: string; feed: Entry[] };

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
