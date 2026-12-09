"use client";

import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { ListingDraftManager, type DraftValues } from "@/components/listing-draft-manager";

type Discovery = {
  catalogStrategy?: { status: string; recommendation: string; reason: string; productId: string | null; productName: string | null; competitionPrice: number | null; restrictions: string[] };
  categorySuggestions?: Array<{ categoryId: string; categoryName: string; source: string; path?: string | null; listingAllowed?: boolean | null }>;
  identification?: {
    name?: string;
    brand?: string | null;
    categoryId?: string | null;
    categoryName?: string | null;
    source?: string;
    catalogProductId?: string | null;
    verified?: boolean;
    requiresProductName?: boolean;
  };
  notice?: string;
  categoryNotice?: string | null;
  market?: {
    comparableCount?: number;
    minimumPrice?: number | null;
    medianPrice?: number | null;
    maximumPrice?: number | null;
    source?: string;
  };
  dimensions?: {
    weightGrams?: number;
    heightCm?: number;
    widthCm?: number;
    lengthCm?: number;
    sampleSize?: number;
    confidence?: string;
  } | null;
};

type ShippingPreferences = {
  choices: Array<{ type: string; label: string; default: boolean }>;
  defaultType: string | null;
  verified: boolean;
  notice?: string;
};
type AiConfig = { provider: string; model: string; configured: boolean; message: string };
type AiDraft = {
  title: string;
  description: string;
  missingFacts: string[];
  provider: "gemini";
  requiresReview: true;
  verifiedFactsCount?: number;
  verifiedSource?: string | null;
};

type PriceResponse = {
  suggestedPrice?: number;
  analysis?: {
    profit: number; marginPercent: number; roiPercent: number;
    purchaseCost: number; taxAmount: number; commissionAmount: number;
    saleFeeAmount: number; operatingCost: number; amountReceived: number;
  };
  quote?: { commissionPercent: number; fixedFee: number; saleFeeAmount: number; shippingCost: number; logisticType: string; freeShipping: boolean; mandatoryFreeShippingApplied?: boolean; shippingGrossReference?: number; shippingSource?: string };
  comparison?: {
    price: number;
    selected: { listingType: string; saleFeeAmount: number; shippingCost: number; profit: number };
    alternative: { listingType: string; saleFeeAmount: number; shippingCost: number; profit: number };
    cheaperPlan: string; observation: string;
  } | null;
  error?: string;
};

const money = (n: number | null | undefined) =>
  typeof n === "number" && Number.isFinite(n)
    ? n.toLocaleString("pt-BR", { style: "currency", currency: "BRL" })
    : "—";

function positiveNumber(input: string) {
  const n = Number(input.trim().replace(",", "."));
  return Number.isFinite(n) && n > 0 ? n : null;
}
function nonnegativeNumber(input: string) {
  const n = Number(input.trim().replace(",", "."));
  return input.trim() !== "" && Number.isFinite(n) && n >= 0 ? n : null;
}

async function postJson<T>(url: string, data: unknown): Promise<T> {
  const response = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(data),
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(typeof body.error === "string" ? body.error : "A consulta não foi concluída.");
  }
  return body as T;
}

import { catalogReviewHref, type ListingContext } from "@/lib/catalog-navigation";
import type { ListingReference } from "@/lib/listing-reference";

export function ListingDraftAssistant({
  publishingEnabled, quotation, marketReference,
  initialName = "",
  initialReference = "",
  initialDraftId = "",
  fromExtension = false,
  catalogContext = {},
}: {
  publishingEnabled: boolean;
  quotation?: { supplier: string; packageCost: number };
  marketReference?: ListingReference | null;
  initialName?: string;
  initialReference?: string;
  initialDraftId?: string;
  fromExtension?: boolean;
  catalogContext?: ListingContext;
}) {
  const [attributes, setAttributes] = useState<Record<string, string>>({});
  const [catalogDraftId, setCatalogDraftId] = useState(initialDraftId);
  const [preparing, setPreparing] = useState(Boolean(initialDraftId));
  const [usingQuote, setUsingQuote] = useState(Boolean(quotation));
  const [referenceOpen, setReferenceOpen] = useState(true);
  const [selectedFacts, setSelectedFacts] = useState<string[]>([]);
  const [name, setName] = useState(initialName);
  const [confirmedFacts, setConfirmedFacts] = useState("");
  const [aiDraft, setAiDraft] = useState<AiDraft | null>(null);
  const [aiLoading, setAiLoading] = useState(false);
  const [brand, setBrand] = useState("");
  const [sku, setSku] = useState("");
  const [units, setUnits] = useState("1");
  const [purchaseCost, setPurchaseCost] = useState(quotation ? String(quotation.packageCost) : "");
  const [operatingCost, setOperatingCost] = useState("0");
  const [discount, setDiscount] = useState("0");
  const [categoryId, setCategoryId] = useState("");
  const [categoryName, setCategoryName] = useState("");
  const [manualCategory, setManualCategory] = useState(false);
  const [weight, setWeight] = useState("");
  const [dimensionEvidence, setDimensionEvidence] = useState<{
    source: "SIMILAR_LISTINGS" | "AI_ESTIMATE";
    confidence: "HIGH" | "MEDIUM" | "LOW";
    sampleSize: number;
  } | null>(null);
  const [estimateStatus, setEstimateStatus] = useState("");
  const identificationSerial = useRef(0);
  const [height, setHeight] = useState("");
  const [width, setWidth] = useState("");
  const [length, setLength] = useState("");
  const [listingType, setListingType] = useState<"CLASSIC" | "PREMIUM">("CLASSIC");
  const [logisticType, setLogisticType] = useState("");
  const [shippingPreferences, setShippingPreferences] = useState<ShippingPreferences | null>(null);
  const [shippingError, setShippingError] = useState("");
  const [freeShipping, setFreeShipping] = useState<"" | "true" | "false">("");
  const [manualShippingCost, setManualShippingCost] = useState("");
  const [discovery, setDiscovery] = useState<Discovery | null>(null);
  const [price, setPrice] = useState<PriceResponse | null>(null);
  const [loading, setLoading] = useState<"discover" | "price" | null>(null);
  const [error, setError] = useState("");
  const [errorStage, setErrorStage] = useState<"product" | "cost" | "copy">("product");
  const [aiConfig, setAiConfig] = useState<AiConfig | null>(null);
  const [sellerModel, setSellerModel] = useState<"LEGACY" | "USER_PRODUCTS" | null>(null);
  const [sellerCanWrite, setSellerCanWrite] = useState<boolean | null>(null);
  const [aiTestStatus, setAiTestStatus] = useState("");
  const [aiTesting, setAiTesting] = useState(false);
  const [restoredMissingFacts, setRestoredMissingFacts] = useState<string[]>([]);
  const [savedTitle, setSavedTitle] = useState("");
  const [savedDescription, setSavedDescription] = useState("");
  const shippingDetails = useRef<HTMLDetailsElement>(null);
  const costOptionsDetails = useRef<HTMLDetailsElement>(null);

  useEffect(() => {
    if (!preparing) return;
    let active = true;
    fetch("/api/ml/seller-shipping", { cache: "no-store" })
      .then(async response => {
        const body = await response.json();
        if (!response.ok) throw new Error(body.error || "Falha ao consultar logística.");
        return body as ShippingPreferences;
      })
      .then(prefs => {
        if (!active) return;
        setShippingPreferences(prefs);
        setLogisticType(current => current && prefs.choices.some(x => x.type === current)
          ? current : prefs.defaultType ?? "");
        if (!prefs.verified) setShippingError(prefs.notice ?? "Logística não confirmada.");
      })
      .catch(error => { if (active) setShippingError(error instanceof Error ? error.message : "Erro de logística."); });
    return () => { active = false; };
  }, [preparing]);

  useEffect(() => {
    if (!preparing) return;
    let active = true;
    fetch("/api/ml/publication-capabilities", { cache: "no-store" })
      .then(async response => {
        if (!response.ok) throw new Error("Publication capabilities unavailable");
        return response.json() as Promise<{ model: "LEGACY" | "USER_PRODUCTS"; grantVerified: boolean }>;
      })
      .then(data => { if (active) { setSellerModel(data.model); setSellerCanWrite(data.grantVerified); } })
      .catch(() => { if (active) { setSellerModel(null); setSellerCanWrite(null); } });
    return () => { active = false; };
  }, [preparing]);

  useEffect(() => {
    if (!preparing) return;
    let active = true;
    fetch("/api/ai/status", { cache: "no-store" })
      .then(async (r) => {
        if (!r.ok) throw new Error("Não foi possível obter o status da IA.");
        return r.json() as Promise<AiConfig>;
      })
      .then((result) => { if (active) setAiConfig(result); })
      .catch(() => { if (active) setAiTestStatus("Não foi possível consultar o status. Verifique sua sessão no Radar."); });
    return () => { active = false; };
  }, [preparing]);

  async function testGemini() {
    setAiTestStatus("");
    setAiTesting(true);
    try {
      const result = await postJson<{ message: string }>("/api/ai/status", {});
      setAiTestStatus(result.message);
    } catch (err) {
      setAiTestStatus(err instanceof Error ? err.message : "Não foi possível testar a conexão.");
    } finally {
      setAiTesting(false);
    }
  }

  // The catalog's verified identity takes precedence over a barcode.
  const effectiveName = discovery?.identification?.verified && discovery.identification.name
    ? discovery.identification.name
    : name;
  const inputIsBarcodeOnly = /^\d{8,14}$/.test(name.trim());
  const unresolvedBarcode = inputIsBarcodeOnly && !discovery?.identification?.verified;

  // This is a deterministic preview, NOT model-generated ad copy.
  const draftTitle = useMemo(() => {
    const base = effectiveName.trim().replace(/\s+/g, " ");
    const manufacturer = brand.trim();
    return (manufacturer && !base.toLowerCase().includes(manufacturer.toLowerCase())
      ? manufacturer + " " + base
      : base).slice(0, 120);
  }, [effectiveName, brand]);

  async function generateAiDraft() {
    setErrorStage("copy");
    if (unresolvedBarcode) {
      setError("O EAN sozinho não identifica o produto. Informe o nome comercial ou confirme um resultado do catálogo antes de gerar.");
      return;
    }
    if (effectiveName.trim().length < 3) {
      setError("Informe o nome do produto antes de gerar o texto.");
      return;
    }
    setError("");
    setAiDraft(null);
    setAiLoading(true);
    try {
      const result = await postJson<AiDraft>("/api/ai/listing-draft", {
        name: effectiveName.trim(),
        brand: brand.trim(),
        category: categoryName,
        confirmedFacts: confirmedFacts.trim(),
        catalogProductId: discovery?.identification?.catalogProductId || undefined,
      });
      setAiDraft(result);
      setSavedTitle(result.title);
      setSavedDescription(result.description);
      setRestoredMissingFacts(result.missingFacts);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Não foi possível gerar o anúncio com IA.");
    } finally {
      setAiLoading(false);
    }
  }

  async function identify(event: FormEvent<HTMLFormElement>) {
    setErrorStage("product");
    event.preventDefault();
    if (name.trim().length < 3) {
      setError("Descreva o produto com pelo menos 3 caracteres.");
      return;
    }
    const serial = ++identificationSerial.current;
    // Do not reuse guessed package dimensions from a different product.
    // Preserve fields entered manually by the seller.
    if (dimensionEvidence) {
      setWeight(""); setHeight(""); setWidth(""); setLength("");
    }
    setEstimateStatus("");
    setDimensionEvidence(null);
    setLoading("discover");
    setError("");
    setDiscovery(null);
    setPrice(null);
    setAiDraft(null);
    setSavedTitle("");
    setSavedDescription("");
    setRestoredMissingFacts([]);
    setCategoryId("");
    setCategoryName("");
    setManualCategory(false);
    try {
      const data = await postJson<Discovery>("/api/ml/product-discovery", { query: name.trim() });
      if (serial !== identificationSerial.current) return;
      setDiscovery(data);
      if (data.identification?.brand && !brand.trim()) setBrand(data.identification.brand);
      if (categoryId !== (data.identification?.categoryId ?? "")) setAttributes({});
      setCategoryId(data.identification?.categoryId ?? "");
      setCategoryName(data.identification?.categoryName ?? "");
      setManualCategory(!data.identification?.categoryId);
      // Automatically prepare commercial copy from server-verified catalog
      // facts. This never publishes an item or overwrites a different search.
      if (aiConfig?.configured && !data.identification?.requiresProductName) {
        setAiLoading(true);
        void postJson<AiDraft>("/api/ai/listing-draft", {
          name: data.identification?.name || name.trim(),
          brand: data.identification?.brand || brand.trim(),
          category: data.identification?.categoryName || "",
          confirmedFacts: confirmedFacts.trim(),
          catalogProductId: data.identification?.catalogProductId || undefined,
        }).then(result => {
          if (serial !== identificationSerial.current) return;
          setAiDraft(result);
          setSavedTitle(result.title);
          setSavedDescription(result.description);
          setRestoredMissingFacts(result.missingFacts);
        }).catch(() => {
          // AI quota and availability must not prevent manual editing.
        }).finally(() => {
          if (serial === identificationSerial.current) setAiLoading(false);
        });
      }
      // The discovery API already calculates medians from comparable listings.
      // Prefill only missing values; never overwrite the seller's manual inputs.
      // This is simulation evidence, not verified package measurements.
      const inferred = data.dimensions;
      if (inferred?.weightGrams && inferred?.heightCm && inferred?.widthCm && inferred?.lengthCm) {
        setWeight(current => current.trim() ? current : String(inferred.weightGrams));
        setHeight(current => current.trim() ? current : String(inferred.heightCm));
        setWidth(current => current.trim() ? current : String(inferred.widthCm));
        setLength(current => current.trim() ? current : String(inferred.lengthCm));
        setDimensionEvidence({
          source: "SIMILAR_LISTINGS",
          confidence: inferred.confidence === "HIGH" || inferred.confidence === "MEDIUM" ? inferred.confidence : "LOW",
          sampleSize: inferred.sampleSize ?? 1,
        });
      } else {
        setDimensionEvidence(null);
        // Only when comparable listings provide no complete package; the
        // Gemini result is an estimate for simulation, not a product fact.
        if (aiConfig?.configured && !data.identification?.requiresProductName) {
          setEstimateStatus("Estimando embalagem com IA…");
          void postJson<{
            weightGrams: number | null; heightCm: number | null; widthCm: number | null;
            lengthCm: number | null; explanation: string; source: "AI_ESTIMATE";
          }>("/api/ai/packaging-estimate", {
            name: data.identification?.name || name.trim(),
            brand: data.identification?.brand || brand.trim(),
            category: data.identification?.categoryName || "",
            catalogProductId: data.identification?.catalogProductId || undefined,
          }).then(estimate => {
            if (serial !== identificationSerial.current) return;
            if (estimate.weightGrams && estimate.heightCm && estimate.widthCm && estimate.lengthCm) {
              setWeight(value => value.trim() ? value : String(estimate.weightGrams));
              setHeight(value => value.trim() ? value : String(estimate.heightCm));
              setWidth(value => value.trim() ? value : String(estimate.widthCm));
              setLength(value => value.trim() ? value : String(estimate.lengthCm));
              setDimensionEvidence({ source: "AI_ESTIMATE", confidence: "LOW", sampleSize: 0 });
              setEstimateStatus(estimate.explanation);
            } else {
              setEstimateStatus("A IA não encontrou evidências suficientes para estimar medidas. Informe as dimensões reais.");
            }
          }).catch(() => {
            if (serial === identificationSerial.current)
              setEstimateStatus("Estimativa IA indisponível. Informe as medidas reais para a cotação.");
          });
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Não foi possível identificar o produto.");
    } finally {
      setLoading(null);
    }
  }

  async function simulatePrice() {
    setErrorStage("cost");
    setError("");
    setPrice(null);
    const cost = positiveNumber(purchaseCost);
    const kitQuantity = positiveNumber(units);
    const operating = nonnegativeNumber(operatingCost);
    const discountPercent = nonnegativeNumber(discount);
    const weightGrams = positiveNumber(weight);
    const heightCm = positiveNumber(height);
    const widthCm = positiveNumber(width);
    const lengthCm = positiveNumber(length);
    const userShipping = manualShippingCost.trim() ? nonnegativeNumber(manualShippingCost) : null;
    if (manualShippingCost.trim() && userShipping === null) {
      shippingDetails.current?.setAttribute("open", "");
      costOptionsDetails.current?.setAttribute("open", "");
      setError("O frete manual precisa ser um valor positivo ou zero confirmado.");
      return;
    }
    if (!categoryId || !cost || !kitQuantity || !Number.isInteger(kitQuantity) || operating === null || discountPercent === null) {
      if (operating === null || discountPercent === null) {
        shippingDetails.current?.setAttribute("open", "");
        costOptionsDetails.current?.setAttribute("open", "");
      }
      setError("Confirme categoria, custo por unidade, unidades do kit e custos. O custo operacional já inicia em R$ 0,00.");
      return;
    }
    if (!logisticType || !shippingPreferences?.verified ||
        !shippingPreferences.choices.some(x => x.type === logisticType)) {
      shippingDetails.current?.setAttribute("open", "");
      setError("A logística da conta vendedora ainda não foi confirmada. Confira a conexão Mercado Livre.");
      return;
    }
    if (freeShipping === "" || (userShipping === null && (weightGrams === null || heightCm === null || widthCm === null || lengthCm === null))) {
      shippingDetails.current?.setAttribute("open", "");
      setError("Para cotar frete e sugerir preço, confirme frete grátis e medidas reais. Peso em gramas: use 100, não 0,100.");
      return;
    }
    setLoading("price");
    try {
      const result = await postJson<PriceResponse>("/api/ml/suggest-price", {
        productName: draftTitle,
        supplierPrice: cost,
        kitQuantity,
        operatingCost: operating,
        discountPercent,
        categoryId,
        listingType,
        logisticType,
        freeShipping: freeShipping === "true",
        ...(userShipping !== null ? { manualShippingCost: userShipping } : {}),
        ...(weightGrams !== null ? { weightGrams } : {}),
        ...(heightCm !== null ? { heightCm } : {}),
        ...(widthCm !== null ? { widthCm } : {}),
        ...(lengthCm !== null ? { lengthCm } : {}),
      });
      setPrice(result);
      if (result.quote?.freeShipping === true) setFreeShipping("true");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Não foi possível cotar as tarifas.");
    } finally {
      setLoading(null);
    }
  }

  const label = (text: string, value: string, onChange: (v: string) => void, placeholder = "", required = false, inputMode?: "decimal" | "numeric") =>
    <label className="field listing-assistant__field">
      <span>{text}</span>
      <input inputMode={inputMode} value={value} onChange={(event) => { onChange(event.target.value); setPrice(null); }} placeholder={placeholder} required={required} />
    </label>;

  return (
    <div className={preparing ? "listing-assistant" : "listing-assistant listing-assistant--draft"}>
      <header className="listing-assistant__header">
        <h1>Assistente avançado de anúncios</h1>
        {usingQuote && quotation && <p>Referência de compra: {quotation.supplier} · {money(quotation.packageCost)} por pacote entregue.</p>}
        <p>{preparing ? "Confira categoria, preço e envio antes de validar a publicação." : "Comece pelo nome do produto. Estoque e fotos podem ser adicionados depois."}</p>
        <button type="button" className={preparing ? "secondary" : "primary"} aria-expanded={preparing} onClick={() => setPreparing(!preparing)}>
          {preparing ? "Voltar ao rascunho" : "Preparar publicação"}
        </button>
      </header>
      <nav className="listing-assistant__journey" aria-label="Etapas do assistente avançado">
        <a href="#advanced-product"><b>1</b> Produto</a>
        {preparing && <a href="#advanced-cost"><b>2</b> Custos e frete</a>}
        <a href="#advanced-review"><b>{preparing ? "3" : "2"}</b> Seu rascunho</a>
      </nav>
      <div className="listing-assistant__next">
        <div><strong>Próximo passo</strong>
          <p>{!preparing
            ? name.trim().length >= 3 ? "Revise o título, acrescente as fotos e salve quando estiver pronto." : "Informe o nome do produto. Depois você pode salvar mesmo que ainda faltem dados."
            : !categoryId ? "Identifique o produto e confirme a categoria antes de cotar."
              : !price ? "Informe custo, embalagem e frete. Calcule o preço antes de validar."
                : "Confira o lucro e revise ficha, estoque e fotos. Publicar exige confirmação separada."}</p>
        </div>
        <a className="vr-btn vr-btn--ghost" href={!preparing ? (name.trim().length >= 3 ? "#advanced-review" : "#advanced-product") : !categoryId ? "#advanced-product" : !price ? "#advanced-cost" : "#advanced-review"}>
          {!preparing ? name.trim().length >= 3 ? "Ir ao rascunho" : "Ir ao produto" : !categoryId ? "Ir ao produto" : !price ? "Ir aos custos" : "Ir para revisão"}
        </a>
      </div>
      {preparing && <p role="status">{publishingEnabled
        ? "Salve os dados e valide o anúncio. Você confirma o envio no último passo."
        : "Publicação desativada neste ambiente. Você pode preparar, salvar e validar o rascunho."}</p>}
      {preparing && <details><summary>Conexão com o Mercado Livre</summary>
        <p>{sellerModel ? "Modelo da conta identificado." : "Verificação da conta pendente."} {sellerCanWrite === true ? "Escrita autorizada." : sellerCanWrite === false ? "Reconecte a conta para publicar." : "Verificando permissão para publicar."}</p>
      </details>}
      {marketReference !== undefined && referenceOpen && (
        <section className="listing-assistant__origin">
          <details><summary>Revisar ficha da referência {marketReference?.source || initialReference}</summary>
          {marketReference?.facts.length ? <>
            <p>Marque as características que conferiu no seu produto.</p>
            {marketReference.facts.map(f => <label key={f.id} style={{display: "block"}}>
              <input type="checkbox" checked={selectedFacts.includes(f.id)} onChange={e =>
                setSelectedFacts(ids => e.target.checked ? [...ids, f.id] : ids.filter(id => id !== f.id))} /> {f.name}: {f.value}
            </label>)}
            <button type="button" className="secondary" disabled={!selectedFacts.length} onClick={() => {
              const facts = marketReference.facts.filter(f => selectedFacts.includes(f.id));
              setConfirmedFacts(current => [current, ...facts.map(f => f.name + ": " + f.value)].filter(Boolean).join("\n"));
              const manufacturer = facts.find(f => f.id === "BRAND");
              if (manufacturer) setBrand(manufacturer.value);
              if (marketReference.categoryId) {
                setPrice(null);
                setCategoryId(marketReference.categoryId);
                setAttributes(Object.fromEntries(facts.map(f => [f.id, f.value])));
              }
              setAiDraft(null); setReferenceOpen(false);
            }}>Usar características conferidas</button>
          </> : <p>Ficha técnica indisponível. Continue pelo nome e confira os dados na embalagem.</p>}</details>
        </section>
      )}
      {fromExtension && (
        <div className="listing-assistant__origin">
          <div><strong>Produto enviado pela extensão</strong>
          <p>Use a leitura como ponto de partida; confirme marca, variação, quantidade e embalagem. {/^MLB(?:U)?\d{5,}$/.test(initialReference) ? "Referência observada: " + initialReference : ""}</p></div>
        </div>
      )}
      <div className="listing-assistant__layout">
        <div className="listing-assistant__main">
      <section className="panel listing-assistant__section" id="advanced-product" tabIndex={-1}>
        <div className="listing-assistant__section-heading">
          <span className="listing-assistant__step-number" aria-hidden="true">1</span>
          <div><h2>Produto</h2><p>{preparing ? "Busque pelo nome ou EAN; confira se a ficha é do seu produto." : "Use o nome que o comprador procura."}</p></div>
        </div>
        <form onSubmit={event => { if (preparing) void identify(event); else event.preventDefault(); }} className="listing-assistant__form">
          {label(preparing ? "Nome ou EAN do produto" : "Nome do produto", name, (v) => { setName(v); if (usingQuote) { setUsingQuote(false); setPurchaseCost(""); } setAttributes({}); setReferenceOpen(false); setAiDraft(null); setSavedTitle(""); setSavedDescription(""); setRestoredMissingFacts([]); setDiscovery(null); setCategoryId(""); setCategoryName(""); setPrice(null); }, "Ex.: tinta pinta couro Shake Paint 37 ml", true)}
          {preparing && <><details className="listing-assistant__package">
          <summary>Marca e SKU <small>Opcionais</small></summary>
          <div className="listing-assistant__grid">
            {label("Marca confirmada (opcional)", brand, (v) => { setBrand(v); setAiDraft(null); }, "Ex.: Acrilex")}
            {label("SKU interno (opcional)", sku, setSku, "Seu código de estoque")}
          </div></details>
          <button type="submit" className="primary listing-assistant__button" disabled={loading !== null}>
            {loading === "discover" ? "Consultando catálogo e mercado…" : "Identificar produto e categoria"}
          </button></>}
        </form>
        {error && errorStage === "product" && <p role="alert" className="listing-assistant__error">{error}</p>}
        {preparing && discovery && (
          <div className="listing-assistant__discovery" role="status">
            <h3>Resultado da identificação</h3>
            {discovery.notice && <p className="listing-assistant__identity-warning" role="alert">{discovery.notice}</p>}
            {discovery.categoryNotice && <p className="listing-assistant__identity-warning">{discovery.categoryNotice}</p>}
            {discovery.catalogStrategy && (
              <div className="listing-assistant__catalog-decision">
                <strong>Estratégia: catálogo ou anúncio tradicional?</strong>
                <p className="listing-assistant__helper">
                  {discovery.catalogStrategy.recommendation === "CATALOG_REQUIRED"
                    ? "Catálogo obrigatório — anúncio tradicional bloqueado"
                    : discovery.catalogStrategy.recommendation === "COMPARE"
                    ? "Catálogo encontrado — comparar antes de escolher"
                    : "Decisão pendente — não publicar automaticamente no catálogo"}
                </p>
                <p>{discovery.catalogStrategy.reason}</p>
                {discovery.catalogStrategy.productId && <p><strong>Referência:</strong> {discovery.catalogStrategy.productId} · <strong>Oferta observada:</strong> {money(discovery.catalogStrategy.competitionPrice)}</p>}
                <details>
                  <summary>Limitações e cuidados com o catálogo</summary>
                  <ul>{discovery.catalogStrategy.restrictions.map(x => <li key={x}>{x}</li>)}</ul>
                </details>
                <p className="listing-assistant__helper">A publicação por catálogo não é habilitada neste fluxo. Somente a API do Mercado Livre pode confirmar a elegibilidade e a estratégia obrigatória.</p>
              </div>
            )}
            {discovery.identification?.verified && discovery.identification.name && (
              <p className="listing-assistant__identity-success"><strong>Produto encontrado:</strong> {discovery.identification.name}</p>
            )}
            {!discovery.identification?.requiresProductName && <p>Categoria sugerida pelo Mercado Livre. Confirme antes da precificação; isto não certifica o produto.</p>}
            {(discovery.categorySuggestions?.length ?? 0) > 1 && (
              <p className="listing-assistant__helper">
                Selecione a categoria que descreve o produto real. Quando o catálogo traz uma referência, ela aparece identificada. Se houver dúvida, não publique.
              </p>
            )}
            {(discovery.categorySuggestions?.length ?? 0) > 0 && (
              <label className="field listing-assistant__field">
                <span>Escolha a categoria correta</span>
                <select value={manualCategory ? "manual" : categoryId} onChange={(event) => {
                  const id = event.target.value;
                  if (id !== categoryId) setAttributes({});
                  setPrice(null);
                  if (id === "manual") {
                    setManualCategory(true);
                    setCategoryId("");
                    setCategoryName("");
                  } else {
                    const selected = discovery.categorySuggestions?.find((option) => option.categoryId === id);
                    setManualCategory(false);
                    setCategoryId(id);
                    setCategoryName(selected?.categoryName ?? "");
                  }
                }}>
                  <option value="">Selecione</option>
                  {discovery.categorySuggestions?.map((item) => <option key={item.categoryId} value={item.categoryId}>{item.path || item.categoryName} ({item.categoryId})
                    {item.source === "CATALOG" ? " · referência catálogo" : " · sugestão automática"}
                    {item.listingAllowed === false ? " · publicação indisponível" : ""}</option>)}
                  <option value="manual">Informar outro ID</option>
                </select>
              </label>
            )}
            {!discovery.identification?.requiresProductName && <p>Comparáveis encontrados: {discovery.market?.comparableCount ?? "indisponível"}. Mediana de preços observados: <strong>{money(discovery.market?.medianPrice)}</strong>. Comparabilidade e período precisam de validação; isso não representa vendas garantidas.</p>}
            {discovery.dimensions && <p>Foram observadas medidas de referência no catálogo, mas não serão copiadas automaticamente. Confirme o peso e as dimensões da sua embalagem.</p>}
            {manualCategory && label("ID de categoria confirmada", categoryId, (v) => { setAttributes({}); setCategoryId(v); setCategoryName(""); }, "Ex.: MLB1234")}
          </div>
        )}
      </section>
      {preparing && <section className="panel listing-assistant__section" id="advanced-cost" tabIndex={-1}>
        <div className="listing-assistant__section-heading">
          <span className="listing-assistant__step-number" aria-hidden="true">2</span>
          <div><h2>Custos e frete</h2><p>Informe o custo de uma unidade e quantas vão em cada venda.</p></div>
        </div>
        <div className="listing-assistant__grid">
          {label("Custo de compra por unidade (R$)", purchaseCost, setPurchaseCost, "Ex.: 7,50", false, "decimal")}
          {label("Unidades por kit", units, setUnits, "", false, "numeric")}
        </div>
        <details ref={shippingDetails} className="listing-assistant__package listing-assistant__advanced">
          <summary>Envio e embalagem <small>Para cotar</small></summary>
          <p className="listing-assistant__helper">Escolha um envio da sua conta e informe as medidas do pacote fechado. O custo calculado é uma estimativa.</p>
          <div className="listing-assistant__grid">
          <label className="field listing-assistant__field">Modalidade
            <select value={listingType} onChange={e => { setListingType(e.target.value as "CLASSIC" | "PREMIUM"); setPrice(null); }}>
              <option value="CLASSIC">Clássico</option>
              <option value="PREMIUM">Premium</option>
            </select>
          </label>
          <label className="field listing-assistant__field">Sua logística
            <select value={logisticType} disabled={!shippingPreferences?.verified} onChange={(e) => { setLogisticType(e.target.value); setPrice(null); }}>
              <option value="">Aguardando confirmação da conta</option>
              {shippingPreferences?.choices.map(option =>
                <option key={option.type} value={option.type}>{option.label}</option>
              )}
            </select>
          </label>
          <label className="field listing-assistant__field">O anúncio oferece frete grátis?
            <select value={freeShipping} onChange={(e) => { setFreeShipping(e.target.value as "" | "true" | "false"); setPrice(null); }}>
              <option value="">Escolha para cotar</option>
              <option value="true">Sim</option>
              <option value="false">Não</option>
            </select>
          </label>
          </div>
          <p className="listing-assistant__helper" role="status">
            {shippingError || shippingPreferences?.notice || "Consultando as modalidades habilitadas do vendedor…"}
          </p>
          <details ref={costOptionsDetails} className="listing-assistant__package listing-assistant__package--options">
          <summary>Desconto, custos extras e frete manual <small>Opcionais</small></summary>
          <div className="listing-assistant__grid">
            {label("Desconto do fornecedor (%)", discount, setDiscount, "", false, "decimal")}
            {label("Custo operacional por venda (R$)", operatingCost, setOperatingCost, "Informe inclusive 0", false, "decimal")}
          </div>
          <label className="field listing-assistant__field">
            Frete do vendedor conferido (R$) — opcional
            <input inputMode="decimal" value={manualShippingCost} placeholder="Se a API negar a cotação, ex.: 12,95"
              onChange={e => { setManualShippingCost(e.target.value); setPrice(null); }} />
          </label>
          <p className="listing-assistant__helper">
            Deixe vazio para cotar automaticamente pela API. Se preencher, o Radar gera apenas
            um cenário manual de lucro; esse valor não é uma tarifa oficial.
          </p></details>
          <h3 className="listing-assistant__subheading">Medidas da embalagem para frete</h3>
          {dimensionEvidence && <p className="listing-assistant__identity-warning" role="status">
            {dimensionEvidence.source === "AI_ESTIMATE"
              ? "Peso e dimensões sugeridos pela IA, sem medição ou confirmação do fabricante."
              : `Medidas pré-preenchidas a partir de ${dimensionEvidence.sampleSize} anúncio(s) semelhante(s).`}
            {" "}Confiança {dimensionEvidence.confidence === "HIGH" ? "alta" :
              dimensionEvidence.confidence === "MEDIUM" ? "média" : "baixa"}.
            São estimativas para simulação; confirme peso e embalagem reais antes de publicar.
          </p>}
          {estimateStatus && <p className="listing-assistant__helper" role="status">{estimateStatus}</p>}
          <div className="listing-assistant__grid">
            {label("Peso embalado (g) — confirme", weight, v => {
              setWeight(v); setDimensionEvidence(null);
            }, "", false, "decimal")}
            {label("Altura em cm", height, v => {
              setHeight(v); setDimensionEvidence(null);
            }, "", false, "decimal")}
            {label("Largura em cm", width, v => {
              setWidth(v); setDimensionEvidence(null);
            }, "", false, "decimal")}
            {label("Comprimento em cm", length, v => {
              setLength(v); setDimensionEvidence(null);
            }, "", false, "decimal")}
          </div>
        </details>
        <button type="button" onClick={simulatePrice} className="primary listing-assistant__button" disabled={loading !== null || !categoryId}>
          {loading === "price" ? "Cotando tarifas e frete…" : "Calcular preço e lucro"}
        </button>
        {!categoryId && <p className="listing-assistant__helper">Identifique o produto na primeira etapa para liberar a cotação.</p>}
        {error && errorStage === "cost" && <p role="alert" className="listing-assistant__error">{error}</p>}
        {preparing && price?.analysis && (
          <div className="listing-assistant__finance">
            <div className="listing-assistant__finance-head">
              <div><span>Preço sugerido</span><strong>{money(price.suggestedPrice)}</strong></div>
              <div><span>Lucro estimado</span><strong>{money(price.analysis.profit)}</strong></div>
              <div><span>Margem</span><strong>{price.analysis.marginPercent.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}%</strong></div>
              <div><span>ROI</span><strong>{price.analysis.roiPercent.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}%</strong></div>
            </div>
            {price.quote?.mandatoryFreeShippingApplied && (
              <p className="listing-assistant__identity-warning">A cotação aplicou frete grátis para este preço, conforme a regra do Mercado Livre.</p>
            )}
            <details className="listing-assistant__package listing-assistant__package--options">
              <summary>Ver taxas, frete e comparação</summary>
            <p>Mercadoria {money(price.analysis.purchaseCost)} · Tarifa total ML {money(price.quote?.saleFeeAmount)} (inclui tarifa fixa {money(price.quote?.fixedFee)}) · Frete {money(price.quote?.shippingCost)} · Imposto {money(price.analysis.taxAmount)} · Operação {money(price.analysis.operatingCost)}.</p>
            <p>Cotação estimada para {price.quote?.logisticType || "logística informada"}, frete grátis {price.quote?.freeShipping ? "sim" : "não"}. O valor efetivo depende da venda e das regras da sua conta.</p>
            {price.comparison ? (
              <div className="listing-assistant__compare">
                <strong>Clássico × Premium, mesmo preço {money(price.comparison.price)}</strong>
                {[price.comparison.selected, price.comparison.alternative].map(x => (
                  <p key={x.listingType}>
                    <b>{x.listingType === "CLASSIC" ? "Clássico" : "Premium"}:</b>
                    {" "}tarifa {money(x.saleFeeAmount)} · frete {money(x.shippingCost)} ·
                    lucro {money(x.profit)}
                  </p>
                ))}
                <small>{price.comparison.observation}</small>
              </div>
            ) : <p className="listing-assistant__helper">A comparação entre modalidades não ficou disponível na API; não foi estimada.</p>}
            <p className="listing-assistant__helper">
              {price.quote?.shippingSource === "USER_VERIFIED_MANUAL"
                ? "Cenário com frete informado manualmente; não equivale a tarifa confirmada do Mercado Livre."
                : "Tarifa: API de listing prices. Frete: cotação estimada por vendedor; custo efetivo só após a venda."}
            </p>
            </details>
          </div>
        )}
        {price?.analysis && <a className="vr-btn vr-btn--ghost listing-assistant__button" href="#advanced-review">Continuar para revisão</a>}
      </section>}
        </div>
        <aside className="listing-assistant__aside" aria-label="Revisão do anúncio">
      <section className="panel listing-assistant__section" id="advanced-review" tabIndex={-1}>
        <div className="listing-assistant__section-heading">
          <span className="listing-assistant__step-number" aria-hidden="true">{preparing ? "3" : "2"}</span>
          <div><h2>Seu rascunho</h2><p>{preparing ? "Confira os dados e salve antes de validar. Validar não publica." : "Salve o que já preencheu e retome quando quiser. Nada é publicado aqui."}</p></div>
        </div>
        {error && errorStage === "copy" && <p role="alert" className="listing-assistant__error">{error}</p>}
        {preparing && <details><summary>Gerar título e descrição com IA</summary>
        <label className="field listing-assistant__field">
          <span>Características confirmadas do produto (opcional)</span>
          <textarea
            maxLength={1500}
            value={confirmedFacts}
            onChange={(e) => { setConfirmedFacts(e.target.value); setAiDraft(null); }}
            placeholder="Ex.: embalagem original com 37 ml, cor preta, produto novo. Informe somente fatos verificados."
          />
        </label>

        <div className="listing-assistant__ai-status" role="status">
          <span className={"listing-assistant__status-dot" + (aiConfig?.configured ? " is-ready" : "")} aria-hidden="true" />
          <span>{aiConfig?.message ?? "Verificando Gemini no servidor…"}</span>
        </div>
        <details className="listing-assistant__package listing-assistant__package--options">
        <summary>Diagnóstico da IA</summary>
        <button type="button" className="secondary listing-assistant__button" onClick={testGemini} disabled={!aiConfig?.configured || aiTesting}>
          {aiTesting ? "Testando conexão…" : "Testar conexão Gemini"}
        </button>
        {aiTestStatus && <p className="listing-assistant__helper" role="status">{aiTestStatus}</p>}
        </details>
        <button type="button" className="primary listing-assistant__button" disabled={aiLoading || loading !== null || effectiveName.trim().length < 3 || unresolvedBarcode || !aiConfig?.configured} onClick={generateAiDraft}>
          {aiLoading ? "Gerando título e descrição…" : "Gerar título e descrição com Gemini"}
        </button>
        <div className="listing-assistant__draft">
          {unresolvedBarcode && <p className="listing-assistant__identity-warning">Antes da IA, confirme o nome do produto. Código de barras e categoria não bastam para descrever o item.</p>}
          <span className="listing-assistant__preview-label">Título para revisão</span>
          <div className="listing-assistant__preview-title">{aiDraft?.title || savedTitle || draftTitle || "Aguardando produto"}</div>
        {aiDraft && (
          <div className="listing-assistant__stack">
            <span className="listing-assistant__preview-label">Descrição sugerida pela IA</span>
            <div className="listing-assistant__copy">{aiDraft.description}</div>
            {aiDraft.missingFacts.length > 0 && <p className="listing-assistant__facts"><strong>Informações a confirmar:</strong> {aiDraft.missingFacts.join("; ")}</p>}
            <p className="listing-assistant__note">{aiDraft.verifiedSource ? `Conteúdo baseado em ${aiDraft.verifiedFactsCount ?? 0} atributos consultados no catálogo do Mercado Livre e dados informados. Revise antes de usar.` : "Nenhuma ficha técnica verificada foi encontrada. O texto contém apenas informações fornecidas e precisa de revisão."} Nenhuma imagem é gerada nem anúncio publicado.</p>
          </div>
        )}
        </div></details>}
        {preparing && <div className="listing-assistant__meta">
          <div><span>Categoria</span><strong>{categoryName || categoryId || "Aguardando identificação"}</strong></div>
          <div><span>SKU</span><strong>{sku.trim() || "Não informado"}</strong></div>
          <div><span>Preço sugerido</span><strong>{money(price?.suggestedPrice)}</strong></div>
        </div>}
        <ListingDraftManager
          initialDraftId={initialDraftId}
          onDraftSelected={setCatalogDraftId}
          publishingEnabled={publishingEnabled}
          preparing={preparing}
          onPrepare={() => { setPreparing(true); window.scrollTo(0, 0); }}
          setAttributes={setAttributes}
          data={{
            name: effectiveName,
            barcode: /^\d{8,14}$/.test(name.trim()) ? name.trim() : null,
            brand, sku, categoryId, categoryName,
            catalogProductId: discovery?.identification?.catalogProductId ?? null,
            publicationChannel: "TRADITIONAL",
            catalogExactMatchConfirmed: false,
            title: aiDraft?.title || savedTitle || draftTitle,
            description: aiDraft?.description || savedDescription || "",
            confirmedFacts,
            missingFacts: aiDraft?.missingFacts ?? restoredMissingFacts,
            factsReviewed: false,
            packageMeasurementsConfirmed: false,
            imageUrls: [], stock: 0, attributes,
            costPerUnit: positiveNumber(purchaseCost),
            kitQuantity: Number(units) || 1,
            discountPercent: nonnegativeNumber(discount) ?? 0,
            operatingCost: nonnegativeNumber(operatingCost) ?? 0,
            listingType, logisticType,
            freeShipping: freeShipping === "" ? null : freeShipping === "true",
            weightGrams: positiveNumber(weight),
            heightCm: positiveNumber(height),
            widthCm: positiveNumber(width),
            lengthCm: positiveNumber(length),
            suggestedPrice: price?.suggestedPrice ?? null,
            profit: price?.analysis?.profit ?? null,
            marginPercent: price?.analysis?.marginPercent ?? null,
          } satisfies DraftValues}
          onRestore={data => {
            setReferenceOpen(false);
            setUsingQuote(false);
            setName(data.name);
            setBrand(data.brand);
            setSku(data.sku);
            setCategoryId(data.categoryId);
            setCategoryName(data.categoryName);
            setConfirmedFacts(data.confirmedFacts);
            setPurchaseCost(data.costPerUnit == null ? "" : String(data.costPerUnit));
            setUnits(String(data.kitQuantity));
            setDiscount(String(data.discountPercent));
            setOperatingCost(String(data.operatingCost));
            identificationSerial.current += 1;
            setEstimateStatus("");
            setDimensionEvidence(null);
            setWeight(data.weightGrams == null ? "" : String(data.weightGrams));
            setHeight(data.heightCm == null ? "" : String(data.heightCm));
            setWidth(data.widthCm == null ? "" : String(data.widthCm));
            setLength(data.lengthCm == null ? "" : String(data.lengthCm));
            setListingType(data.listingType);
            setLogisticType(data.logisticType);
            setFreeShipping(data.freeShipping === null ? "" : data.freeShipping ? "true" : "false");
            setDiscovery({ identification: {
              name: data.name, categoryId: data.categoryId,
              categoryName: data.categoryName, catalogProductId: data.catalogProductId,
              source: "SAVED", verified: Boolean(data.catalogProductId),
            }});
            setPrice(null);
            setAiDraft(null);
            setSavedTitle(data.title);
            setSavedDescription(data.description);
            setRestoredMissingFacts(data.missingFacts);
            setError("");
          }}
        />
      </section>
        </aside>
      </div>
      <nav className="wiz-pathways" aria-label="Caminhos para criar anúncio">
        <a href="/assistente-anuncios"><strong>Começar um anúncio próprio</strong><small>Abre o assistente simples para outro anúncio.</small></a>
        <a href={catalogReviewHref({ ...catalogContext, modo: "completo", rascunho: catalogDraftId, produto: name.trim() || initialName })}>
          <strong>Encontrar produto no catálogo</strong><small>Consulte a ficha. Publicação no catálogo pelo Radar ainda indisponível.</small>
        </a>
      </nav>
      <p className="listing-assistant__helper">Antes de abrir o catálogo, salve o rascunho para manter o preenchimento.</p>
    </div>
  );
}
