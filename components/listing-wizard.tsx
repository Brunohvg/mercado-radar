"use client";

import { useCallback, useEffect, useRef, useState, type MouseEvent } from "react";
import { ListingSavedDrafts } from "@/components/listing-saved-drafts";
import { needsAdvancedListingEditor } from "@/lib/listing-draft-editor";
import { catalogReviewHref } from "@/lib/catalog-navigation";
import type { ListingBase } from "@/lib/listing-base";
import { parseListingNumber as num } from "@/lib/listing-number";

const PHONE_WIZARD = "(max-width: 640px)";
const WIZARD_STEPS = ["wiz-start", "wiz-product", "wiz-offer", "wiz-publish"] as const;
type WizardStep = (typeof WIZARD_STEPS)[number];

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
type Cause = { code: string; message: string; type?: "error" | "warning"; causeId?: number; field?: string };
type AiCopy = { title: string; description: string; missingFacts?: string[] };
type Preflight = { valid: true; preflight?: "VALIDATED" } | { valid: false; preflight: "ME2_WARNING_ONLY" };
type SavedPublication = { mlItemId: string | null; status: string; publicationResult?: Omit<Published, "mlItemId"> | null };
type SavedWizard = SavedPublication & { id: string; data: {
  name: string; categoryId: string; categoryName: string; title: string; description: string;
  imageUrls: string[]; attributes: Record<string, string>; stock: number; costPerUnit: number | null; kitQuantity: number;
  listingType: "CLASSIC" | "PREMIUM"; logisticType: string; freeShipping: boolean | null;
  weightGrams: number | null; heightCm: number | null; widthCm: number | null; lengthCm: number | null;
  packageMeasurementsConfirmed: boolean; suggestedPrice: number | null;
  barcode?: string; sku?: string; publicationChannel?: string; catalogProductId?: string; discountPercent?: number;
  operatingCost?: number; confirmedFacts?: string; missingFacts?: string[]; factsReviewed?: boolean;
} };
type Published = { mlItemId: string; permalink: string | null; message: string; paused: boolean; active?: boolean; status?: "active" | "paused" | "other" | "unknown"; shippingVerified?: boolean; descriptionAdded?: boolean; detailsVerified?: boolean; warningFallback?: boolean };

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


function nativePackFormat(attrs: Attr[], units: number) {
  const allowedCounts = attrs.find((attr) => attr.id === "UNITS_PER_PACK")?.values;
  if (!allowedCounts || (units > 1 && allowedCounts.length && !allowedCounts.some((value) => value.name.trim() === String(units)))) {
    return undefined;
  }
  return attrs.find((attr) => attr.id === "SALE_FORMAT")
    ?.values.find((value) => value.name.trim().toLowerCase() === "pack")?.name;
}

const stockCount = (value: string, maximum?: number) => {
  const quantity = num(value);
  return Number.isSafeInteger(quantity) && quantity >= 1 && (!maximum || quantity <= maximum) ? quantity : 0;
};

function aiReviewItems(items?: string[]) {
  const valid = (items ?? []).filter((item) => typeof item === "string").map((item) => item.trim().slice(0, 180)).filter(Boolean).slice(0, 12);
  return valid.length ? valid : ["Título e descrição sugeridos pela IA"];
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
export function ListingWizard({ publishingEnabled, initialName = "", initialBase = "", initialExtensionReference = "", fromExtension = false }: {
  publishingEnabled: boolean; initialName?: string; initialBase?: string; initialExtensionReference?: string; fromExtension?: boolean;
}) {
  const [isPhone, setIsPhone] = useState(false);
  const [phoneLocation, setPhoneLocation] = useState<{ step: WizardStep; focus?: string }>({ step: "wiz-start" });
  const [mode, setMode] = useState<"base" | "new">(initialBase ? "base" : "new");
  const [own, setOwn] = useState<Own[]>([]);
  const [q, setQ] = useState("");
  const [base, setBase] = useState<ListingBase | null>(null);
  const [name, setName] = useState(initialName);
  const [suggestions, setSuggestions] = useState<Array<{ categoryId: string; categoryName: string }>>([]);
  const [categoryId, setCategoryId] = useState("");
  const [categoryName, setCategoryName] = useState("");
  const [attrState, setAttrState] = useState<"loading" | "ready" | "error">("loading");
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
  const [shippingState, setShippingState] = useState<"loading" | "ready" | "error">("loading");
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
  const [aiNote, setAiNote] = useState("");
  const [aiFacts, setAiFacts] = useState<string[] | null>(null);
  const [aiReviewed, setAiReviewed] = useState(false);
  const [requestedDraftId, setRequestedDraftId] = useState("");
  const [draftId, setDraftId] = useState<string | null>(null);
  const [draftNotice, setDraftNotice] = useState("");
  const [resumeState, setResumeState] = useState<"loading" | "none" | "restored" | "error">("loading");
  const [reviewed, setReviewed] = useState<{ fingerprint: string; kind: "validated" | "warning" } | null>(null);
  const [acceptMe2Warning, setAcceptMe2Warning] = useState(false);
  const [published, setPublished] = useState<Published | null>(null);
  const [needsStatusCheck, setNeedsStatusCheck] = useState(false);
  const [activated, setActivated] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const baseLoaded = useRef(false);

  useEffect(() => {
    const media = window.matchMedia(PHONE_WIZARD);
    const sync = () => setIsPhone(media.matches);
    sync();
    media.addEventListener("change", sync);
    return () => media.removeEventListener("change", sync);
  }, []);

  const showPhoneStep = useCallback((step: WizardStep, focus = step as string) => {
    if (window.matchMedia(PHONE_WIZARD).matches) setPhoneLocation({ step, focus });
  }, []);

  useEffect(() => {
    if (!isPhone || !phoneLocation.focus) return;
    const frame = window.requestAnimationFrame(() => {
      const target = document.getElementById(phoneLocation.focus!);
      if (!target) return;
      target.scrollIntoView({ block: "start" });
      if (target instanceof HTMLElement) target.focus({ preventScroll: true });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [isPhone, phoneLocation]);

  function navigatePhone(event: MouseEvent<HTMLElement>) {
    if (!isPhone || event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const link = event.target instanceof Element ? event.target.closest('a[href^="#wiz-"]') : null;
    const id = link?.getAttribute("href")?.slice(1);
    const step = id && document.getElementById(id)?.closest<HTMLElement>("[data-wiz-step]")?.id;
    if (!step || !WIZARD_STEPS.includes(step as WizardStep)) return;
    event.preventDefault();
    showPhoneStep(step as WizardStep, id);
  }

  const loadShipping = useCallback(async () => {
    setShippingState("loading");
    try {
      const response = await call<{ choices: Choice[]; defaultType: string | null }>("/api/ml/seller-shipping");
      const available = response.choices ?? [];
      setChoices(available);
      setLogisticType((current) => current || (response.defaultType && available.some((c) => c.type === response.defaultType) ? response.defaultType : available[0]?.type) || "");
      setShippingState("ready");
    } catch {
      setChoices([]);
      setShippingState("error");
    }
  }, []);

  useEffect(() => {
    void call<{ products: Own[] }>("/api/ml/products").then((b) => setOwn(b.products ?? [])).catch(() => setOwn([]));
    void loadShipping();
    void call<{ configured: boolean }>("/api/ai/status").then((b) => setAiReady(Boolean(b.configured))).catch(() => setAiReady(false));
  }, [loadShipping]);

  const attrRequest = useRef(0);
  const loadAttributes = useCallback(async (id: string) => {
    if (!id) return;
    const request = ++attrRequest.current;
    setAttrs([]);
    setAttrState("loading");
    try {
      const r = await call<{ required: Attr[]; additional: Attr[] }>(`/api/ml/category-attributes?categoryId=${id}`);
      if (request !== attrRequest.current) return;
      setAttrs([...r.required, ...r.additional.filter((a) => ["BRAND", "MODEL", "COLOR", "SALE_FORMAT", "UNITS_PER_PACK"].includes(a.id))]);
      setAttrState("ready");
    } catch {
      if (request === attrRequest.current) setAttrState("error");
    }
  }, []);

  useEffect(() => {
    const requested = new URLSearchParams(window.location.search).get("rascunho");
    if (!requested) { setResumeState("none"); return; }
    setRequestedDraftId(requested);
    let current = true;
    void call<{ draft: SavedWizard }>("/api/listing-drafts?id=" + encodeURIComponent(requested)).then(async ({ draft }) => {
      if (!current) return;
      const d = draft.data;
      // A draft with fields only the advanced editor supports must not be rewritten by this wizard.
      if (!d || needsAdvancedListingEditor(d)) {
        throw new Error("Este rascunho precisa ser aberto no assistente avançado.");
      }
      setMode("new");
      setDraftId(draft.id);
      setName(d.name);
      setTitle(d.title);
      setSku(d.sku ?? "");
      setDescription(d.description);
      if (d.missingFacts?.length || (d.factsReviewed === false && d.description.trim())) {
        setAiFacts(aiReviewItems(d.missingFacts));
        setAiReviewed(d.factsReviewed === true);
      }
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
      if (current) {
        setResumeState("restored");
        showPhoneStep(draft.status === "PUBLISHING" ? "wiz-publish" : "wiz-product");
      }
    }).catch(() => { if (current) setResumeState("error"); });
    return () => { current = false; };
  }, [loadAttributes, showPhoneStep]);

  async function pickBase(id: string) {
    setBusy("base");
    setError("");
    try {
      const { base: b } = await call<{ base: ListingBase }>(`/api/listing-drafts/from-item?id=${id}`);
      setBase(b);
      setAiFacts(null);
      setAiNote("");
      setAiReviewed(false);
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
      setMeasured(false);
      setStock("");
      if (b.package) setDims({ weightGrams: String(b.package.weightGrams), heightCm: String(b.package.heightCm), widthCm: String(b.package.widthCm), lengthCm: String(b.package.lengthCm) });
      else setDims({ weightGrams: "", heightCm: "", widthCm: "", lengthCm: "" });
      const baseCount = /^pack$/i.test(b.attributes.SALE_FORMAT ?? "") ? stockCount(b.attributes.UNITS_PER_PACK ?? "", 1000) : 0;
      setKit(String(baseCount || 1));
      setCost(baseCount > 1 ? "" : asText(b.cost));
      setPrice(asText(b.price));
      setPriced(null);
      if (b.categoryId) {
        await loadAttributes(b.categoryId);
        showPhoneStep("wiz-product");
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Não consegui abrir esse anúncio.");
    } finally {
      setBusy("");
    }
  }

  async function prepareDraft(withAi: boolean) {
    if (name.trim().length < 3) return setError("Escreva o nome do produto com pelo menos 3 letras.");
    const productName = name.trim();
    setBusy("category");
    setError("");
    setAiNote("");
    try {
      const r = await call<{ suggestions: Array<{ categoryId: string; categoryName: string }> }>("/api/ml/category-predict", { method: "POST", body: JSON.stringify({ title: productName }) });
      setSuggestions(r.suggestions ?? []);
      const first = r.suggestions?.[0];
      if (!first) return setError("O Mercado Livre não sugeriu categoria para esse nome. Tente descrever o produto com outras palavras.");
      setCategoryId(first.categoryId);
      setCategoryName(first.categoryName);
      if (categoryId && first.categoryId !== categoryId) setAttributes({});
      const initialTitle = productName.slice(0, 120);
      setTitle((current) => current || initialTitle);
      await loadAttributes(first.categoryId);
      showPhoneStep("wiz-product");
      if (!withAi) return;
      if (description || (title && title !== productName)) {
        setAiNote("A categoria foi organizada. Mantive seu título e sua descrição atuais.");
        return;
      }
      setBusy("draft-ai");
      try {
        // For a new product only the seller's name is known. Don't copy category example values as facts.
        const result = await requestAiCopy(productName, first.categoryName);
        setTitle((current) => current === initialTitle ? result.title.slice(0, 120) : current);
        setDescription((current) => current || result.description);
        setAiFacts(aiReviewItems(result.missingFacts));
        setAiReviewed(false);
      } catch {
        setAiNote("A categoria está pronta. A IA não completou o texto agora; escreva na etapa Produto ou tente de novo por lá.");
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Não consegui achar a categoria.");
    } finally {
      setBusy("");
    }
  }

  function requestAiCopy(productName: string, category: string, brand = "", confirmedFacts = "") {
    return call<AiCopy>("/api/ai/listing-draft", {
      method: "POST",
      body: JSON.stringify({ name: productName, brand, category, confirmedFacts: confirmedFacts.slice(0, 1500) }),
    });
  }

  async function writeWithAi() {
    setBusy("ai");
    setAiNote("");
    try {
      const facts = attrs.filter((a) => attributes[a.id]).map((a) => `${a.name}: ${attributes[a.id]}`).join("\n");
      const result = await requestAiCopy((title || name).trim(), categoryName, attributes.BRAND, facts);
      setTitle((current) => current === title ? result.title.slice(0, 120) : current);
      setDescription((current) => current === description ? result.description : current);
      setAiFacts(aiReviewItems(result.missingFacts));
      setAiReviewed(false);
    } catch {
      setAiNote("A IA não respondeu agora. Você pode editar o texto à mão sem perder o que já preencheu.");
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
  const kitN = stockCount(kit, 1000);
  const stockN = stockCount(stock);
  const packFormat = nativePackFormat(attrs, kitN);
  const packed = packFormat && kitN > 1 ? packFormat : null;
  const conflictingPack = Boolean(packFormat && kitN === 1 && attributes.SALE_FORMAT?.trim().toLowerCase() === packFormat.toLowerCase());
  const publishAttrs = packed ? { ...attributes, SALE_FORMAT: packed, UNITS_PER_PACK: String(kitN) } : attributes;
  const priceInputs = () => ({
    title: (title || name).trim(),
    attributes: publishAttrs,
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
  const fingerprint = JSON.stringify([title, sku, description, aiReviewed, categoryId, attributes, pictures, cost, kit, stock, listingType, logisticType, freeShipping, dims, measured, quote?.price]);
  // Qualquer mudança no que vai para o Mercado Livre invalida a conferência anterior.

  const lastFingerprint = useRef(fingerprint);
  useEffect(() => {
    if (lastFingerprint.current !== fingerprint) {
      lastFingerprint.current = fingerprint;
      setReviewed(null);
      setAcceptMe2Warning(false);
      setCauses([]);
      setPublicationError("");
    }
  }, [fingerprint]);

  const shippingAvailable = shippingState === "ready" && choices.some((choice) => choice.type === logisticType);
  const canPrice = categoryId && attrState === "ready" && !conflictingPack && costN > 0 && kitN >= 1 && shippingAvailable && pkgOk;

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

  const emptyAttrs = attrs.filter((a) => a.required && !publishAttrs[a.id]?.trim());
  const productChecks = [
    { label: "Categoria", id: "wiz-cat", ready: Boolean(categoryId) },
    { label: "Título", id: "wiz-title", ready: title.trim().length >= 5 },
    { label: "Pelo menos 1 foto", id: "wiz-photos", ready: pictures.length > 0 },
    {
      label: emptyAttrs.length
        ? "Ficha técnica: " + emptyAttrs.slice(0, 4).map((a) => a.name).join(", ") + (emptyAttrs.length > 4 ? "…" : "")
        : "Ficha técnica",
      id: "wiz-attrs",
      ready: Boolean(categoryId) && attrState === "ready" && emptyAttrs.length === 0 && !conflictingPack,
    },
    { label: "Descrição com pelo menos 60 caracteres", id: "wiz-desc", ready: description.trim().length >= 60 },
  ];
  const offerChecks = [
    { label: "Custo do produto", id: "wiz-cost", ready: costN > 0 },
    { label: "Unidades por kit e estoque em kits", id: "wiz-stock", ready: kitN >= 1 && stockN >= 1 },
    { label: "Envio da conta", id: "wiz-shipping", ready: shippingAvailable },
    { label: "Peso e tamanho do pacote conferidos", id: "wiz-package", ready: pkgOk && measured },
    { label: !quote ? "Calcular o lucro do preço" : "Preço que dê lucro", id: "wiz-price", ready: Boolean(quote && quote.profit > 0) },
  ];
  const checks = [...productChecks, ...offerChecks];
  if (aiFacts) checks.push({ label: "Revisar o texto sugerido pela IA", id: "wiz-ai-review", ready: aiReviewed });
  const missing = checks.filter((item) => !item.ready);
  const reviewKind = reviewed?.fingerprint === fingerprint ? reviewed.kind : null;
  const readyToPublish = reviewKind !== null && Boolean(quote);
  const publishedOfferVerified = published?.paused === true && published.shippingVerified === true && published.descriptionAdded === true &&
    published.detailsVerified !== false && (!published.warningFallback || published.detailsVerified === true);
  const activationPrice = num(price);
  const modeConflict = causes.some((c) => c.causeId === 4053 || /\buser has not mode me1\b|mandatory.*\bme1\b|\bme1\b.*mandatory/i.test(c.message));
  const packageIssue = !modeConflict && causes.some((c) => /package|dimension|measures|peso|embalagem/i.test(c.code + " " + c.message));
  const shippingIssue = shippingCause(publicationError) || causes.some((c) => shippingCause(c.code + " " + c.message));

  function draftData() {
    return {
      name: (name.trim() || title.trim()).slice(0, 180),
      brand: (attributes.BRAND ?? "").slice(0, 90),
      sku: sku.trim().slice(0, 100),
      categoryId,
      categoryName,
      title: title.trim().slice(0, 120),
      description: description.trim(),
      factsReviewed: !aiFacts || aiReviewed,
      missingFacts: aiFacts ?? [],
      packageMeasurementsConfirmed: measured,
      imageUrls: pictures,
      attributes: Object.fromEntries(Object.entries(publishAttrs).filter(([, v]) => v.trim())),
      stock: stockN,
      costPerUnit: Number.isFinite(costN) ? costN : null,
      kitQuantity: kitN || 1,
      discountPercent: 0,
      operatingCost: 0,
      listingType,
      logisticType,
      freeShipping: quote?.freeShipping ?? freeShipping,
      ...pkg,
      suggestedPrice: quote?.price ?? (num(price) > 0 ? num(price) : null),
      profit: quote?.profit ?? null,
      marginPercent: quote?.marginPercent ?? null,
    };
  }

  async function persistDraft() {
    const saved = await call<{ draft: { id: string } }>("/api/listing-drafts", {
      method: "POST",
      body: JSON.stringify({ id: draftId ?? undefined, data: draftData() }),
    });
    setDraftId(saved.draft.id);
    const resumeUrl = new URL(window.location.href);
    resumeUrl.searchParams.set("rascunho", saved.draft.id);
    window.history.replaceState(null, "", resumeUrl);
    return saved.draft.id;
  }

  async function saveDraft() {
    if (needsStatusCheck || busy || !categoryId || (name.trim() || title.trim()).length < 3) return;
    setBusy("save");
    setError("");
    setDraftNotice("");
    setReviewed(null);
    setAcceptMe2Warning(false);
    try {
      await persistDraft();
      setDraftNotice("Rascunho salvo. Você pode voltar por este endereço. Nada foi enviado ao Mercado Livre.");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Não consegui salvar o rascunho.");
    } finally {
      setBusy("");
    }
  }

  async function verify() {
    if (missing.length) return;
    setBusy("validate");
    setError("");
    setPublicationError("");
    setCauses([]);
    setReviewed(null);
    setAcceptMe2Warning(false);
    try {
      const id = await persistDraft();
      const result = await call<Preflight>("/api/listing-drafts/publication", { method: "POST", body: JSON.stringify({ id, action: "validate" }) });
      if (lastFingerprint.current !== fingerprint) return;
      if (result.valid === true) setReviewed({ fingerprint, kind: "validated" });
      else if (result.valid === false && result.preflight === "ME2_WARNING_ONLY") setReviewed({ fingerprint, kind: "warning" });
      else throw new Error("O Mercado Livre não retornou um resultado de conferência reconhecido.");
    } catch (e) {
      setPublicationError(e instanceof Error ? e.message : "Não consegui conferir o anúncio.");
      setCauses((e as { causes?: Cause[] }).causes ?? []);
    } finally {
      setBusy("");
    }
  }

  async function publish() {
    if (!draftId || !readyToPublish || needsStatusCheck || (reviewKind === "warning" && !acceptMe2Warning)) return;
    setBusy("publish");
    setError("");
    setPublicationError("");
    setCauses([]);
    try {
      const r = await call<Published>("/api/listing-drafts/publication", {
        method: "POST",
        body: JSON.stringify({ id: draftId, action: "publish", confirmed: true, ...(reviewKind === "warning" ? { acceptMe2PreviewWarning: true } : {}) }),
      });
      setPublished({ ...r, warningFallback: r.warningFallback === true || reviewKind === "warning" });
    } catch (e) {
      setReviewed(null);
      setAcceptMe2Warning(false);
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
          active: draft.publicationResult?.active === true,
          status: draft.publicationResult?.status,
          shippingVerified: draft.publicationResult?.shippingVerified,
          descriptionAdded: draft.publicationResult?.descriptionAdded,
          detailsVerified: draft.publicationResult?.detailsVerified,
          warningFallback: draft.publicationResult?.warningFallback,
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

  async function reconcilePublished() {
    if (!draftId || !published || busy) return;
    setBusy("status");
    setError("");
    try {
      const result = await call<Published>("/api/listing-drafts/publication", {
        method: "POST", body: JSON.stringify({ id: draftId, action: "reconcile" }),
      });
      if (result.mlItemId !== published.mlItemId) throw new Error("O retorno não corresponde ao anúncio salvo.");
      setPublished(result);
      setActivated(result.active === true);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Não consegui confirmar a situação agora.");
    } finally {
      setBusy("");
    }
  }

  async function activate() {
    if (!published || !publishedOfferVerified || !(activationPrice > 0) || !stockN) return;
    setBusy("activate");
    setError("");
    try {
      await call("/api/ml/products/edit", {
        method: "POST",
        body: JSON.stringify({ mlItemId: published.mlItemId, status: "active", expected: { price: activationPrice, availableQuantity: stockN, status: "paused" }, confirm: true }),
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
  const phoneStep = started ? phoneLocation.step : "wiz-start";
  const currentDraftId = draftId ?? requestedDraftId;
  const advancedQuery = new URLSearchParams({ modo: "completo" });
  if (currentDraftId) advancedQuery.set("rascunho", currentDraftId);
  else if (fromExtension) {
    advancedQuery.set("origem", "extensao");
    if (name.trim()) advancedQuery.set("produto", name.trim());
    if (initialExtensionReference) advancedQuery.set("referencia", initialExtensionReference);
  }
  const advancedHref = "/assistente-anuncios?" + advancedQuery.toString();
  const catalogHref = catalogReviewHref({
    produto: name.trim() || title.trim(),
    rascunho: currentDraftId,
    base: base?.sourceId ?? initialBase,
    origem: fromExtension ? "extensao" : undefined,
    referencia: initialExtensionReference,
  });
  const causeAction = (cause: Cause) => {
    if (cause.field === "sku") return { id: "wiz-sku", label: "Revisar SKU" };
    if (cause.field === "shipping.logisticType" && !modeConflict) return { id: "wiz-shipping", label: "Revisar envio" };
    const attributeId = /^attributes\.([A-Z0-9_]+)$/.exec(cause.field ?? "")?.[1];
    if (!attributeId) return null;
    if (packed && ["SALE_FORMAT", "UNITS_PER_PACK"].includes(attributeId)) return { id: "wiz-kit", label: "Revisar unidades do kit" };
    const attribute = attrs.find((attr) => attr.id === attributeId);
    if (attribute) return { id: "wiz-attr-" + attribute.id, label: "Revisar " + attribute.name };
    if (["GTIN", "EAN", "UPC"].includes(attributeId)) return { href: advancedHref, label: "Abrir rascunho no assistente avançado" };
    return null;
  };

  if (resumeState === "loading") return <p role="status">Preparando o anúncio…</p>;
  if (resumeState === "error") {
    return <section className="clean-panel wiz-done">
      <h1>Não consegui abrir o rascunho</h1>
      <p>Confira se está na conta correta ou procure o rascunho no assistente avançado.</p>
      <div className="wiz-actions">
        <a className="vr-btn vr-btn--ghost" href={advancedHref}>Abrir assistente avançado</a>
        <a className="vr-btn vr-btn--ghost" href="/assistente-anuncios">Começar outro anúncio</a>
      </div>
    </section>;
  }

  if (published) {
    return (
      <section className="wiz">
        <div className="clean-panel wiz-done">
          <p className="vr-eyebrow">{activated || published.active ? "Anúncio ativo" : published.paused ? "Anúncio criado, ainda pausado" : "Anúncio criado"}</p>
          <h1>{title}</h1>
          <p>
            Código <strong>{published.mlItemId}</strong>. {activated || published.active ? "Status ativo confirmado no Mercado Livre." : published.message}
          </p>
          <div className="wiz-actions">
            {!activated && !published.active && publishedOfferVerified && activationPrice > 0 && stockN > 0 && (
              <button type="button" className="vr-btn" disabled={busy !== ""} onClick={() => void activate()}>
                {busy === "activate" ? "Ativando…" : "Ativar agora"}
              </button>
            )}
            <button type="button" className="vr-btn vr-btn--ghost" disabled={busy !== "" || !draftId} onClick={() => void reconcilePublished()}>
              {busy === "status" ? "Consultando situação…" : "Consultar situação no Mercado Livre"}
            </button>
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
    <section className="wiz" onClick={navigatePhone}>
      <header className="page-header wiz-hero">
        <div>
          <p className="vr-eyebrow">Mercado Livre · Novo anúncio</p>
          <h1>Criar anúncio</h1>
          <p>Preencha a ficha, calcule quanto sobra e confira a oferta com o Mercado Livre antes de colocar no ar.</p>
        </div>
      </header>
      <ListingSavedDrafts currentId={currentDraftId} hasWork={started || name.trim() !== initialName.trim()} />

      <nav className="wiz-pathways" aria-label="Caminhos para criar anúncio">
        <div aria-current="page"><strong>Anúncio próprio</strong><small>Monte a sua ficha, defina preço e confira antes de publicar.</small></div>
        <a href={catalogHref}><strong>Encontrar produto no catálogo</strong><small>Consulte a ficha. Publicação no catálogo pelo Radar ainda indisponível.</small></a>
      </nav>
      {started && <p className="wiz-note">Antes de abrir o catálogo, salve o rascunho para manter o preenchimento.</p>}

      {resumeState === "restored" && (
        <p className="wiz-ok" role="status">{needsStatusCheck
          ? "Há um envio pendente de confirmação. Consulte a situação antes de tentar publicar."
          : "Rascunho recuperado. Atualize o cálculo do lucro antes de conferir com o Mercado Livre."}</p>
      )}
      <nav className="wiz-progress" aria-label="Etapas do anúncio">
        <ol>
          {[
            { label: "Começar", id: "wiz-start", enabled: true, done: started },
            { label: "Ficha e fotos", id: "wiz-product", enabled: started, done: started && productChecks.every((item) => item.ready) },
            { label: "Preço e envio", id: "wiz-offer", enabled: started, done: started && offerChecks.every((item) => item.ready) },
            { label: "Revisar", id: "wiz-publish", enabled: started, done: reviewKind === "validated" },
          ].map((step, index, steps) => {
            const next = steps.findIndex((item) => !item.done);
            const active = isPhone ? step.id === phoneStep : index === (next < 0 ? steps.length - 1 : next);
            const label = <><b aria-hidden="true">{step.done ? "✓" : index + 1}</b><span>{step.label}</span></>;
            return <li key={step.id} className={active ? "is-current" : step.done ? "is-complete" : ""}>
              {step.enabled ? <a href={"#" + step.id} aria-current={active ? "step" : undefined}>{label}</a> : <span className="wiz-progress-disabled">{label}</span>}
            </li>;
          })}
        </ol>
      </nav>

      <section className="clean-panel wiz-step" id="wiz-start" data-wiz-step data-phone-active={phoneStep === "wiz-start"} tabIndex={-1}>
        <h2><span>1</span> De onde partir?</h2>
        <div className="wiz-start">
          <button type="button" className={"wiz-tile" + (mode === "base" ? " is-on" : "")} disabled={busy !== ""} onClick={() => setMode("base")}>
            <strong>Parecido com um anúncio meu</strong>
            <small>Outra cor, outro tamanho de kit ou um produto da mesma linha. Copia categoria, ficha, fotos e medidas.</small>
          </button>
          <button type="button" className={"wiz-tile" + (mode === "new" ? " is-on" : "")} disabled={busy !== ""} onClick={() => { setMode("new"); setBase(null); }}>
            <strong>Produto novo</strong>
            <small>Comece pelo nome. O Radar busca a categoria e prepara o preenchimento.</small>
          </button>
        </div>

        {mode === "base" && (
          <div className="wiz-pick">
            <input type="search" placeholder="Buscar seu anúncio pelo nome ou código" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Buscar anúncio base" />
            <ul>
              {filtered.map((p) => (
                <li key={p.mlItemId}>
                  <button type="button" className={base?.sourceId === p.mlItemId ? "is-on" : ""} disabled={busy !== ""} onClick={() => void pickBase(p.mlItemId)}>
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
          <>
            <form className="wiz-new" onSubmit={(e) => { e.preventDefault(); void prepareDraft(aiReady); }}>
              <input value={name} maxLength={180} onChange={(e) => setName(e.target.value)} disabled={busy !== ""} placeholder="Ex.: Kit 4 fitas florais, 2 verdes e 2 marrons" aria-label="Nome do produto" aria-describedby="wiz-start-help" />
              <button type="submit" className="vr-btn" disabled={busy !== "" || name.trim().length < 3}>
                {busy === "category" ? "Buscando categoria…" : busy === "draft-ai" ? "Preparando texto…" : aiReady ? "Montar rascunho com IA" : "Começar rascunho"}
              </button>
              {aiReady && <button type="button" className="vr-btn vr-btn--ghost" disabled={busy !== "" || name.trim().length < 3} onClick={() => void prepareDraft(false)}>Começar sem IA</button>}
            </form>
            <p className="wiz-hint" id="wiz-start-help">{fromExtension
              ? (initialExtensionReference ? "Referência pública " + initialExtensionReference + ". " : "") + "Confira se o nome descreve o seu produto; a extensão não confirmou marca, quantidade nem embalagem."
              : "Inclua marca, modelo ou conteúdo do kit se souber. O Radar não publica nem preenche estoque, preço ou envio a partir desse nome."}</p>
          </>
        )}
        {started && <div className="wiz-phone-actions"><a href="#wiz-product" className="vr-btn vr-btn--small">Voltar à ficha e fotos</a></div>}
      </section>

      {started && (
        <section className="clean-panel wiz-step" id="wiz-product" data-wiz-step data-phone-active={phoneStep === "wiz-product"} tabIndex={-1}>
          <h2><span>2</span> O anúncio</h2>
          {busy === "draft-ai" && <p role="status" className="wiz-note">Preparando o texto sugerido. Você já pode conferir a ficha e adicionar fotos.</p>}

          <div className="wiz-field">
            <label htmlFor="wiz-cat">Categoria</label>
            {suggestions.length > 1 ? (
              <select id="wiz-cat" value={categoryId} disabled={busy !== ""} onChange={(e) => { const s = suggestions.find((x) => x.categoryId === e.target.value); setCategoryId(e.target.value); setCategoryName(s?.categoryName ?? ""); setAttributes({}); void loadAttributes(e.target.value); }}>
                {suggestions.map((s) => <option key={s.categoryId} value={s.categoryId}>{s.categoryName}</option>)}
              </select>
            ) : (
              <p id="wiz-cat" tabIndex={-1} className="wiz-static">{categoryName || categoryId}</p>
            )}
          </div>

          <div className="wiz-field">
            <label htmlFor="wiz-title">Título <small>{title.length}/60 recomendados</small></label>
            <input id="wiz-title" value={title} maxLength={120} onChange={(e) => { setTitle(e.target.value); setAiReviewed(false); }} placeholder="Produto + marca + modelo + característica principal" />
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
            {attrState === "loading" && <p className="wiz-muted" role="status">Carregando a ficha da categoria…</p>}
            {attrState === "error" && <div className="wiz-inline-notice" role="status">A ficha não carregou. <button type="button" className="vr-btn vr-btn--ghost" onClick={() => void loadAttributes(categoryId)}>Buscar ficha novamente</button></div>}
            {attrState === "ready" && !attrs.length && <p className="wiz-note">O Mercado Livre não retornou campos adicionais para esta categoria.</p>}
            {packed && <p className="wiz-note">O formato Pack e a quantidade seguem <a href="#wiz-kit">as unidades por venda</a>.</p>}
            {conflictingPack && <p className="wiz-note">A ficha indica Pack. Se for kit, confira o <a href="#wiz-kit">número de unidades</a>. Se for avulso, ajuste o formato da venda.</p>}
            <div className="wiz-grid">
              {attrs.filter((a) => !packed || !["SALE_FORMAT", "UNITS_PER_PACK"].includes(a.id)).map((a) => (
                <label key={a.id} className={a.required && !attributes[a.id]?.trim() ? "is-missing" : ""}>
                  <span>{a.name}{a.required ? " *" : ""}</span>
                  <input
                    id={"wiz-attr-" + a.id}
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
            <textarea id="wiz-desc" rows={6} value={description} onChange={(e) => { setDescription(e.target.value); setAiReviewed(false); }} placeholder="O que vem na embalagem, medidas, material, para que serve." />
            {aiNote && <p className="wiz-note" role="status">{aiNote}</p>}
            {aiFacts && (
              <div className="wiz-block">
                <p className="wiz-hint">A IA sugeriu o texto. Mantenha só o que você confirmar no produto real.</p>
                {aiFacts.length > 0 && <p className="wiz-hint">Sugestões do que conferir: {aiFacts.join("; ")}.</p>}
                <label id="wiz-ai-review" className="wiz-check">
                  <input type="checkbox" checked={aiReviewed} onChange={(e) => setAiReviewed(e.target.checked)} />
                  <span>Revisei o título e a descrição e confirmei os dados do produto.</span>
                </label>
              </div>
            )}
            {aiReady && (
              <button type="button" className="vr-btn vr-btn--ghost wiz-ai" disabled={busy !== ""} onClick={() => void writeWithAi()}>
                {busy === "ai" ? "Escrevendo…" : "Escrever título e descrição com IA"}
              </button>
            )}
          </div>
          {!needsStatusCheck && (
            <div className="wiz-actions">
              <button type="button" className="vr-btn vr-btn--ghost" disabled={busy !== ""} onClick={() => void saveDraft()}>
                {busy === "save" ? "Salvando…" : "Salvar rascunho"}
              </button>
            </div>
          )}
          {draftNotice && (!isPhone || phoneStep === "wiz-product") && <p role="status" className="wiz-ok">{draftNotice}</p>}
          <div className="wiz-phone-actions">
            <a href="#wiz-offer" className="vr-btn">Continuar para preço e envio</a>
            <a href="#wiz-start" className="vr-btn vr-btn--ghost">Voltar ao início</a>
          </div>
        </section>
      )}

      {started && (
        <section className="clean-panel wiz-step" id="wiz-offer" data-wiz-step data-phone-active={phoneStep === "wiz-offer"} tabIndex={-1}>
          <h2><span>3</span> Preço e envio</h2>
          <fieldset className="wiz-block" id="wiz-kit">
            <legend>O que vai em cada venda</legend>
            <p className="wiz-note">Informe o custo de uma peça ou rolo. O Radar multiplica pelas unidades de cada venda, não pelo estoque.</p>
            <div className="wiz-grid wiz-grid--kit">
              <label><span>Custo de compra por unidade</span><input id="wiz-cost" inputMode="decimal" value={cost} onChange={(e) => { setCost(e.target.value); setPriced(null); }} placeholder="Ex.: 3,42" /></label>
              <label><span>Unidades em cada venda</span><input inputMode="numeric" value={kit} onChange={(e) => { setKit(e.target.value); setPriced(null); }} aria-describedby="wiz-kit-help" /></label>
              <label><span>{kitN > 1 ? "Kits" : "Unidades"} disponíveis para venda</span><input id="wiz-stock" inputMode="numeric" value={stock} onChange={(e) => setStock(e.target.value)} /></label>
            </div>
            <div className="wiz-kit-strip">
              <p id="wiz-kit-help" className="wiz-hint">{kitN > 1 ? `Cada compra leva ${kitN} unidades.${stockN ? " O estoque tem " + stockN + " kits." : ""}` : "Para vender avulso, mantenha 1 unidade por venda."}</p>
              {costN > 0 && kitN > 0 && <strong>Custo por venda: {money(costN * kitN)}</strong>}
            </div>
          </fieldset>
          <fieldset className="wiz-block">
            <legend>Condições da conta conectada</legend>
            <div className="wiz-grid">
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
                {!shippingAvailable && <option value="">{choices.length ? "Escolha um envio disponível" : shippingState === "loading" ? "Consultando sua conta…" : "Nenhuma opção de envio confirmada"}</option>}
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
            {shippingState === "error" && <div className="wiz-inline-notice" role="status">Não foi possível consultar os envios da conta. <button type="button" className="vr-btn vr-btn--ghost" onClick={() => void loadShipping()}>Atualizar envios</button></div>}
            {shippingState === "ready" && !choices.length && <p className="wiz-note">A conta não retornou opções de envio para o Radar. Confira a integração antes de cotar.</p>}
          </fieldset>

          <fieldset className="wiz-pkg wiz-block" id="wiz-package" tabIndex={-1}>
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
          <div className="wiz-phone-actions">
            <a href="#wiz-publish" className="vr-btn">Continuar para revisão</a>
            {!needsStatusCheck && <button type="button" className="vr-btn vr-btn--ghost" disabled={busy !== ""} onClick={() => void saveDraft()}>
              {busy === "save" ? "Salvando…" : "Salvar rascunho"}
            </button>}
            {draftNotice && isPhone && phoneStep === "wiz-offer" && <p role="status" className="wiz-ok">{draftNotice}</p>}
            <a href="#wiz-product" className="vr-btn vr-btn--ghost">Voltar à ficha e fotos</a>
          </div>
        </section>
      )}

      {started && (
        <section className="clean-panel wiz-step wiz-publish" id="wiz-publish" data-wiz-step data-phone-active={phoneStep === "wiz-publish"} tabIndex={-1}>
          <h2><span>4</span> Revisar e publicar</h2>
          {missing.length > 0 ? (
            <div className="wiz-missing">
              <p>{checks.length - missing.length} de {checks.length} itens prontos</p>
              <progress value={checks.length - missing.length} max={checks.length} aria-label="Itens prontos para revisão" />
              <ul>{missing.map((item) => <li key={item.id}><a href={"#" + item.id}>{item.label}</a></li>)}</ul>
            </div>
          ) : !readyToPublish ? (
            <div className="wiz-review">
              {pictures[0] && <img src={pictures[0]} alt="" />}
              <div><strong>{title}</strong><p>{kitN > 1 ? `${kitN} unidades por kit · ${stockN} kits disponíveis` : `${stockN} unidades disponíveis`}</p></div>
              {quote && <strong className="wiz-review-price">{money(quote.price)}</strong>}
              <p className="wiz-review-note">Conferir salva o rascunho e consulta o Mercado Livre. Nada entra no ar nesta etapa.</p>
            </div>
          ) : reviewKind === "warning" ? (
            <div className="wiz-caution">
              <p><strong>Pré-validação não confirmada</strong></p>
              <p>A consulta de envio confirmou a modalidade da conta, mas a pré-validação retornou um aviso. Você pode tentar criar pausado. O Radar só oferece ativação depois de confirmar os dados no Mercado Livre.</p>
              {publishingEnabled && <label className="wiz-check"><input type="checkbox" checked={acceptMe2Warning} onChange={(e) => setAcceptMe2Warning(e.target.checked)} disabled={busy !== ""} />Entendo que a pré-validação não confirmou e quero tentar criar pausado.</label>}
            </div>
          ) : (
            <p className="wiz-ok">Conferência aprovada. {publishingEnabled ? "O anúncio será criado pausado. Você pode ativá-lo em seguida." : ""}</p>
          )}
          {(publicationError || causes.length > 0) && (
            <div className="wiz-publication-error" role="alert">
              <p><strong>{modeConflict ? "O Mercado Livre não confirmou o envio" : shippingIssue ? "Confira o envio antes de tentar de novo" : "Não consegui concluir esta etapa"}</strong></p>
              {modeConflict ? <p>A validação recusou a modalidade escolhida. Mantenha o peso e as medidas reais; mudar esses dados não resolve um conflito de modalidade.</p> : publicationError && <p>{publicationError}</p>}
              {modeConflict && choices.length <= 1 && <p>Não há outro envio confirmado para esta conta no Radar. Atualize as opções para conferir se o Mercado Livre liberou outro.</p>}
              {modeConflict && <button type="button" className="vr-btn vr-btn--ghost wiz-refresh-inline" onClick={() => void loadShipping()} disabled={shippingState === "loading"}>{shippingState === "loading" ? "Consultando envios…" : "Atualizar envios da conta"}</button>}
              {shippingIssue && !modeConflict && <p><a href="#wiz-shipping">Revisar envio</a>{packageIssue && <> · <a href="#wiz-package">Revisar peso e medidas</a></>}</p>}
              {causes.length > 0 && (
                <details open={!modeConflict}>
                  <summary>Detalhes da rejeição</summary>
                  <ul className="wiz-causes">{causes.map((cause, index) => {
                    const action = causeAction(cause);
                    return <li key={index}>{causeText(cause)}{action && <> <a href={"href" in action ? action.href : "#" + action.id}>{action.label}</a></>}</li>;
                  })}</ul>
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
              <button type="button" className="vr-btn" disabled={busy !== "" || (reviewKind === "warning" && !acceptMe2Warning)} onClick={() => void publish()}>
                {busy === "publish" ? "Enviando…" : (reviewKind === "warning" ? "Tentar criar pausado por " : "Criar pausado por ") + money(quote.price)}
              </button>
            )}
          </div>
          <div className="wiz-phone-actions">
            <a href="#wiz-offer" className="vr-btn vr-btn--ghost">Voltar a preço e envio</a>
          </div>
          {readyToPublish && !publishingEnabled && (
            <p className="wiz-note">
              A criação de anúncios não está habilitada neste ambiente. O rascunho fica salvo e você pode retomá-lo quando a operação estiver disponível.
            </p>
          )}
        </section>
      )}

      {error && <p className="wiz-error" role="alert">{error}</p>}
      <p className="wiz-foot">
        Para informar EAN ou preencher outros dados da ficha: <a href={advancedHref}>Abrir o assistente avançado</a>.
      </p>
    </section>
  );
}
