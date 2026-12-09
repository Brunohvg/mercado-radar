"use client";

import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import type { CatalogFicha, CatalogSearchCard } from "@/lib/ml-catalog-review";

type Detail = { ficha: CatalogFicha; consultedAt: string; preflight: {
  match: "REVIEW_REQUIRED" | "PRODUCT_BLOCKED"; writeScopeRecorded: boolean;
  accountEligibility: "NOT_VALIDATED"; publicationEnabled: false;
} };

const checklist = [
  "Comparei a marca e o modelo com o produto que tenho em mãos.",
  "Conferi a variação: cor, tamanho, volume ou outra característica que muda o que será entregue.",
  "A quantidade, a apresentação e a embalagem são as mesmas da ficha. Quando há código de barras, também conferi o código.",
];
const money = (value: number) => value.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

async function queryCatalog<T>(parameter: { q: string } | { id: string }, signal: AbortSignal): Promise<T> {
  const res = await fetch("/api/ml/catalog-review?" + new URLSearchParams(parameter), { signal, cache: "no-store" });
  const body = await res.json().catch(() => null);
  if (!res.ok || !body) throw new Error(body?.error || "Não consegui consultar o catálogo agora.");
  return body as T;
}

function CatalogPicture({ url, className }: { url?: string | null; className?: string }) {
  return url ? <img className={className} src={url} alt="" decoding="async" referrerPolicy="no-referrer" />
    : <div className={className} aria-hidden="true">Sem foto</div>;
}

export function CatalogReviewPicker({ initialQuery = "", returnHref = "/assistente-anuncios" }: { initialQuery?: string; returnHref?: string }) {
  const [term, setTerm] = useState(initialQuery);
  const [submitted, setSubmitted] = useState("");
  const [cards, setCards] = useState<CatalogSearchCard[]>([]);
  const [detail, setDetail] = useState<Detail | null>(null);
  const [checks, setChecks] = useState<boolean[]>(checklist.map(() => false));
  const [busy, setBusy] = useState<"search" | "detail" | null>(null);
  const [error, setError] = useState("");
  const [reviewed, setReviewed] = useState(false);
  const [barcodeSearch, setBarcodeSearch] = useState(false);
  const control = useRef<AbortController | null>(null);
  const detailsHeading = useRef<HTMLHeadingElement | null>(null);
  const resultsHeading = useRef<HTMLHeadingElement | null>(null);

  useEffect(() => () => control.current?.abort(), []);
  useEffect(() => { if (detail) detailsHeading.current?.focus(); }, [detail]);
  useEffect(() => { if (submitted && !detail && !busy) resultsHeading.current?.focus(); }, [submitted, detail, busy]);

  function resetWork(kind: "search" | "detail") {
    control.current?.abort();
    const next = new AbortController();
    control.current = next;
    setBusy(kind);
    setError("");
    setReviewed(false);
    setChecks(checklist.map(() => false));
    return next;
  }

  async function select(id: string) {
    const slice = resetWork("detail");
    setDetail(null);
    try {
      const result = await queryCatalog<Detail>({ id }, slice.signal);
      if (!slice.signal.aborted) setDetail(result);
    } catch (e) {
      if (!slice.signal.aborted) setError(e instanceof Error ? e.message : "Não consegui abrir esta ficha.");
    } finally {
      if (!slice.signal.aborted) setBusy(null);
    }
  }

  async function search(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const q = term.trim();
    if (q.length < 3) return;
    setSubmitted(q);
    setCards([]);
    setDetail(null);
    setBarcodeSearch(false);
    if (/^MLB\d{5,15}$/i.test(q)) return select(q.toUpperCase());
    const slice = resetWork("search");
    try {
      const result = await queryCatalog<{ cards: CatalogSearchCard[]; searchMode: "NAME" | "BARCODE" }>({ q }, slice.signal);
      if (!slice.signal.aborted) {
        setCards(result.cards);
        setBarcodeSearch(result.searchMode === "BARCODE");
      }
    } catch (error) {
      if (!slice.signal.aborted) setError(error instanceof Error ? error.message : "Não consegui pesquisar o catálogo.");
    } finally {
      if (!slice.signal.aborted) setBusy(null);
    }
  }

  const ficha = detail?.ficha;
  const step = reviewed ? 3 : ficha ? 2 : 1;
  return (
    <div className="catalog-review">
      <a href={returnHref} className="inline-link-button">← Voltar ao assistente de anúncios</a>
      <header className="catalog-review__intro">
        <span className="catalog-review__eyebrow">Mercado Livre · ficha oficial</span>
        <h1>Encontrar o produto no catálogo</h1>
        <p>Localize a ficha exata e compare com o seu estoque. Esta consulta não cria nem publica anúncios.</p>
        <ol aria-label="Etapas da revisão">
          {["Buscar produto", "Comparar ficha", "Concluir revisão"].map((s, i) =>
            <li key={s} aria-current={step === i + 1 ? "step" : undefined}><span>{i + 1}</span>{s}</li>)}
        </ol>
      </header>
      <form className="clean-panel catalog-review__search" onSubmit={search} aria-busy={busy === "search"}>
        <label htmlFor="catalog-review-query">Nome, código de barras ou ID da ficha</label>
        <div>
          <input id="catalog-review-query" value={term} onChange={e => setTerm(e.target.value)} minLength={3} maxLength={180}
            placeholder="Ex.: Círculo Cléa 1000 branco, ou MLB…" required autoComplete="off" />
          <button className="primary" disabled={term.trim().length < 3 || busy === "search"}>{busy === "search" ? "Buscando…" : "Buscar no catálogo"}</button>
        </div>
        <small>O código de barras ajuda na busca, mas não substitui a conferência do produto.</small>
      </form>
      {error && <p className="catalog-review__error" role="alert">{error}</p>}
      {busy === "detail" && <p role="status" className="catalog-review__note">Carregando ficha atual do Mercado Livre…</p>}
      {reviewed && ficha && <div className="catalog-review__reviewed" role="status">
        <strong>Você conferiu nesta tela a ficha {ficha.id}.</strong>
        <p>Nada foi publicado ou salvo. Ainda falta confirmar se sua conta pode criar a oferta nessa ficha.</p>
      </div>}

      {ficha ? (
        <section className="clean-panel catalog-review__detail">
          <div className="catalog-review__detail-heading">
            <CatalogPicture url={ficha.pictures[0]} className="catalog-review__hero-picture" />
            <div>
              <span className="catalog-review__eyebrow">Ficha {ficha.id}</span>
              <h2 ref={detailsHeading} tabIndex={-1}>{ficha.name}</h2>
              <p>{ficha.status === "active" ? "Ativa no catálogo" : ficha.status ? "Não ativa no catálogo" : "Status não confirmado"}
                {ficha.catalogStructure === "PARENT" ? " · Agrupa variantes" : ficha.catalogStructure === "LEAF" ? " · Ficha específica" : " · Nível da ficha não confirmado"}</p>
              {ficha.permalink && <a href={ficha.permalink} target="_blank" rel="noreferrer">Abrir ficha no Mercado Livre ↗</a>}
            </div>
          </div>
          {(ficha.observedPrice != null || ficha.strategy) && <p className="catalog-review__note">
            {ficha.observedPrice != null && <>Oferta em destaque observada: <b>{money(ficha.observedPrice)}</b>. Não é o seu preço. </>}
            {ficha.strategy === "catalog_only" ? "Estratégia informada: catálogo exclusivo." : ficha.strategy === "catalog_required"
              ? "Estratégia informada: presença no catálogo obrigatória." : null}
          </p>}
          {ficha.childIds.length > 0 && (
            <div className="catalog-review__children">
              <h3>Escolha uma variação específica</h3>
              <p>Esta ficha agrupa variantes. Abra a ficha individual e compare os atributos antes de confirmar.</p>
              {ficha.childIds.slice(0, 24).map(id => <button type="button" key={id} onClick={() => void select(id)}>{id}</button>)}
              {ficha.childIds.length > 24 && <p>Há mais variantes. Refine a busca pelo modelo, tamanho ou código de barras.</p>}
            </div>
          )}
          {ficha.attributes.length > 0 && <>
            <h3>Características da ficha oficial</h3>
            <dl className="catalog-review__attributes">
              {ficha.attributes.map((feature, i) => <div key={feature.id + i}><dt>{feature.label}</dt><dd>{feature.value}</dd></div>)}
            </dl>
          </>}
          {detail.preflight.match === "REVIEW_REQUIRED" ? (
            <fieldset className="catalog-review__confirmation">
              <legend>Conferir com seu produto</legend>
              {checklist.map((text, index) => <label key={text}>
                <input type="checkbox" checked={checks[index]} onChange={e => {
                  setReviewed(false);
                  setChecks(current => current.map((value, i) => i === index ? e.target.checked : value));
                }} />
                {text}
              </label>)}
              <button className="primary" type="button" disabled={reviewed || !checks.every(Boolean)}
                onClick={() => setReviewed(true)}>{reviewed ? "Ficha conferida" : "Confirmar correspondência"}</button>
            </fieldset>
          ) : (
            <p className="catalog-review__note">Não confirme esta ficha sem uma variante ativa e características oficiais suficientes para comparar.</p>
          )}
          <p className="catalog-review__note">Esta tela serve para buscar e conferir. A publicação no catálogo pelo Radar ainda não está disponível.</p>
          {cards.length > 0 && <button type="button" className="inline-link-button" onClick={() => { setDetail(null); setReviewed(false); }}>
            ← Voltar aos resultados
          </button>}
        </section>
      ) : submitted && !busy && !error ? (
        <section className="catalog-review__results">
          <h2 ref={resultsHeading} tabIndex={-1}>{cards.length ? cards.length + (cards.length === 1 ? " ficha encontrada" : " fichas encontradas") : "Nenhuma ficha encontrada"}</h2>
          <p>{cards.length ? (barcodeSearch ? "Busca por código de barras. Abra a ficha para conferir a apresentação exata." : "Abra uma ficha para comparar as características. A ordem dos resultados não certifica correspondência.")
            : "Tente com marca e modelo, outro nome comercial ou o código de barras. Se a ficha não for idêntica, crie um anúncio próprio."}</p>
          <div className="catalog-review__cards">
            {cards.map(card => <article key={card.id} className="clean-panel catalog-review__card">
              <CatalogPicture url={card.picture} className="catalog-review__card-picture" />
              <div>
                <small>{card.id}</small>
                <h3>{card.name}</h3>
                {card.attributes.length > 0 && <p>{card.attributes.map(a => a.value).join(" · ")}</p>}
                <button type="button" className="inline-link-button" aria-label={"Ver ficha " + card.id}
                  onClick={() => void select(card.id)}>Ver ficha →</button>
              </div>
            </article>)}
          </div>
        </section>
      ) : null}
    </div>
  );
}
