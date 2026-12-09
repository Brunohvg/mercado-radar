"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { ListingBase } from "@/lib/listing-base";
import { parseListingNumber as num } from "@/lib/listing-number";

type Own = { mlItemId: string; title: string; thumbnail: string | null; currentPrice: number | null; status: string };
type Attr = { id: string; name: string; required: boolean; values: Array<{ id: string; name: string }> };
type Choice = { type: string; label: string; default: boolean };
type Quote = {
  price: number;
  freeShipping: boolean;
  saleFee: number;
  fixedFee?: number;
  marketplaceNet?: number;
  quotedAt?: string;
  freightPolicy?: "unknown" | "mandatory" | "optional" | "not_allowed";
  commissionPercent: number;
  shippingCost: number;
  taxAmount: number;
  productCost: number;
  operatingCost: number;
  profit: number;
  marginPercent: number;
  targetMarginPercent: number;
};
type Cause = { code: string; message: string; type?: "error" | "warning"; causeId?: number };
type SavedPublication = { mlItemId: string | null; status: string; publicationResult?: Omit<Published, "mlItemId"> | null };
type SavedWizard = SavedPublication & { id: string; data: {
  name: string; categoryId: string; categoryName: string; title: string; description: string;
  imageUrls: string[]; attributes: Record<string, string>; stock: number; costPerUnit: number | null; kitQuantity: number;
  listingType: "CLASSIC" | "PREMIUM"; logisticType: string; freeShipping: boolean | null;
  weightGrams: number | null; heightCm: number | null; widthCm: number | null; lengthCm: number | null;
  packageMeasurementsConfirmed: boolean; suggestedPrice: number | null;
  barcode?: string; sku?: string; publicationChannel?: string; catalogProductId?: string; discountPercent?: number;
  operatingCost?: number; confirmedFacts?: string; missingFacts?: string[];
} };
type Published = { mlItemId: string; permalink: string | null; message: string; paused: boolean; shippingVerified?: boolean; descriptionAdded?: boolean };

function shippingCause(value: string) {
  return /shipping|logistic|package|dimension|measures|peso|embalagem|\bme[12]\b/i.test(value);
}

function causeText(cause: Cause) {
  if (/mandatory.*\bme1\b|\bme1\b.*mandatory/i.test(cause.message)) {
    return "O Mercado Livre exige um tipo de envio que não está disponível na configuração usada. Não altere as medidas reais do pacote para contornar o aviso.";
  }
  if (/\buser has not mode me1\b/i.test(cause.message)) {
    return "A pré-validação do Mercado Livre mencionou ME1, que não é o tipo de envio escolhido." + (cause.causeId ? " Código oficial: " + cause.causeId + "." : "");
  }
  return cause.message || cause.code;
}


const money = (v: number) => v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const asText = (v: number | null | undefined) => (v == null ? "" : String(v).replace(".", ","));

async function call<T>(url: string, init?: RequestInit): Promise<T> {
  const r = await fetch(url, { cache: "no-store", ...init, headers: { "content-type": "application/json", ...(init?.headers ?? {}) } });
  const body = await r.json().catch(() => null);
  if (!r.ok) {
    const err = new Error(body?.error || "Não foi possível concluir agora.") as Error & { causes?: Cause[]; needsTax?: boolean; publicationUncertain?: boolean };
    err.causes = Array.isArray(body?.causes) ? body.causes : undefined;
    err.needsTax = body?.needsTax;
    err.publicationUncertain = body?.publicationUncertain;
    throw err;
  }
  return body as T;
}

/** Confere o anúncio antes de publicar e oferece ativá-lo depois. */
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
  const [attributes, setAttributes] = useState<Record<string, string>>({});
  const [title, setTitle] = useState("");
  const [sku, setSku] = useState("");
  const [description, setDescription] = useState("");
  const [pictures, setPictures] = useState<string[]>([]);
  const [cost, setCost] = useState("");
  const [kit, setKit] = useState("1");
  const [stock, setStock] = useState("");
  const [listingType, setListingType] = useState<"CLASSIC" | "PREMIUM">("CLASSIC");
  const [choices, setChoices] = useState<Choice[]>([]);
  const [logisticType, setLogisticType] = useState("");
  const [freeShipping, setFreeShipping] = useState(false);
  const [dims, setDims] = useState({ weightGrams: "", heightCm: "", widthCm: "", lengthCm: "" });
  const [measured, setMeasured] = useState(false);
  const [price, setPrice] = useState("");
  const [priced, setPriced] = useState<{ value: Quote; inputKey: string } | null>(null);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [needsTax, setNeedsTax] = useState(false);
  const [publicationError, setPublicationError] = useState("");
  const [causes, setCauses] = useState<Cause[]>([]);
  const [aiReady, setAiReady] = useState(false);
  const [draftId, setDraftId] = useState<string | null>(null);
  const [resumeState, setResumeState] = useState<"loading" | "none" | "restored" | "error">("loading");
  const [validated, setValidated] = useState(false);
  const [published, setPublished] = useState<Published | null>(null);
  const [needsStatusCheck, setNeedsStatusCheck] = useState(false);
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

  const loadAttributes = useCallback(async (id: string) => {
    if (!id) return;
    try {
      const r = await call<{ required: Attr[]; additional: Attr[] }>(`/api/ml/category-attributes?categoryId=${id}`);
      setAttrs([...r.required, ...r.additional.filter((a) => ["BRAND", "MODEL", "COLOR", "SALE_FORMAT", "UNITS_PER_PACK"].includes(a.id))]);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Não consegui ler a ficha técnica desta categoria.");
    }
  }, []);

  useEffect(() => {
    const requested = new URLSearchParams(window.location.search).get("rascunho");
    if (!requested) { setResumeState("none"); return; }
    let current = true;
    void call<{ draft: SavedWizard }>("/api/listing-drafts?id=" + encodeURIComponent(requested)).then(async ({ draft }) => {
      if (!current) return;
      const d = draft.data;
      // A draft with fields only the advanced editor supports must not be rewritten by this wizard.
      if (!d?.categoryId || (d.publicationChannel && d.publicationChannel !== "TRADITIONAL") ||
        d.barcode || d.catalogProductId || d.discountPercent || d.operatingCost ||
        d.confirmedFacts || d.missingFacts?.length) {
        throw new Error("Este rascunho precisa ser aberto no assistente completo.");
      }
      setMode("new");
      setDraftId(draft.id);
      setName(d.name);
      setTitle(d.title);
      setSku(d.sku ?? "");
      setDescription(d.description);
      setPictures(d.imageUrls);
      setAttributes(d.attributes);
      setCategoryId(d.categoryId);
      setCategoryName(d.categoryName);
      setCost(asText(d.costPerUnit));
      setKit(asText(d.kitQuantity));
      setStock(asText(d.stock));
      setPrice(asText(d.suggestedPrice));
      setListingType(d.listingType);
      if (d.logisticType) setLogisticType(d.logisticType);
      setFreeShipping(d.freeShipping === true);
      setDims({ weightGrams: asText(d.weightGrams), heightCm: asText(d.heightCm), widthCm: asText(d.widthCm), lengthCm: asText(d.lengthCm) });
      setMeasured(d.packageMeasurementsConfirmed);
      if (draft.mlItemId) {
        setPublished({ ...draft.publicationResult, mlItemId: draft.mlItemId,
          permalink: draft.publicationResult?.permalink ?? null,
          message: draft.publicationResult?.message ?? "Anúncio criado. Confira a situação no Mercado Livre.",
          paused: draft.publicationResult?.paused === true,
        });
      } else if (draft.status === "PUBLISHING") {
        setNeedsStatusCheck(true);
      }
      await loadAttributes(d.categoryId);
      if (current) setResumeState("restored");
    }).catch(() => { if (current) setResumeState("error"); });
    return () => { current = false; };
  }, [loadAttributes]);

  async function pickBase(id: string) {
    setBusy("base");
    setError("");
    try {
      const { base: b } = await call<{ base: ListingBase }>(`/api/listing-drafts/from-item?id=${id}`);
      setBase(b);
      setMode("base");
      setTitle(b.title);
      setSku("");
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
      setPriced(null);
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
    attributes,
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
  const quoteInputKey = JSON.stringify(priceInputs());
  const currentQuoteInputKey = useRef("");
  currentQuoteInputKey.current = quoteInputKey + "|" + price;
  const quote = priced?.inputKey === quoteInputKey && priced.value.price === num(price) ? priced.value : null;
  const fingerprint = JSON.stringify([title, sku, description, categoryId, attributes, pictures, cost, kit, stock, listingType, logisticType, freeShipping, dims, measured, quote?.price]);
  // Qualquer mudança no que vai para o Mercado Livre invalida a conferência anterior.

  const lastFingerprint = useRef(fingerprint);
  useEffect(() => {
    if (lastFingerprint.current !== fingerprint) {
      lastFingerprint.current = fingerprint;
      setValidated(false);
      setCauses([]);
      setPublicationError("");
    }
  }, [fingerprint]);

  const shippingAvailable = choices.some((choice) => choice.type === logisticType);
  const canPrice = categoryId && costN > 0 && kitN >= 1 && shippingAvailable && pkgOk;

  async function checkPrice(value: number) {
    const requested = priceInputs();
    const requestKey = JSON.stringify(requested);
    setBusy("quote");
    setError("");
    setNeedsTax(false);
    try {
      const r = await call<Quote>("/api/listing-drafts/price-check", { method: "POST", body: JSON.stringify({ ...requested, price: value }) });
      if (currentQuoteInputKey.current !== requestKey + "|" + price) return;
      setPriced({ value: r, inputKey: requestKey });
      setPrice(asText(r.price));

    } catch (e) {
      setPriced(null);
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

  const emptyAttrs = attrs.filter((a) => a.required && !attributes[a.id]?.trim());
  const productChecks = [
    { label: "Categoria", id: "wiz-cat", ready: Boolean(categoryId) },
    { label: "Título", id: "wiz-title", ready: title.trim().length >= 5 },
    { label: "Pelo menos 1 foto", id: "wiz-photos", ready: pictures.length > 0 },
    {
      label: emptyAttrs.length
        ? "Ficha técnica: " + emptyAttrs.slice(0, 4).map((a) => a.name).join(", ") + (emptyAttrs.length > 4 ? "…" : "")
        : "Ficha técnica",
      id: "wiz-attrs",
      ready: Boolean(categoryId) && emptyAttrs.length === 0,
    },
    { label: "Descrição com pelo menos 60 caracteres", id: "wiz-desc", ready: description.trim().length >= 60 },
  ];
  const offerChecks = [
    { label: "Custo do produto", id: "wiz-cost", ready: costN > 0 },
    { label: "Unidades por kit e estoque em kits", id: "wiz-stock", ready: kitN >= 1 && Math.round(num(stock)) >= 1 },
    { label: "Envio da conta", id: "wiz-shipping", ready: shippingAvailable },
    { label: "Peso e tamanho do pacote conferidos", id: "wiz-package", ready: pkgOk && measured },
    { label: !quote ? "Calcular o lucro do preço" : "Preço que dê lucro", id: "wiz-price", ready: Boolean(quote && quote.profit > 0) },
  ];
  const checks = [...productChecks, ...offerChecks];
  const missing = checks.filter((item) => !item.ready);
  const readyToPublish = validated && lastFingerprint.current === fingerprint && Boolean(quote);
  const shippingIssue = shippingCause(publicationError) || causes.some((c) => shippingCause(c.code + " " + c.message));

  function draftData() {
    return {
      name: (name || title).trim().slice(0, 180),
      brand: (attributes.BRAND ?? "").slice(0, 90),
      sku: sku.trim().slice(0, 100),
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
    setPublicationError("");
    setCauses([]);
    try {
      const saved = await call<{ draft: { id: string } }>("/api/listing-drafts", { method: "POST", body: JSON.stringify({ id: draftId ?? undefined, data: draftData() }) });
      setDraftId(saved.draft.id);
      const resumeUrl = new URL(window.location.href);
      resumeUrl.searchParams.set("rascunho", saved.draft.id);
      window.history.replaceState(null, "", resumeUrl);
      await call("/api/listing-drafts/publication", { method: "POST", body: JSON.stringify({ id: saved.draft.id, action: "validate" }) });
      lastFingerprint.current = fingerprint;
      setValidated(true);
    } catch (e) {
      setPublicationError(e instanceof Error ? e.message : "Não consegui conferir o anúncio.");
      setCauses((e as { causes?: Cause[] }).causes ?? []);
    } finally {
      setBusy("");
    }
  }

  async function publish() {
    if (!draftId || !readyToPublish || needsStatusCheck) return;
    setBusy("publish");
    setError("");
    setPublicationError("");
    setCauses([]);
    try {
      const r = await call<Published>("/api/listing-drafts/publication", {
        method: "POST",
        body: JSON.stringify({ id: draftId, action: "publish", confirmed: true }),
      });
      setPublished(r);
    } catch (e) {
      setValidated(false);
      setNeedsStatusCheck((e as { publicationUncertain?: boolean }).publicationUncertain === true || e instanceof TypeError);
      setPublicationError(e instanceof Error ? e.message : "Não consegui confirmar a publicação.");
      setCauses((e as { causes?: Cause[] }).causes ?? []);
    } finally {
      setBusy("");
    }
  }

  async function checkPublicationStatus() {
    if (!draftId) return;
    setBusy("status");
    try {
      const { draft } = await call<{ draft: SavedPublication }>(
        "/api/listing-drafts?id=" + encodeURIComponent(draftId),
      );
      if (draft.mlItemId) {
        setPublished({
          mlItemId: draft.mlItemId,
          permalink: draft.publicationResult?.permalink ?? null,
          message: draft.publicationResult?.message ?? "Anúncio criado. Confira a situação no Mercado Livre.",
          paused: draft.publicationResult?.paused === true,
          shippingVerified: draft.publicationResult?.shippingVerified,
          descriptionAdded: draft.publicationResult?.descriptionAdded,
        });
        setPublicationError("");
      } else if (draft.status === "PUBLISHING") {
        setPublicationError("O envio segue sem confirmação. Confira seus anúncios no Mercado Livre antes de criar outro.");
      } else {
        setNeedsStatusCheck(false);
        setPublicationError("O Radar não registrou uma publicação para este rascunho. Confira novamente antes de enviar.");
      }
    } catch {
      setPublicationError("Não consegui consultar o rascunho agora. Não reenvie até confirmar a situação.");
    } finally {
      setBusy("");
    }
  }

  async function activate() {
    if (!published || !quote || !published.paused || published.shippingVerified === false || published.descriptionAdded === false) return;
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
    if (resumeState !== "none" || baseLoaded.current || !/^MLB\d{5,}$/i.test(initialBase)) return;
    baseLoaded.current = true;
    void pickBase(initialBase.toUpperCase());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialBase, resumeState]);

  const filtered = own.filter((p) => p.status !== "closed" && (!q.trim() || (p.title + " " + p.mlItemId).toLowerCase().includes(q.trim().toLowerCase()))).slice(0, 8);
  const started = mode === "base" ? Boolean(base) : Boolean(categoryId);

  if (resumeState === "loading") return <p role="status">Preparando o anúncio…</p>;
  if (resumeState === "error") {
    return <section className="clean-panel wiz-done">
      <h1>Não consegui abrir o rascunho</h1>
      <p>Confira se está na conta correta ou procure o rascunho no assistente completo.</p>
      <div className="wiz-actions">
        <a className="vr-btn vr-btn--ghost" href="/assistente-anuncios?modo=completo">Abrir assistente completo</a>
        <a className="vr-btn vr-btn--ghost" href="/assistente-anuncios">Começar outro anúncio</a>
      </div>
    </section>;
  }

  if (published) {
    return (
      <section className="wiz">
        <div className="clean-panel wiz-done">
          <p className="vr-eyebrow">Anúncio criado</p>
          <h1>{title}</h1>
          <p>
            Código <strong>{published.mlItemId}</strong>. {activated ? "Já está ativo e aparecendo para os compradores." : published.message}
          </p>
          <div className="wiz-actions">
            {!activated && quote && published.paused && published.shippingVerified !== false && published.descriptionAdded !== false && (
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
          <p>Confirme o produto, revise o lucro e confira tudo com o Mercado Livre antes de publicar.</p>
        </div>
      </header>

      {resumeState === "restored" && (
        <p className="wiz-ok" role="status">{needsStatusCheck
          ? "Há um envio pendente de confirmação. Consulte a situação antes de tentar publicar."
          : "Rascunho recuperado. Atualize o cálculo do lucro antes de conferir com o Mercado Livre."}</p>
      )}
      <nav className="wiz-progress" aria-label="Etapas do anúncio">
        <ol>
          <li><a href="#wiz-start">1. Início</a></li>
          <li>{started ? <a href="#wiz-product">2. Produto</a> : <span>2. Produto</span>}</li>
          <li>{started ? <a href="#wiz-offer">3. Preço e envio</a> : <span>3. Preço e envio</span>}</li>
          <li>{started ? <a href="#wiz-publish">4. Publicar</a> : <span>4. Publicar</span>}</li>
        </ol>
      </nav>

      <section className="clean-panel wiz-step" id="wiz-start">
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
        <section className="clean-panel wiz-step" id="wiz-product">
          <h2><span>2</span> O anúncio</h2>

          <div className="wiz-field">
            <label htmlFor="wiz-cat">Categoria</label>
            {suggestions.length > 1 ? (
              <select id="wiz-cat" value={categoryId} onChange={(e) => { const s = suggestions.find((x) => x.categoryId === e.target.value); setCategoryId(e.target.value); setCategoryName(s?.categoryName ?? ""); void loadAttributes(e.target.value); }}>
                {suggestions.map((s) => <option key={s.categoryId} value={s.categoryId}>{s.categoryName}</option>)}
              </select>
            ) : (
              <p id="wiz-cat" tabIndex={-1} className="wiz-static">{categoryName || categoryId}</p>
            )}
          </div>

          <div className="wiz-field">
            <label htmlFor="wiz-title">Título <small>{title.length}/60 recomendados</small></label>
            <input id="wiz-title" value={title} maxLength={120} onChange={(e) => setTitle(e.target.value)} placeholder="Produto + marca + modelo + característica principal" />
            {title.length > 60 && <small className="wiz-hint">Títulos até 60 letras aparecem inteiros na busca do Mercado Livre.</small>}
          </div>

          <div className="wiz-field">
            <label>Fotos <small>{pictures.length}/12 · a primeira é a capa</small></label>
            <div className="wiz-photos" id="wiz-photos" tabIndex={-1}>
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

          <fieldset className="wiz-attrs" id="wiz-attrs" tabIndex={-1}>
            <legend>Ficha técnica <small>o que o Mercado Livre exige nesta categoria</small></legend>
            {!attrs.length && <p className="wiz-muted">Carregando a ficha da categoria…</p>}
            <div className="wiz-grid">
              {attrs.map((a) => (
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
        <section className="clean-panel wiz-step" id="wiz-offer">
          <h2><span>3</span> Preço e lucro</h2>
          <div className="wiz-grid">
            <label><span>Custo de compra por unidade</span><input id="wiz-cost" inputMode="decimal" value={cost} onChange={(e) => { setCost(e.target.value); setPriced(null); }} placeholder="R$" /></label>
            <label><span>Unidades em cada venda</span><input inputMode="numeric" value={kit} onChange={(e) => { setKit(e.target.value); setPriced(null); }} /></label>
            <label><span>Kits disponíveis para venda</span><input id="wiz-stock" inputMode="numeric" value={stock} onChange={(e) => setStock(e.target.value)} /></label>
            <label><span>SKU (código interno opcional)</span><input id="wiz-sku" value={sku} maxLength={100} onChange={(e) => setSku(e.target.value)} /></label>
            <label>
              <span>Tipo de anúncio</span>
              <select value={listingType} onChange={(e) => { setListingType(e.target.value as "CLASSIC" | "PREMIUM"); setPriced(null); }}>
                <option value="CLASSIC">Clássico (tarifa menor)</option>
                <option value="PREMIUM">Premium (parcela sem juros)</option>
              </select>
            </label>
            <label>
              <span>Envio da sua conta</span>
              <select id="wiz-shipping" value={shippingAvailable ? logisticType : ""} onChange={(e) => { setLogisticType(e.target.value); setPriced(null); }}>
                {!shippingAvailable && <option value="">{choices.length ? "Escolha um envio disponível" : "Nenhuma opção de envio carregada"}</option>}
                {choices.map((c) => <option key={c.type} value={c.type}>{c.label}</option>)}
              </select>
            </label>
            <label>
              <span>Quem paga o frete?</span>
              <select id="wiz-free-shipping" value={freeShipping ? "seller" : "buyer"} disabled={busy !== ""} onChange={(e) => { setFreeShipping(e.target.value === "seller"); setPriced(null); }}>
                <option value="buyer">Comprador paga o frete</option>
                <option value="seller">Oferecer frete grátis (eu pago)</option>
              </select>
            </label>
          </div>

          <fieldset className="wiz-pkg" id="wiz-package" tabIndex={-1}>
            <legend>Embalagem pronta para envio</legend>
            <div className="wiz-grid wiz-grid--4">
              <label><span>Peso total (g)</span><input inputMode="decimal" value={dims.weightGrams} onChange={(e) => { setDims((d) => ({ ...d, weightGrams: e.target.value })); setPriced(null); setMeasured(false); }} /></label>
              <label><span>Altura (cm)</span><input inputMode="decimal" value={dims.heightCm} onChange={(e) => { setDims((d) => ({ ...d, heightCm: e.target.value })); setPriced(null); setMeasured(false); }} /></label>
              <label><span>Largura (cm)</span><input inputMode="decimal" value={dims.widthCm} onChange={(e) => { setDims((d) => ({ ...d, widthCm: e.target.value })); setPriced(null); setMeasured(false); }} /></label>
              <label><span>Comprimento (cm)</span><input inputMode="decimal" value={dims.lengthCm} onChange={(e) => { setDims((d) => ({ ...d, lengthCm: e.target.value })); setPriced(null); setMeasured(false); }} /></label>
            </div>
            <p className="wiz-hint">Pese o kit completo com a embalagem e meça o pacote fechado. Altura é a espessura do pacote. O Radar envia centímetros e gramas inteiros, arredondados para cima.</p>
            <label className="wiz-check">
              <input type="checkbox" checked={measured} onChange={(e) => setMeasured(e.target.checked)} />
              <span>Conferi peso e medidas na embalagem real {base ? "(vieram do anúncio base)" : ""}</span>
            </label>
          </fieldset>

          <div className="wiz-price" id="wiz-price" tabIndex={-1}>
            <label>
              <span>Preço de venda</span>
              <input inputMode="decimal" value={price} onChange={(e) => { setPrice(e.target.value); setPriced(null); }} placeholder="R$" />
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

          {quote && quote.freeShipping !== freeShipping && <p className="wiz-note wiz-freight-notice">{quote.freeShipping ? "Neste preço, o Mercado Livre indicou frete grátis para o comprador." : "O Mercado Livre não permite que você ofereça frete grátis neste cenário."} O cálculo abaixo usa a condição devolvida pela plataforma.</p>}
          {quote?.freightPolicy === "unknown" && <p className="wiz-note">Frete cotado na opção escolhida; a política deste produto ainda precisa da validação do Mercado Livre.</p>}
          {quote && (
            <div className={"wiz-quote" + (quote.profit > 0 ? (quote.marginPercent >= quote.targetMarginPercent ? " is-good" : " is-tight") : " is-bad")}>
              <div className="wiz-quote-main">
                <span>Lucro estimado por venda</span>
                <strong>{money(quote.profit)}</strong>
                <small>{quote.marginPercent.toLocaleString("pt-BR", { maximumFractionDigits: 1 })}% do preço · sua meta é {quote.targetMarginPercent}%</small>
              </div>
              <dl>
                <div><dt>Preço</dt><dd>{money(quote.price)}</dd></div>
                <div><dt>Tarifa cotada pelo Mercado Livre{quote.fixedFee ? " (inclui " + money(quote.fixedFee) + " fixa)" : ""}</dt><dd>− {money(quote.saleFee)}</dd></div>
                <div><dt>Custo de envio da sua conta (cotação do ML)</dt><dd>− {money(quote.shippingCost)}</dd></div>
                {typeof quote.marketplaceNet === "number" && <div><dt>Repasse estimado do Mercado Livre</dt><dd>{money(quote.marketplaceNet)}</dd></div>}
                <div><dt>Imposto (configuração da loja)</dt><dd>− {money(quote.taxAmount)}</dd></div>
                <div><dt>Custo do produto</dt><dd>− {money(quote.productCost)}</dd></div>
                {quote.operatingCost > 0 && <div><dt>Outros custos informados</dt><dd>− {money(quote.operatingCost)}</dd></div>}
              </dl>
              <p className="wiz-note">Tarifa e envio consultados na conta conectada{quote.quotedAt ? " às " + new Date(quote.quotedAt).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit", timeZone: "America/Sao_Paulo" }) + " (Brasília)" : ""}. O valor final pode mudar conforme o envio da venda.</p>
            </div>
          )}
          {needsTax && <p className="wiz-hint"><a href="/configuracoes">Abrir Configurações para informar o imposto</a></p>}
        </section>
      )}

      {started && (
        <section className="clean-panel wiz-step wiz-publish" id="wiz-publish">
          <h2><span>4</span> Revisar e publicar</h2>
          {missing.length > 0 ? (
            <div className="wiz-missing">
              <p>{checks.length - missing.length} de {checks.length} itens prontos</p>
              <progress value={checks.length - missing.length} max={checks.length} aria-label="Itens prontos para revisão" />
              <ul>{missing.map((item) => <li key={item.id}><a href={"#" + item.id}>{item.label}</a></li>)}</ul>
            </div>
          ) : !readyToPublish ? (
            <p>Seu anúncio está preenchido. A conferência do Mercado Livre não coloca nada no ar.</p>
          ) : (
            <p className="wiz-ok">Conferência aprovada. {publishingEnabled ? "O anúncio será criado pausado. Você pode ativá-lo em seguida." : ""}</p>
          )}
          {(publicationError || causes.length > 0) && (
            <div className="wiz-publication-error" role="alert">
              <p><strong>{shippingIssue ? "Confira o envio antes de tentar de novo" : "Não consegui concluir esta etapa"}</strong></p>
              {publicationError && <p>{publicationError}</p>}
              {shippingIssue && <p><a href="#wiz-shipping">Revisar envio</a> · <a href="#wiz-package">Revisar peso e medidas</a></p>}
              {causes.length > 0 && (
                <details open>
                  <summary>Detalhes da rejeição</summary>
                  <ul className="wiz-causes">{causes.map((c, i) => <li key={i}>{causeText(c)}</li>)}</ul>
                </details>
              )}
              {draftId && <p>O rascunho está salvo. Você pode recarregar a página ou guardar o endereço para retomá-lo nesta conta.</p>}
            </div>
          )}
          <div className="wiz-actions">
            {needsStatusCheck && (
              <button type="button" className="vr-btn" disabled={busy !== ""} onClick={() => void checkPublicationStatus()}>
                {busy === "status" ? "Consultando…" : "Consultar situação do envio"}
              </button>
            )}
            {!readyToPublish && !needsStatusCheck && (
              <button type="button" className="vr-btn" disabled={missing.length > 0 || busy !== ""} onClick={() => void verify()}>
                {busy === "validate" ? "Conferindo no Mercado Livre…" : "Conferir com o Mercado Livre"}
              </button>
            )}
            {readyToPublish && quote && publishingEnabled && (
              <button type="button" className="vr-btn" disabled={busy !== ""} onClick={() => void publish()}>
                {busy === "publish" ? "Publicando…" : "Criar pausado por " + money(quote.price)}
              </button>
            )}
          </div>
          {readyToPublish && !publishingEnabled && (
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
