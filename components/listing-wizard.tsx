"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ListingBase } from "@/lib/listing-base";
import type { IdentifierRequirement } from "@/lib/listing-identifier";
import { canOfferListingActivation } from "@/lib/listing-activation";
import { parseListingNumber as num } from "@/lib/listing-number";

type Own = { mlItemId: string; title: string; thumbnail: string | null; currentPrice: number | null; status: string };
type Attr = { id: string; name: string; required: boolean; values: Array<{ id: string; name: string }> };
type Choice = { type: string; label: string; default: boolean };
type Quote = {
  price: number;
  freeShipping: boolean;
  saleFee: number;
  commissionPercent: number;
  shippingCost: number;
  taxAmount: number;
  productCost: number;
  operatingCost: number;
  profit: number;
  marginPercent: number;
  targetMarginPercent: number;
};
type Cause = { code: string; message: string };
type PublicationResult = { mlItemId: string; permalink: string | null; message: string; paused: boolean; descriptionAdded: boolean };

const money = (v: number) => v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const asText = (v: number | null | undefined) => (v == null ? "" : String(v).replace(".", ","));

async function call<T>(url: string, init?: RequestInit): Promise<T> {
  const r = await fetch(url, { cache: "no-store", ...init, headers: { "content-type": "application/json", ...(init?.headers ?? {}) } });
  const body = await r.json().catch(() => null);
  if (!r.ok) {
    const err = new Error(body?.error || "Não foi possível concluir agora.") as Error & { causes?: Cause[]; needsTax?: boolean; status?: number; publicationUncertain?: boolean };
    err.causes = body?.causes;
    err.needsTax = body?.needsTax;
    err.status = r.status;
    err.publicationUncertain = body?.publicationUncertain;
    throw err;
  }
  return body as T;
}

/** Criar anúncio em 3 passos: de onde partir, o anúncio, preço e lucro. Publica pausado e oferece ativar. */
export function ListingWizard({ publishingEnabled, initialName = "", initialBase = "" }: { publishingEnabled: boolean; initialName?: string; initialBase?: string }) {
  const [mode, setMode] = useState<"base" | "new" | null>(initialName ? "new" : null);
  const [own, setOwn] = useState<Own[]>([]);
  const [q, setQ] = useState("");
  const [base, setBase] = useState<ListingBase | null>(null);
  const [name, setName] = useState(initialName);
  const [suggestions, setSuggestions] = useState<Array<{ categoryId: string; categoryName: string }>>([]);
  const [categoryId, setCategoryId] = useState("");
  const [categoryName, setCategoryName] = useState("");
  const [attrs, setAttrs] = useState<Attr[]>([]);
  const [identifier, setIdentifier] = useState<{ categoryId: string; requirement?: IdentifierRequirement; failed?: boolean } | null>(null);
  const attributeRequest = useRef(0);
  const [attributes, setAttributes] = useState<Record<string, string>>({});
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [pictures, setPictures] = useState<string[]>([]);
  const [cost, setCost] = useState("");
  const [kit, setKit] = useState("1");
  const [stock, setStock] = useState("");
  const [listingType, setListingType] = useState<"CLASSIC" | "PREMIUM">("CLASSIC");
  const [choices, setChoices] = useState<Choice[]>([]);
  const [logisticType, setLogisticType] = useState("");
  const [freeShipping, setFreeShipping] = useState(true);
  const [dims, setDims] = useState({ weightGrams: "", heightCm: "", widthCm: "", lengthCm: "" });
  const [measured, setMeasured] = useState(false);
  const [price, setPrice] = useState("");
  const [quote, setQuote] = useState<Quote | null>(null);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [needsTax, setNeedsTax] = useState(false);
  const [causes, setCauses] = useState<Cause[]>([]);
  const [aiReady, setAiReady] = useState(false);
  const [draftId, setDraftId] = useState<string | null>(null);
  const [validated, setValidated] = useState(false);
  const [published, setPublished] = useState<PublicationResult | null>(null);
  const [publicationUncertain, setPublicationUncertain] = useState(false);
  const [activated, setActivated] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const baseLoaded = useRef(false);

  useEffect(() => {
    void call<{ products: Own[] }>("/api/ml/products").then((b) => setOwn(b.products ?? [])).catch(() => setOwn([]));
    void call<{ choices: Choice[]; defaultType: string | null }>("/api/ml/seller-shipping")
      .then((b) => {
        setChoices(b.choices ?? []);
        setLogisticType((cur) => cur || b.defaultType || b.choices?.[0]?.type || "");
      })
      .catch(() => setChoices([]));
    void call<{ configured: boolean }>("/api/ai/status").then((b) => setAiReady(Boolean(b.configured))).catch(() => setAiReady(false));
  }, []);

  // Qualquer mudança no que vai para o Mercado Livre invalida a conferência anterior.
  const fingerprint = JSON.stringify([title, description, categoryId, attributes, pictures, cost, kit, stock, listingType, logisticType, freeShipping, dims, measured, quote?.price]);
  const lastFingerprint = useRef(fingerprint);
  useEffect(() => {
    if (lastFingerprint.current !== fingerprint) {
      lastFingerprint.current = fingerprint;
      setValidated(false);
      setCauses([]);
    }
  }, [fingerprint]);

  const loadAttributes = useCallback(async (id: string) => {
    if (!id) return;
    const request = ++attributeRequest.current;
    setIdentifier(null);
    setAttrs([]);
    try {
      const r = await call<{ required: Attr[]; additional: Attr[]; identifierRequirement: IdentifierRequirement }>(`/api/ml/category-attributes?categoryId=${id}`);
      if (request !== attributeRequest.current) return;
      setIdentifier({ categoryId: id, requirement: r.identifierRequirement });
      setAttrs([...r.required, ...r.additional.filter((a) => ["BRAND", "MODEL", "COLOR", "GTIN"].includes(a.id))]);
    } catch (e) {
      if (request !== attributeRequest.current) return;
      setIdentifier({ categoryId: id, failed: true });
      setError(e instanceof Error ? e.message : "Não consegui ler a ficha técnica desta categoria.");
    }
  }, []);

  async function pickBase(id: string) {
    setBusy("base");
    setError("");
    try {
      const { base: b } = await call<{ base: ListingBase }>(`/api/listing-drafts/from-item?id=${id}`);
      setBase(b);
      setMode("base");
      setTitle(b.title);
      setName(b.title);
      setDescription(b.description);
      setPictures(b.pictures);
      setAttributes(b.attributes);
      setCategoryId(b.categoryId ?? "");
      setCategoryName(b.categoryName ?? "");
      setListingType(b.listingType);
      if (b.logisticType && choices.some((c) => c.type === b.logisticType)) setLogisticType(b.logisticType);
      setFreeShipping(b.freeShipping);
      if (b.package) setDims({ weightGrams: String(b.package.weightGrams), heightCm: String(b.package.heightCm), widthCm: String(b.package.widthCm), lengthCm: String(b.package.lengthCm) });
      setCost(asText(b.cost));
      setPrice(asText(b.price));
      setQuote(null);
      if (b.categoryId) await loadAttributes(b.categoryId);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Não consegui abrir esse anúncio.");
    } finally {
      setBusy("");
    }
  }

  async function findCategory() {
    if (name.trim().length < 3) return setError("Escreva o nome do produto com pelo menos 3 letras.");
    setBusy("category");
    setError("");
    try {
      const r = await call<{ suggestions: Array<{ categoryId: string; categoryName: string }> }>("/api/ml/category-predict", { method: "POST", body: JSON.stringify({ title: name.trim() }) });
      setSuggestions(r.suggestions ?? []);
      const first = r.suggestions?.[0];
      if (!first) return setError("O Mercado Livre não sugeriu categoria para esse nome. Tente descrever o produto com outras palavras.");
      setCategoryId(first.categoryId);
      setCategoryName(first.categoryName);
      if (!title) setTitle(name.trim().slice(0, 120));
      await loadAttributes(first.categoryId);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Não consegui achar a categoria.");
    } finally {
      setBusy("");
    }
  }

  async function writeWithAi() {
    setBusy("ai");
    setError("");
    try {
      const facts = attrs.filter((a) => attributes[a.id]).map((a) => `${a.name}: ${attributes[a.id]}`).join("\n");
      const r = await call<{ title: string; description: string }>("/api/ai/listing-draft", {
        method: "POST",
        body: JSON.stringify({ name: (title || name).trim(), brand: attributes.BRAND ?? "", category: categoryName, confirmedFacts: facts.slice(0, 1500) }),
      });
      setTitle(r.title.slice(0, 120));
      setDescription(r.description);
    } catch (e) {
      setError(e instanceof Error ? e.message : "A IA não respondeu agora. Escreva à mão.");
    } finally {
      setBusy("");
    }
  }

  async function upload(files: FileList | null) {
    if (!files?.length) return;
    setBusy("photo");
    setError("");
    try {
      for (const file of [...files].slice(0, 12 - pictures.length)) {
        const form = new FormData();
        form.append("file", file);
        const r = await fetch("/api/listing-drafts/photos", { method: "POST", body: form });
        const b = await r.json().catch(() => null);
        if (!r.ok || !b?.url) throw new Error(b?.error || "Não consegui enviar a foto.");
        setPictures((p) => [...p, b.url]);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Não consegui enviar a foto.");
    } finally {
      setBusy("");
      if (fileInput.current) fileInput.current.value = "";
    }
  }

  const pkg = { weightGrams: Math.ceil(num(dims.weightGrams)), heightCm: Math.ceil(num(dims.heightCm)), widthCm: Math.ceil(num(dims.widthCm)), lengthCm: Math.ceil(num(dims.lengthCm)) };
  const pkgOk = Object.values(pkg).every((v) => Number.isFinite(v) && v > 0);
  const costN = num(cost);
  const kitN = Math.round(num(kit));
  const priceInputs = () => ({
    title: (title || name).trim(),
    cost: costN,
    kitQuantity: kitN,
    discountPercent: 0,
    operatingCost: 0,
    categoryId,
    listingType,
    logisticType,
    freeShipping,
    ...pkg,
  });
  const canPrice = categoryId && costN > 0 && kitN >= 1 && logisticType && pkgOk;

  async function checkPrice(value: number) {
    setBusy("quote");
    setError("");
    setNeedsTax(false);
    try {
      const r = await call<Quote>("/api/listing-drafts/price-check", { method: "POST", body: JSON.stringify({ ...priceInputs(), price: value }) });
      setQuote(r);
      setPrice(asText(r.price));
      if (r.freeShipping) setFreeShipping(true);
    } catch (e) {
      setQuote(null);
      setNeedsTax(Boolean((e as { needsTax?: boolean }).needsTax));
      setError(e instanceof Error ? e.message : "Não consegui calcular o lucro.");
    } finally {
      setBusy("");
    }
  }

  async function suggestPrice() {
    setBusy("suggest");
    setError("");
    try {
      const p = priceInputs();
      const r = await call<{ suggestedPrice: number }>("/api/ml/suggest-price", {
        method: "POST",
        body: JSON.stringify({ productName: p.title, supplierPrice: p.cost, kitQuantity: p.kitQuantity, discountPercent: 0, operatingCost: 0, categoryId, listingType, logisticType, freeShipping, ...pkg }),
      });
      await checkPrice(r.suggestedPrice);
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Não consegui sugerir um preço.";
      setNeedsTax(/imposto/i.test(msg));
      setError(msg);
      setBusy("");
    }
  }

  const categoryIdentifier = identifier?.categoryId === categoryId ? identifier : null;
  const required = attrs.filter((a) => a.required);
  const missing = useMemo(() => {
    const m: string[] = [];
    if (!categoryId) m.push("Categoria");
    if (categoryIdentifier?.requirement === "required" && !attributes.GTIN?.trim()) m.push("Código universal (EAN/GTIN)");
    if (title.trim().length < 5) m.push("Título");
    if (!pictures.length) m.push("Pelo menos 1 foto");
    const emptyAttrs = required.filter((a) => a.id !== "GTIN" && !attributes[a.id]?.trim());
    if (emptyAttrs.length) m.push("Ficha técnica: " + emptyAttrs.slice(0, 4).map((a) => a.name).join(", ") + (emptyAttrs.length > 4 ? "…" : ""));
    if (description.trim().length < 60) m.push("Descrição com pelo menos 60 letras");
    if (!(costN > 0)) m.push("Custo do produto");
    if (!(Math.round(num(stock)) >= 1)) m.push("Estoque");
    if (!pkgOk || !measured) m.push("Medidas da embalagem conferidas");
    if (!quote) m.push("Calcular o lucro do preço");
    else if (quote.profit <= 0) m.push("Preço que dê lucro");
    return m;
  }, [categoryId, categoryIdentifier, title, pictures, required, attributes, description, costN, stock, pkgOk, measured, quote]);

  function draftData() {
    return {
      name: (name || title).trim().slice(0, 180),
      brand: (attributes.BRAND ?? "").slice(0, 90),
      sku: "",
      categoryId,
      categoryName,
      title: title.trim().slice(0, 120),
      description: description.trim(),
      factsReviewed: true,
      packageMeasurementsConfirmed: measured,
      imageUrls: pictures,
      attributes: Object.fromEntries(Object.entries(attributes).filter(([, v]) => v.trim())),
      stock: Math.round(num(stock)),
      costPerUnit: costN,
      kitQuantity: kitN,
      discountPercent: 0,
      operatingCost: 0,
      listingType,
      logisticType,
      freeShipping: quote?.freeShipping ?? freeShipping,
      ...pkg,
      suggestedPrice: quote?.price ?? null,
      profit: quote?.profit ?? null,
      marginPercent: quote?.marginPercent ?? null,
    };
  }

  async function verify() {
    setBusy("validate");
    setError("");
    setCauses([]);
    try {
      const saved = await call<{ draft: { id: string } }>("/api/listing-drafts", { method: "POST", body: JSON.stringify({ id: draftId ?? undefined, data: draftData() }) });
      setDraftId(saved.draft.id);
      await call("/api/listing-drafts/publication", { method: "POST", body: JSON.stringify({ id: saved.draft.id, action: "validate" }) });
      lastFingerprint.current = fingerprint;
      setValidated(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : "O Mercado Livre não aceitou.");
      setCauses((e as { causes?: Cause[] }).causes ?? []);
    } finally {
      setBusy("");
    }
  }

  async function publish() {
    if (!draftId || publicationUncertain) return;
    setBusy("publish");
    setError("");
    try {
      const r = await call<PublicationResult>("/api/listing-drafts/publication", {
        method: "POST",
        body: JSON.stringify({ id: draftId, action: "publish", confirmed: true }),
      });
      setPublished(r);
    } catch (e) {
      const failure = e as { status?: number; publicationUncertain?: boolean; causes?: Cause[] } | null;
      if (failure?.publicationUncertain || !failure?.status || failure.status >= 500 || failure.status === 409) setPublicationUncertain(true);
      else setValidated(false);
      setError(e instanceof Error ? e.message : "Não consegui publicar.");
      setCauses(failure?.causes ?? []);
    } finally {
      setBusy("");
    }
  }

  async function checkPublication() {
    if (!draftId) return;
    setBusy("check");
    setError("");
    try {
      const { draft } = await call<{ draft: { status: string; mlItemId: string | null; publicationResult: Partial<PublicationResult> | null } }>(`/api/listing-drafts?id=${encodeURIComponent(draftId)}`);
      if (draft.mlItemId) {
        const result = draft.publicationResult;
        setPublished({ mlItemId: draft.mlItemId, permalink: result?.permalink ?? null,
          paused: result?.paused === true, descriptionAdded: result?.descriptionAdded === true,
          message: result?.message || "Envio registrado. Confira o status e a descrição no Mercado Livre." });
        setPublicationUncertain(false);
      } else if (["DRAFT", "REVIEW", "VALIDATED"].includes(draft.status)) {
        setValidated(false);
        setPublicationUncertain(false);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Não foi possível consultar o envio.");
    } finally {
      setBusy("");
    }
  }

  async function activate() {
    if (!published || !quote || !canOfferListingActivation(published)) return;
    setBusy("activate");
    setError("");
    try {
      await call("/api/ml/products/edit", {
        method: "POST",
        body: JSON.stringify({ mlItemId: published.mlItemId, status: "active", expected: { price: quote.price, availableQuantity: Math.round(num(stock)), status: "paused" }, confirm: true }),
      });
      setActivated(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Não consegui ativar. Ative pelo Mercado Livre.");
    } finally {
      setBusy("");
    }
  }

  // Atalho "Criar parecido" vindo da lista de anúncios.
  useEffect(() => {
    if (baseLoaded.current || !/^MLB\d{5,}$/i.test(initialBase)) return;
    baseLoaded.current = true;
    void pickBase(initialBase.toUpperCase());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialBase]);

  const filtered = own.filter((p) => p.status !== "closed" && (!q.trim() || (p.title + " " + p.mlItemId).toLowerCase().includes(q.trim().toLowerCase()))).slice(0, 8);
  const started = mode === "base" ? Boolean(base) : Boolean(categoryId);

  if (published) {
    return (
      <section className="wiz">
        <div className="clean-panel wiz-done">
          <p className="vr-eyebrow">Anúncio criado</p>
          <h1>{title}</h1>
          <p>
            Código <strong>{published.mlItemId}</strong>. {activated ? "Já está ativo e aparecendo para os compradores." : published.message}
          </p>
          {!activated && !canOfferListingActivation(published) && <p className="wiz-note">Antes de ativar, confira se o anúncio está pausado e tem descrição no Mercado Livre.</p>}
          <div className="wiz-actions">
            {!activated && canOfferListingActivation(published) && (
              <button type="button" className="vr-btn" disabled={busy !== ""} onClick={() => void activate()}>
                {busy === "activate" ? "Ativando…" : "Ativar agora"}
              </button>
            )}
            {published.permalink && (
              <a className="vr-btn vr-btn--ghost" href={published.permalink} target="_blank" rel="noreferrer">
                Ver no Mercado Livre ↗
              </a>
            )}
            <a className="vr-btn vr-btn--ghost" href="/assistente-anuncios">Criar outro</a>
          </div>
          {error && <p className="wiz-error" role="alert">{error}</p>}
        </div>
      </section>
    );
  }

  return (
    <section className="wiz">
      <header className="page-header wiz-hero">
        <div>
          <p className="vr-eyebrow">Criar anúncio</p>
          <h1>Do produto ao anúncio no ar</h1>
          <p>O Radar escolhe a categoria, puxa a ficha técnica que o Mercado Livre exige e calcula o preço com tarifa, frete e imposto antes de publicar.</p>
        </div>
      </header>

      <section className="clean-panel wiz-step">
        <h2><span>1</span> De onde partir?</h2>
        <div className="wiz-start">
          <button type="button" className={"wiz-tile" + (mode === "base" ? " is-on" : "")} onClick={() => setMode("base")}>
            <strong>Parecido com um anúncio meu</strong>
            <small>Outra cor, outro tamanho de kit ou um produto da mesma linha. Copia categoria, ficha, fotos e medidas.</small>
          </button>
          <button type="button" className={"wiz-tile" + (mode === "new" ? " is-on" : "")} onClick={() => { setMode("new"); setBase(null); }}>
            <strong>Produto novo</strong>
            <small>Escreva o nome e o Radar acha a categoria e a ficha técnica.</small>
          </button>
        </div>

        {mode === "base" && (
          <div className="wiz-pick">
            <input type="search" placeholder="Buscar seu anúncio pelo nome ou código" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Buscar anúncio base" />
            <ul>
              {filtered.map((p) => (
                <li key={p.mlItemId}>
                  <button type="button" className={base?.sourceId === p.mlItemId ? "is-on" : ""} disabled={busy === "base"} onClick={() => void pickBase(p.mlItemId)}>
                    {p.thumbnail ? <img src={p.thumbnail.replace(/^http:\/\//i, "https://")} alt="" /> : <span className="wiz-thumb">ML</span>}
                    <span>
                      <strong>{p.title}</strong>
                      <small>{p.mlItemId}{p.currentPrice ? " · " + money(p.currentPrice) : ""}</small>
                    </span>
                  </button>
                </li>
              ))}
              {!filtered.length && <li className="wiz-muted">Nenhum anúncio encontrado.</li>}
            </ul>
            {base && <p className="wiz-note">Partindo de “{base.sourceTitle}”. Troque abaixo o que muda (cor, quantidade, fotos). Código de barras e SKU não são copiados.</p>}
          </div>
        )}

        {mode === "new" && (
          <form className="wiz-new" onSubmit={(e) => { e.preventDefault(); void findCategory(); }}>
            <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Ex.: Ilhós nº 54 alumínio dourado 1000 peças" aria-label="Nome do produto" />
            <button type="submit" className="vr-btn" disabled={busy !== ""}>{busy === "category" ? "Procurando…" : "Achar categoria"}</button>
          </form>
        )}
      </section>

      {started && (
        <section className="clean-panel wiz-step">
          <h2><span>2</span> O anúncio</h2>

          <div className="wiz-field">
            <label htmlFor="wiz-cat">Categoria</label>
            {suggestions.length > 1 ? (
              <select id="wiz-cat" value={categoryId} onChange={(e) => { const s = suggestions.find((x) => x.categoryId === e.target.value); setCategoryId(e.target.value); setCategoryName(s?.categoryName ?? ""); void loadAttributes(e.target.value); }}>
                {suggestions.map((s) => <option key={s.categoryId} value={s.categoryId}>{s.categoryName}</option>)}
              </select>
            ) : (
              <p id="wiz-cat" className="wiz-static">{categoryName || categoryId}</p>
            )}
          </div>

          {categoryIdentifier?.failed ? (
            <p className="wiz-hint">Não conseguimos conferir a regra de código universal desta categoria.</p>
          ) : categoryIdentifier?.requirement === "required" || categoryIdentifier?.requirement === "conditional" ? (
            <div className="wiz-field" aria-live="polite">
              <label htmlFor="wiz-gtin">Código universal (EAN/GTIN){categoryIdentifier.requirement === "required" ? " *" : ""}</label>
              <input id="wiz-gtin" aria-required={categoryIdentifier.requirement === "required"} inputMode="numeric" value={attributes.GTIN ?? ""} onChange={(e) => setAttributes((cur) => ({ ...cur, GTIN: e.target.value }))} />
              <small className="wiz-hint">{categoryIdentifier.requirement === "required"
                ? "Esta categoria exige o código do produto vendido. Para kits, não use o código de um rolo avulso."
                : "O Mercado Livre pode exigir esse código. Se o kit não tem código próprio, não use o do rolo: a possibilidade de informar um motivo depende da categoria e da marca."}</small>
            </div>
          ) : null}

          <div className="wiz-field">
            <label htmlFor="wiz-title">Título <small>{title.length}/60 recomendados</small></label>
            <input id="wiz-title" value={title} maxLength={120} onChange={(e) => setTitle(e.target.value)} placeholder="Produto + marca + modelo + característica principal" />
            {title.length > 60 && <small className="wiz-hint">Títulos até 60 letras aparecem inteiros na busca do Mercado Livre.</small>}
          </div>

          <div className="wiz-field">
            <label>Fotos <small>{pictures.length}/12 · a primeira é a capa</small></label>
            <div className="wiz-photos">
              {pictures.map((p, i) => (
                <figure key={p}>
                  <img src={p} alt={"Foto " + (i + 1)} />
                  <button type="button" aria-label={"Remover foto " + (i + 1)} onClick={() => setPictures((list) => list.filter((x) => x !== p))}>×</button>
                  {i > 0 && <button type="button" className="wiz-cover" onClick={() => setPictures((list) => [p, ...list.filter((x) => x !== p)])}>Capa</button>}
                </figure>
              ))}
              {pictures.length < 12 && (
                <button type="button" className="wiz-add-photo" disabled={busy === "photo"} onClick={() => fileInput.current?.click()}>
                  {busy === "photo" ? "Enviando…" : "+ Foto"}
                </button>
              )}
              <input ref={fileInput} type="file" accept="image/jpeg,image/png,image/webp" multiple hidden onChange={(e) => void upload(e.target.files)} />
            </div>
          </div>

          <fieldset className="wiz-attrs">
            <legend>Ficha técnica <small>o que o Mercado Livre exige nesta categoria</small></legend>
            {!attrs.length && <p className="wiz-muted">Carregando a ficha da categoria…</p>}
            <div className="wiz-grid">
              {attrs.filter((a) => a.id !== "GTIN" || (categoryIdentifier?.requirement !== "required" && categoryIdentifier?.requirement !== "conditional")).map((a) => (
                <label key={a.id} className={a.required && !attributes[a.id]?.trim() ? "is-missing" : ""}>
                  <span>{a.name}{a.required ? " *" : ""}</span>
                  <input
                    list={a.values.length ? "wiz-v-" + a.id : undefined}
                    value={attributes[a.id] ?? ""}
                    onChange={(e) => setAttributes((cur) => ({ ...cur, [a.id]: e.target.value }))}
                  />
                  {a.values.length > 0 && <datalist id={"wiz-v-" + a.id}>{a.values.map((v) => <option key={v.id || v.name} value={v.name} />)}</datalist>}
                </label>
              ))}
            </div>
          </fieldset>

          <div className="wiz-field">
            <label htmlFor="wiz-desc">Descrição <small>{description.trim().length} letras</small></label>
            <textarea id="wiz-desc" rows={6} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="O que vem na embalagem, medidas, material, para que serve." />
            {aiReady && (
              <button type="button" className="vr-btn vr-btn--ghost wiz-ai" disabled={busy !== ""} onClick={() => void writeWithAi()}>
                {busy === "ai" ? "Escrevendo…" : "Escrever título e descrição com IA"}
              </button>
            )}
          </div>
        </section>
      )}

      {started && (
        <section className="clean-panel wiz-step">
          <h2><span>3</span> Preço e lucro</h2>
          <div className="wiz-grid">
            <label><span>Quanto você paga (por unidade)</span><input inputMode="decimal" value={cost} onChange={(e) => { setCost(e.target.value); setQuote(null); }} placeholder="R$" /></label>
            <label><span>Unidades em cada venda</span><input inputMode="numeric" value={kit} onChange={(e) => { setKit(e.target.value); setQuote(null); }} /></label>
            <label><span>Estoque para vender</span><input inputMode="numeric" value={stock} onChange={(e) => setStock(e.target.value)} /></label>
            <label>
              <span>Tipo de anúncio</span>
              <select value={listingType} onChange={(e) => { setListingType(e.target.value as "CLASSIC" | "PREMIUM"); setQuote(null); }}>
                <option value="CLASSIC">Clássico (tarifa menor)</option>
                <option value="PREMIUM">Premium (parcela sem juros)</option>
              </select>
            </label>
            <label>
              <span>Envio</span>
              <select value={logisticType} onChange={(e) => { setLogisticType(e.target.value); setQuote(null); }}>
                {!choices.length && <option value="">Conferindo sua conta…</option>}
                {choices.map((c) => <option key={c.type} value={c.type}>{c.label}</option>)}
              </select>
            </label>
          </div>

          <fieldset className="wiz-pkg">
            <legend>Embalagem pronta para envio</legend>
            <div className="wiz-grid wiz-grid--4">
              <label><span>Peso (g)</span><input inputMode="numeric" value={dims.weightGrams} onChange={(e) => { setDims((d) => ({ ...d, weightGrams: e.target.value })); setQuote(null); setMeasured(false); }} /></label>
              <label><span>Altura (cm)</span><input inputMode="decimal" value={dims.heightCm} onChange={(e) => { setDims((d) => ({ ...d, heightCm: e.target.value })); setQuote(null); setMeasured(false); }} /></label>
              <label><span>Largura (cm)</span><input inputMode="decimal" value={dims.widthCm} onChange={(e) => { setDims((d) => ({ ...d, widthCm: e.target.value })); setQuote(null); setMeasured(false); }} /></label>
              <label><span>Comprimento (cm)</span><input inputMode="decimal" value={dims.lengthCm} onChange={(e) => { setDims((d) => ({ ...d, lengthCm: e.target.value })); setQuote(null); setMeasured(false); }} /></label>
            </div>
            <p className="wiz-hint">Use as medidas do pacote fechado. O Mercado Livre recebe centímetros e gramas inteiros; o Radar arredonda para cima.</p>
            <label className="wiz-check">
              <input type="checkbox" checked={measured} onChange={(e) => setMeasured(e.target.checked)} />
              <span>Conferi peso e medidas na embalagem real {base ? "(vieram do anúncio base)" : ""}</span>
            </label>
          </fieldset>

          <div className="wiz-price">
            <label>
              <span>Preço de venda</span>
              <input inputMode="decimal" value={price} onChange={(e) => { setPrice(e.target.value); setQuote(null); }} placeholder="R$" />
            </label>
            <button type="button" className="vr-btn vr-btn--ghost" disabled={!canPrice || !(num(price) > 0) || busy !== ""} onClick={() => void checkPrice(num(price))}>
              {busy === "quote" ? "Calculando…" : "Ver lucro deste preço"}
            </button>
            <button type="button" className="vr-btn" disabled={!canPrice || busy !== ""} onClick={() => void suggestPrice()}>
              {busy === "suggest" ? "Procurando o preço…" : "Sugerir preço com lucro"}
            </button>
          </div>
          {!canPrice && <p className="wiz-hint">Para calcular, preencha custo, unidades, envio e as 4 medidas.</p>}
          {base?.price != null && <p className="wiz-hint">O anúncio base vende a {money(base.price)}.</p>}

          {quote && (
            <div className={"wiz-quote" + (quote.profit > 0 ? (quote.marginPercent >= quote.targetMarginPercent ? " is-good" : " is-tight") : " is-bad")}>
              <div className="wiz-quote-main">
                <span>Lucro por venda</span>
                <strong>{money(quote.profit)}</strong>
                <small>{quote.marginPercent.toLocaleString("pt-BR", { maximumFractionDigits: 1 })}% do preço · sua meta é {quote.targetMarginPercent}%</small>
              </div>
              <dl>
                <div><dt>Preço</dt><dd>{money(quote.price)}</dd></div>
                <div><dt>Tarifa do ML ({quote.commissionPercent}%)</dt><dd>− {money(quote.saleFee)}</dd></div>
                <div><dt>Frete {quote.freeShipping ? "grátis (você paga)" : "pago pelo comprador"}</dt><dd>− {money(quote.shippingCost)}</dd></div>
                <div><dt>Imposto</dt><dd>− {money(quote.taxAmount)}</dd></div>
                <div><dt>Produto</dt><dd>− {money(quote.productCost)}</dd></div>
              </dl>
            </div>
          )}
          {needsTax && <p className="wiz-hint"><a href="/configuracoes">Abrir Configurações para informar o imposto</a></p>}
        </section>
      )}

      {started && (
        <section className="clean-panel wiz-step wiz-publish">
          <h2><span>4</span> Publicar</h2>
          {publicationUncertain ? (
            <p role="status">Envio aguardando confirmação. Consulte o rascunho ou seus anúncios no Mercado Livre antes de tentar publicar de novo.</p>
          ) : missing.length > 0 ? (
            <div className="wiz-missing">
              <p>Falta pouco:</p>
              <ul>{missing.map((m) => <li key={m}>{m}</li>)}</ul>
            </div>
          ) : !validated ? (
            <p>Tudo preenchido. O Radar confere com o Mercado Livre antes de publicar; nada vai ao ar nesta etapa.</p>
          ) : (
            <p className="wiz-ok">O Mercado Livre aceitou o anúncio. {publishingEnabled ? "Ao publicar, o Radar pede a pausa e só oferece ativação depois de confirmar a pausa e a descrição." : ""}</p>
          )}
          {causes.length > 0 && (
            <ul className="wiz-causes">{causes.map((c, i) => <li key={i}>{c.message || c.code}</li>)}</ul>
          )}
          <div className="wiz-actions">
            {publicationUncertain && <button type="button" className="vr-btn" disabled={busy !== ""} onClick={() => void checkPublication()}>Consultar resultado</button>}
            {!publicationUncertain && !validated && (
              <button type="button" className="vr-btn" disabled={missing.length > 0 || busy !== ""} onClick={() => void verify()}>
                {busy === "validate" ? "Conferindo no Mercado Livre…" : "Conferir com o Mercado Livre"}
              </button>
            )}
            {!publicationUncertain && validated && publishingEnabled && (
              <button type="button" className="vr-btn" disabled={busy !== ""} onClick={() => void publish()}>
                {busy === "publish" ? "Publicando…" : "Publicar anúncio a " + money(quote!.price)}
              </button>
            )}
          </div>
          {validated && !publishingEnabled && (
            <p className="wiz-note">
              A publicação está desligada neste servidor. No Coolify, em Environment Variables do Radar, coloque <code>RADAR_ENABLE_PUBLISHING=true</code> e faça o deploy de novo. O rascunho fica salvo.
            </p>
          )}
        </section>
      )}

      {error && <p className="wiz-error" role="alert">{error}</p>}
      <p className="wiz-foot">
        Precisa de catálogo, EAN ou referência de concorrente? <a href="/assistente-anuncios?modo=completo">Abrir o assistente completo</a>.
      </p>
    </section>
  );
}
