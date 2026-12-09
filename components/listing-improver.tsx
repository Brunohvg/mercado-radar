"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { BuyerVoice } from "@/components/buyer-voice";
import { ListingInsightPanel, type EditableListing, type InsightData } from "@/components/listing-insight-panel";
import type { MissingAttribute, OfficialQuality, PriceSuggestion, QualityCheck } from "@/lib/listing-quality";

type Pick = { mlItemId: string; title: string; thumbnail: string | null; currentPrice: number | null; status: string };
type Quality = {
  item: {
    mlItemId: string;
    title: string;
    price: number;
    availableQuantity: number;
    status: string;
    permalink: string | null;
    thumbnail: string | null;
    pictures: number;
    description: string | null;
    descriptionReadable: boolean;
    categoryName: string | null;
    attributes?: Array<{ id: string; name: string; value: string | null }>;
    soldQuantity?: number;
    titleEditable?: boolean;
  };
  diagnosis: { score: number; checks: QualityCheck[]; missingAttributes: MissingAttribute[]; titleMax: number; competitorTerms: string[] };
  comparison: { date: string; source: string | null; items: Array<{ id: string; title: string; permalink: string | null; observedAt: string }> };
  performance: { days: number; unitsSold: number | null; visits: number | null; conversionPercent: number | null };
  official: OfficialQuality | null;
  priceSuggestion: PriceSuggestion | null;
  ai: { configured: boolean; message: string };
  error?: string;
};
type Suggestion = { title: string | null; description: string; notes: string[];
  evidence?: { source: "MERCADO_LIVRE"; checkedAt: string; confirmedAttributeCount: number; descriptionStatus: "READ" | "EMPTY" | "UNAVAILABLE"; keptCurrentDescription: boolean };
};

const money = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
const ICON = { ok: "✓", warn: "!", bad: "✕" } as const;

export function ListingImprover() {
  const [products, setProducts] = useState<Pick[] | null>(null);
  const [selected, setSelected] = useState("");
  const [data, setData] = useState<Quality | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const [listError, setListError] = useState("");
  const [listAttempt, setListAttempt] = useState(0);
  const [selectionNote, setSelectionNote] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    const initial = (new URLSearchParams(window.location.search).get("item") ?? "").trim().toUpperCase();
    setListError("");
    fetch("/api/ml/listing-quality", { cache: "no-store", signal: controller.signal })
      .then(async (r) => {
        const body = await r.json().catch(() => ({}));
        if (!r.ok || !Array.isArray(body.products)) throw new Error(body.error ?? "Não foi possível listar seus anúncios.");
        if (controller.signal.aborted) return;
        setProducts(body.products);
        if (initial && !body.products.some((p: Pick) => p.mlItemId === initial)) {
          setSelectionNote("O anúncio do link não está na lista sincronizada. Escolha outro anúncio, ou tente abrir o link mesmo assim.");
          if (/^MLB\d{5,}$/.test(initial)) { setSelected(initial); return; }
          setSelectionNote("O código no link não é válido. Escolha um anúncio para continuar.");
          return;
        }
        setSelected(initial || body.products[0]?.mlItemId || "");
      })
      .catch((e) => { if (!controller.signal.aborted) setListError(e instanceof Error ? e.message : "Falha ao carregar."); });
    return () => controller.abort();
  }, [listAttempt]);

  const request = useRef<AbortController | null>(null);
  const load = useCallback(async (id: string, refresh = false) => {
    request.current?.abort();
    if (!id) return;
    const controller = new AbortController();
    request.current = controller;
    setLoading(true);
    setError("");
    if (!refresh) setData(null);
    try {
      const r = await fetch("/api/ml/listing-quality?id=" + encodeURIComponent(id), { cache: "no-store", signal: controller.signal });
      const body = (await r.json().catch(() => ({}))) as Quality;
      if (!r.ok || body.item?.mlItemId !== id) throw new Error(body.error ?? "Não foi possível ler o anúncio.");
      if (controller.signal.aborted) return;
      setData(body);
      const url = new URL(window.location.href);
      url.searchParams.set("item", id);
      window.history.replaceState(null, "", url);
      setSelectionNote("");
    } catch (e) {
      if (!controller.signal.aborted) setError(e instanceof Error ? e.message : "Falha ao ler o anúncio.");
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  }, []);

  useEffect(() => { void load(selected); return () => request.current?.abort(); }, [selected, load]);

  const activeData = data?.item.mlItemId === selected ? data : null;
  function updateItem(patch: Partial<Quality["item"]>) {
    setData((current) => current && current.item.mlItemId === selected ? { ...current, item: { ...current.item, ...patch } } : current);
    if (patch.title) setProducts((current) => current?.map((p) => p.mlItemId === selected ? { ...p, title: patch.title! } : p) ?? current);
  }

  return (
    <section className="improve-page">
      <header className="page-header clean-page-header">
        <div>

          <h1>Melhorar anúncio</h1>
          <p>Confira o que já está no Mercado Livre, compare as sugestões e envie apenas as mudanças que você aprovar.</p>

        </div>
      </header>

      {!products && !listError && <div className="clean-loading" role="status">Carregando seus anúncios…</div>}
      {listError && <div className="clean-panel improve-state" role="alert">
        <strong>Não foi possível carregar a lista</strong><p>{listError}</p>
        <button type="button" className="vr-btn vr-btn--ghost" onClick={() => setListAttempt((n) => n + 1)}>Tentar carregar anúncios</button>
      </div>}
      {products && (products.length > 0 || selected) && (
        <label className="improve-picker">
          <span>Anúncio da sua conta</span>
          <select className="clean-select" value={selected} onChange={(e) => { setSelectionNote(""); setError(""); setSelected(e.target.value); }}>
            {!selected && <option value="">Escolha um anúncio</option>}
            {selected && !products.some((p) => p.mlItemId === selected) && <option value={selected}>Anúncio do link · {selected}</option>}
            {products.map((p) => (
              <option key={p.mlItemId} value={p.mlItemId}>
                {p.title}{p.status === "paused" ? " (pausado)" : ""} · {p.mlItemId}
              </option>
            ))}
          </select>
        </label>
      )}
      {selectionNote && <p className="improve-muted" role="status">{selectionNote}</p>}
      {products && !products.length && !selected && (
        <div className="clean-panel improve-state"><strong>Nenhum anúncio ativo ou pausado encontrado</strong><p>Sincronize seus anúncios para editar um produto da conta conectada.</p><a href="/anuncios">Ir para Anúncios</a></div>
      )}
      {error && <div className="clean-panel improve-state" role="alert">
        <strong>Não foi possível ler os dados do anúncio</strong><p>{error}</p>
        <button type="button" className="vr-btn vr-btn--ghost" onClick={() => void load(selected, Boolean(activeData))}>Tentar ler novamente</button>
      </div>}
      {loading && <div className="clean-loading" role="status">Lendo dados do anúncio no Mercado Livre…</div>}
      {activeData && <Improver key={activeData.item.mlItemId} data={activeData} onItemChanged={updateItem} onRefresh={() => void load(activeData.item.mlItemId, true)} />}
      {activeData && <BuyerVoice mlItemId={activeData.item.mlItemId} />}
    </section>
  );
}

function Improver({ data, onRefresh, onItemChanged }: { data: Quality; onRefresh: () => void; onItemChanged: (patch: Partial<Quality["item"]>) => void }) {
  const { item, diagnosis, performance } = data;
  const [suggestion, setSuggestion] = useState<Suggestion | null>(null);
  const [aiBusy, setAiBusy] = useState(false);
  const [aiError, setAiError] = useState("");
  const liveFacts = (item.attributes ?? []).filter((field) => field.value);
  const shown = data.official?.score ?? diagnosis.score;
  const tone = shown >= 80 ? "good" : shown >= 50 ? "warn" : "risk";

  async function suggest() {
    setAiBusy(true);
    setAiError("");
    try {
      const r = await fetch("/api/ml/listing-quality/suggest", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ mlItemId: item.mlItemId }) });
      const body = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(body.error ?? "Não foi possível gerar sugestões.");
      if (typeof body.description !== "string" || !Array.isArray(body.notes)) throw new Error("A sugestão veio incompleta. Seu texto continua no editor.");
      setSuggestion({ title: typeof body.title === "string" && body.title.trim() !== item.title.trim() ? body.title : null,
        description: body.description.trim() === (item.description ?? "").trim() ? "" : body.description,
        notes: body.notes.filter((note: unknown): note is string => typeof note === "string"),
        evidence: body.evidence?.source === "MERCADO_LIVRE" ? body.evidence : undefined });
    } catch (e) {
      setAiError(e instanceof Error ? e.message : "Falha na IA.");
    } finally {
      setAiBusy(false);
    }
  }

  return (
    <div className="improve-grid">
      <section className="clean-panel improve-summary">
        {item.thumbnail ? <img src={item.thumbnail} alt="" /> : <span className="clean-product-thumb">ML</span>}
        <div className="improve-summary-main">
          <strong>{item.title}</strong>
          <small>
            {item.mlItemId} · {item.status === "active" ? "Ativo" : item.status === "paused" ? "Pausado" : item.status} · {money.format(item.price)} · {item.availableQuantity} em estoque{item.categoryName ? ` · ${item.categoryName}` : ""}
            {item.permalink && <> · <a href={item.permalink} target="_blank" rel="noreferrer">ver no ML</a></>}
          </small>
          <small>Dados obtidos do Mercado Livre · {item.pictures} {item.pictures === 1 ? "foto" : "fotos"}</small>
          <dl className="improve-perf">
            <div><dt>Vendas em {performance.days} dias</dt><dd>{performance.unitsSold ?? "—"}</dd></div>
            <div><dt>Visitas</dt><dd>{performance.visits?.toLocaleString("pt-BR") ?? "—"}</dd></div>
            <div><dt>Conversão</dt><dd>{performance.conversionPercent == null ? "—" : `${performance.conversionPercent.toLocaleString("pt-BR")}%`}</dd></div>
          </dl>
          {performance.unitsSold === 0 && <p>{performance.visits == null
            ? "Visitas indisponíveis para diagnosticar a exposição."
            : performance.visits === 0 ? "Nenhuma visita no período. Confira o status do anúncio, o título e os filtros da categoria."
            : "Houve visitas sem venda. Compare preço total e prazo para o mesmo CEP em anúncios da mesma variante e quantidade."}</p>}
        </div>
        <div className="improve-score-wrap">
          <div className={`improve-score tone-${tone}`}>
            <strong>{shown}</strong>
            <span>de 100</span>
          </div>
          <small>{data.official ? `Nota do Mercado Livre${data.official.level ? ` · ${data.official.level}` : ""}` : "Nota do Radar"}</small>
        </div>
      </section>

      <section className="clean-panel improve-ai">
        <header>
          <div>
            <h2>Revisar título e descrição</h2>
            <small>A IA usa dados do anúncio para sugerir texto. Gerar ou usar uma sugestão no editor não altera o Mercado Livre.</small>
          </div>
          {data.ai.configured && (
            <button type="button" className="vr-btn vr-btn--small" disabled={aiBusy} onClick={() => void suggest()}>
              {aiBusy ? "Gerando…" : suggestion ? "Gerar novas sugestões" : "Sugerir melhorias com IA"}
            </button>
          )}
        </header>
        {!data.ai.configured && <p className="improve-muted">IA indisponível: {data.ai.message} Você pode editar manualmente.</p>}
        {aiBusy && <p role="status" className="improve-muted">Preparando sugestões. Seu texto continua no editor.</p>}
        {aiError && <p className="pilot-exec-error" role="alert">{aiError} Você pode continuar editando à mão.</p>}
        <details className="improve-facts">
          <summary>Ficha técnica lida do Mercado Livre ({liveFacts.length})</summary>
          {liveFacts.length ? <dl>{liveFacts.map((fact) => <div key={fact.id}><dt>{fact.name}</dt><dd>{fact.value}</dd></div>)}</dl>
            : <p className="improve-muted">Nenhum valor da ficha técnica foi retornado nesta leitura.</p>}
        </details>
        {suggestion?.evidence && <p className="improve-muted">A IA recebeu {suggestion.evidence.confirmedAttributeCount} {suggestion.evidence.confirmedAttributeCount === 1 ? "campo confirmado" : "campos confirmados"} do Mercado Livre. {suggestion.evidence.descriptionStatus === "UNAVAILABLE" ? "A descrição não estava disponível nessa consulta." : suggestion.evidence.keptCurrentDescription ? "A sugestão reaproveita o conteúdo da descrição atual." : ""}</p>}
        {!!suggestion?.notes.length && <ul className="improve-notes">{suggestion.notes.map((note, index) => <li key={index}>{note}</li>)}</ul>}
        <TextEditor item={item} field="title" suggested={suggestion?.title ?? null} generated={Boolean(suggestion)} max={Math.min(60, diagnosis.titleMax || 60)} terms={diagnosis.competitorTerms} onDone={onItemChanged} onRefresh={onRefresh} />
        <TextEditor item={item} field="description" suggested={suggestion?.description ?? null} generated={Boolean(suggestion)} max={50_000} onDone={onItemChanged} onRefresh={onRefresh} />
      </section>

      {data.official && data.official.pending.length > 0 && (
        <section className="clean-panel improve-checks">
          <header>
            <div>
              <strong>O que o Mercado Livre pede</strong>
              <small>Itens pendentes na nota oficial de qualidade do anúncio.</small>
            </div>
          </header>
          <ul>
            {data.official.pending.map((p) => (
              <li key={p.title + (p.detail ?? "")} className={`improve-check is-${p.warning ? "bad" : "warn"}`}>
                <span className="improve-check-icon" aria-hidden="true">{p.warning ? ICON.bad : ICON.warn}</span>
                <div>
                  <strong>{p.title}</strong>
                  {p.detail && <p>{p.detail}</p>}
                  {p.link && /^https:\/\/[\w.-]*mercadoli(?:vre|bre)\.com/.test(p.link) && <a href={p.link} target="_blank" rel="noreferrer">Resolver no Mercado Livre</a>}
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="clean-panel improve-checks">
        <header><strong>{data.official ? "O que mais o Radar viu" : "O que melhorar"}</strong></header>
        <details><summary>Referências da comparação ({data.comparison.items.length})</summary>
          <p>Mercado Livre · {data.comparison.source === "RADAR" ? "leituras salvas no Radar" : data.comparison.source === "CATALOGO" ? "catálogo" : "busca de anúncios"} · {new Date(data.comparison.date).toLocaleDateString("pt-BR")}</p>
          {data.comparison.items.length ? <ul>{data.comparison.items.map(c => <li key={c.id}>
            {c.permalink?.startsWith("https://") ? <a href={c.permalink} target="_blank" rel="noreferrer">{c.title}</a> : c.title} · {new Date(c.observedAt).toLocaleDateString("pt-BR")}
          </li>)}</ul> : <p>{!data.comparison.source || data.comparison.source === "BLOQUEADA" ? "Consulta de concorrentes indisponível." : "Nenhum título suficientemente similar na amostra."}</p>}
        </details>
        <ul>
          {[...diagnosis.checks].sort((a, b) => "bwo".indexOf(a.status[0]) - "bwo".indexOf(b.status[0])).map((c) => (
            <li key={c.id} className={`improve-check is-${c.status}`}>
              <span className="improve-check-icon" aria-hidden="true">{ICON[c.status]}</span>
              <div><strong>{c.label}</strong><p>{c.detail}</p></div>
            </li>
          ))}
        </ul>
      </section>

      {!!diagnosis.missingAttributes.length && (
        <AttributesEditor item={item} missing={diagnosis.missingAttributes} onDone={onRefresh} />
      )}

      <PriceSection item={item} suggestion={data.priceSuggestion} />
    </div>
  );
}

function useApply() {
  const [state, setState] = useState<{ confirming: boolean; busy: boolean; error: string; done: string }>({ confirming: false, busy: false, error: "", done: "" });
  async function send(payload: Record<string, unknown>, doneMsg: string) {
    setState((s) => ({ ...s, busy: true, error: "" }));
    try {
      const r = await fetch("/api/ml/listing-quality/apply", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...payload, confirm: true }) });
      const body = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(body.error ?? "O Mercado Livre recusou a alteração.");
      setState({ confirming: false, busy: false, error: "", done: doneMsg });
      return true;
    } catch (e) {
      setState({ confirming: false, busy: false, error: e instanceof Error ? e.message : "Falha ao aplicar.", done: "" });
      return false;
    }
  }
  return { state, setState, send };
}

function ApplyButtons({ label, disabled, apply, onConfirm }: { label: string; disabled: boolean; apply: ReturnType<typeof useApply>; onConfirm: () => void }) {
  const { state, setState } = apply;
  if (state.done) return <p className="pilot-done" role="status">{state.done}</p>;
  return (
    <div className="improve-apply">
      {!state.confirming ? (
        <button type="button" className="vr-btn vr-btn--small" disabled={disabled} onClick={() => setState((s) => ({ ...s, confirming: true }))}>{label}</button>
      ) : (
        <>
          <span>Confirma o envio desta mudança ao Mercado Livre?</span>
          <button type="button" className="vr-btn vr-btn--small" disabled={disabled || state.busy} onClick={onConfirm}>{state.busy ? "Enviando…" : "Confirmar envio"}</button>
          <button type="button" className="vr-btn vr-btn--ghost vr-btn--small" disabled={state.busy} onClick={() => setState((s) => ({ ...s, confirming: false }))}>Continuar editando</button>
        </>
      )}
      {state.error && <p className="pilot-exec-error" role="alert">{state.error}</p>}
    </div>
  );
}

function TextEditor({ item, field, suggested, generated, max, terms = [], onDone, onRefresh }: {
  item: Quality["item"]; field: "title" | "description"; suggested: string | null; generated: boolean;
  max: number; terms?: string[]; onDone: (patch: Partial<Quality["item"]>) => void; onRefresh: () => void;
}) {
  const title = field === "title";
  const label = title ? "Título" : "Descrição";
  const current = title ? item.title : item.description ?? "";
  const [draft, setDraft] = useState<string | null>(null);
  const [before, setBefore] = useState<string | null>(null);
  const value = draft ?? current;
  const freshSuggestion = suggested?.trim() && suggested.trim() !== current.trim() ? suggested : null;
  const comparisonChanged = before != null && before !== current;
  const apply = useApply();
  const { state } = apply;
  const editable = title ? item.titleEditable !== false : item.descriptionReadable;
  const proposedText = title ? value.trim() : value.replace(/<[^>]+>/g, "").trim();
  const len = proposedText.length;
  const dirty = proposedText !== current.trim();
  const canSend = editable && !comparisonChanged && len >= (title ? 10 : 20) && len <= max && dirty;
  function useText(text: string) {
    setBefore((original) => original ?? current);
    setDraft(text);
    apply.setState({ confirming: false, busy: false, error: "", done: "" });
  }
  async function submit() {
    if (!canSend || !state.confirming || state.busy) return;
    const proposed = proposedText;
    const ok = await apply.send(title
      ? { field, mlItemId: item.mlItemId, title: proposed, expectedTitle: current }
      : { field, mlItemId: item.mlItemId, description: proposed, expectedDescription: current },
    title ? "Título enviado ao Mercado Livre." : "Descrição enviada ao Mercado Livre.");
    if (ok) {
      setDraft(null);
      setBefore(null);
      onDone(title ? { title: proposed } : { description: proposed, descriptionReadable: true });
    }
  }
  return (
    <section className="improve-field" aria-labelledby={`improve-${field}-heading`}>
      <div className="improve-field-head">
        <h3 id={`improve-${field}-heading`}>{label}</h3>
        <small className={len > max ? "danger-value" : ""}>{len.toLocaleString("pt-BR")}/{max.toLocaleString("pt-BR")} caracteres</small>
      </div>
      <div className="improve-compare">
        <div className="improve-read">
          <strong>{label} atual no Mercado Livre</strong>
          {title ? <p>{current}</p> : item.descriptionReadable ? (
            <details><summary>Ver descrição atual</summary><p>{current || "Este anúncio não tem descrição."}</p></details>
          ) : <p>Descrição atual indisponível. Para evitar sobrescrever um texto que não conseguimos ler, atualize os dados antes de editar.</p>}
        </div>
        <div className="improve-read improve-proposal">
          <strong>Sugestão da IA</strong>
          {freshSuggestion ? <><p>{freshSuggestion}</p><button type="button" className="vr-btn vr-btn--ghost vr-btn--small" disabled={state.busy || state.confirming || !editable}
            onClick={() => useText(freshSuggestion)}>{dirty ? `Substituir ${label.toLowerCase()} do editor` : title ? "Usar título sugerido" : "Usar descrição sugerida"}</button></>
            : <p>{generated ? "Não há uma alternativa para este campo. Se precisar, edite à mão." : "Nenhuma sugestão gerada. Você pode editar à mão."}</p>}
        </div>
      </div>
      {!editable && title && <p className="improve-muted">Este título não pode ser alterado pelo Radar. Priorize a descrição e a ficha técnica.</p>}
      {!editable && !title && <button type="button" className="vr-btn vr-btn--ghost vr-btn--small improve-refresh" onClick={onRefresh}>Reler descrição no Mercado Livre</button>}
      {editable && <>
        <label className="improve-editor">
          <span>{state.confirming ? `${label} que será ${title ? "enviado" : "enviada"}` : `${label} para editar`}</span>
          {title ? <input className="improve-input" value={state.confirming ? proposedText : value} maxLength={max + 20} readOnly={state.confirming} onChange={(e) => useText(e.target.value)} />
            : <textarea className="improve-input" rows={7} value={state.confirming ? proposedText : value} maxLength={max} readOnly={state.confirming} onChange={(e) => useText(e.target.value)} />}
        </label>
        {comparisonChanged && <div className="improve-state" role="alert"><p>O conteúdo atual mudou desde que você começou. Seu texto foi preservado; compare as versões antes de enviar.</p>
          <button type="button" className="vr-btn vr-btn--ghost vr-btn--small" onClick={() => { useText(value); setBefore(current); }}>Já comparei com o conteúdo atual</button></div>}
        {state.error && <button type="button" className="vr-btn vr-btn--ghost vr-btn--small improve-refresh" onClick={onRefresh}>Reler dados sem apagar minha edição</button>}
        {terms.length > 0 && <small className="improve-muted">Palavras nas referências: {terms.join(", ")}. Use só o que vale para seu produto.</small>}
        <ApplyButtons label={`Revisar mudança de ${label.toLowerCase()}`} apply={apply} disabled={!canSend} onConfirm={() => void submit()} />
      </>}
    </section>
  );
}

function AttributesEditor({ item, missing, onDone }: { item: Quality["item"]; missing: MissingAttribute[]; onDone: () => void }) {
  const [values, setValues] = useState<Record<string, { valueId?: string; valueName: string }>>({});
  const apply = useApply();
  const filled = Object.entries(values).filter(([, v]) => v.valueName.trim());
  return (
    <section className="clean-panel improve-attrs">
      <header>
        <strong>Ficha técnica que falta</strong>
        <small>Cada campo preenchido vira filtro de busca no Mercado Livre. Preencha só o que você tem certeza.</small>
      </header>
      <div className="improve-attr-grid">
        {missing.map((a) => (
          <label key={a.id} className="improve-attr">
            <span>{a.name}{a.required && <b> obrigatório</b>}</span>
            {a.values.length ? (
              <select
                className="clean-select"
                disabled={apply.state.confirming}
                value={values[a.id]?.valueId ?? ""}
                onChange={(e) => {
                  const v = a.values.find((x) => x.id === e.target.value);
                  setValues((s) => ({ ...s, [a.id]: v ? { valueId: v.id, valueName: v.name } : { valueName: "" } }));
                }}
              >
                <option value="">—</option>
                {a.values.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
              </select>
            ) : (
              <input
                className="improve-input"
                readOnly={apply.state.confirming}
                placeholder={a.hint ?? ""}
                value={values[a.id]?.valueName ?? ""}
                onChange={(e) => setValues((s) => ({ ...s, [a.id]: { valueName: e.target.value } }))}
              />
            )}
          </label>
        ))}
      </div>
      <ApplyButtons
        label={filled.length ? `Revisar ${filled.length} ${filled.length === 1 ? "campo" : "campos"}` : "Revisar ficha técnica"}
        apply={apply}
        disabled={!filled.length}
        onConfirm={() =>
          void apply
            .send({ field: "attributes", mlItemId: item.mlItemId, attributes: filled.map(([id, v]) => ({ id, ...v, valueName: v.valueName.trim() })) }, "Ficha técnica atualizada no Mercado Livre.")
            .then((ok) => { if (ok) { setValues({}); onDone(); } })
        }
      />
    </section>
  );
}

function PriceSection({ item, suggestion }: { item: Quality["item"]; suggestion: PriceSuggestion | null }) {
  const [insight, setInsight] = useState<InsightData | null>(null);
  const [error, setError] = useState("");
  const [listing, setListing] = useState<EditableListing>({ mlItemId: item.mlItemId, currentPrice: item.price, availableQuantity: item.availableQuantity, status: item.status, permalink: item.permalink });
  useEffect(() => {
    fetch("/api/ml/listing-insights?id=" + encodeURIComponent(item.mlItemId), { cache: "no-store" })
      .then(async (r) => {
        const body = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(body.error ?? "Não foi possível comparar o preço.");
        setInsight(body);
      })
      .catch((e) => setError(e instanceof Error ? e.message : "Falha ao comparar preço."));
  }, [item.mlItemId]);
  return (
    <section className="clean-panel improve-price">
      <header>
        <strong>Preço pelos concorrentes</strong>
        <small>Mediana e faixa das ofertas, seu piso de margem e, no catálogo, o preço que ganha a vitrine.</small>
      </header>
      {suggestion && (
        <p className="improve-ml-price">
          Sugestão de preço do Mercado Livre: <b>{money.format(suggestion.suggested)}</b>
          {suggestion.lowest != null && <> · menor preço entre os concorrentes {money.format(suggestion.lowest)}</>}
          . Confira se ele cabe no seu piso de margem abaixo antes de usar.
        </p>
      )}
      {error && <p className="improve-muted">{error}</p>}
      {!insight && !error && <p className="improve-muted">Comparando com os concorrentes...</p>}
      {insight && <ListingInsightPanel item={listing} insight={insight} onEdited={(patch) => setListing((l) => ({ ...l, ...patch }))} />}
    </section>
  );
}
