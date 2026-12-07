"use client";

import Link from "next/link";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { MarketSignals } from "./market-signals";
import { manualSearchLinks, type SupplierCandidate } from "@/lib/sourcing/search";
import { extractIdentity } from "@/lib/sourcing/identity";
import type { ListingInsights } from "@/lib/marketplaces/types";
import {
  api,
  brl,
  dateBr,
  parseNumber,
  pct,
  KIND_LABEL,
  REFERENCE_LABEL,
  SOURCE_LABEL,
  STATUS_LABEL,
} from "./format";

type Criterion = { key: string; label: string; importance: string; state: "OK" | "PENDENTE" | "FALHA"; detail: string };
type Supplier = {
  id: string;
  name: string;
  kind: string;
  cnpj: string | null;
  website: string | null;
  phone: string | null;
  email: string | null;
  city: string | null;
  state: string | null;
  sellsToCpf: boolean | null;
  requiresCnpj: boolean | null;
  issuesInvoice: boolean | null;
  servesSmall: boolean | null;
  minOrderValue: number | null;
  minOrderUnits: number | null;
  leadTimeDays: number | null;
  reputationNote: string | null;
  paymentTerms: string | null;
  origin: string;
  originUrl: string | null;
  cnpjCheck: { status: string; statusLabel: string | null; legalName: string | null; mainActivity: string | null; size: string | null; checkedAt: string } | null;
  qualification: { level: string; label: string; confirmed: number; total: number; criteria: Criterion[]; nextAsk: string | null };
};
type Viability = {
  quoteId: string;
  supplierName: string;
  source: string;
  status: string;
  missing: string[];
  purchasePending: string[];
  freightPending: boolean;
  incompatible: boolean;
  order: { minimumUnits: number; units: number; sellableListings: number; goodsCost: number; extraCosts: number; capital: number; limitedBy: string };
  landedUnitCost: number;
  perSale: null | {
    salePrice: number; saleFeeAmount: number; shippingCost: number; purchaseCost: number; operatingCost: number;
    taxAmount: number; profit: number; marginPercent: number; roiPercent: number; verdict: string; breakEvenPrice: number;
  };
  maxUnitCostForTarget: number | null;
  plan: { salesToRecoverCapital: number | null; profitIfAllSold: number | null; monthsOfStock: number | null };
  risks: Array<{ level: string; text: string }>;
};
type Quote = {
  id: string; supplierId: string; unitPrice: number; unitsPerPack: number; minUnits: number | null;
  freightCost: number | null; otherCosts: number | null; exactMatch: boolean | null; source: string;
  evidenceUrl: string | null; quotedAt: string; validUntil: string | null; notes: string | null; viability: Viability;
};
type AiContact = { value: string; verified: boolean } | null;
type Candidate = SupplierCandidate & {
  origin?: "IA"; sources?: Array<{ title: string; url: string }>;
  phone?: AiContact; email?: AiContact; cnpj?: AiContact; city?: string | null; state?: string | null;
  sellsToCpf?: boolean | null; minimumOrder?: string | null;
};
type AiResearch = {
  status: string; message: string | null; model: string | null; webQueries: string[];
  searchEntryPointHtml: string | null; sources: Array<{ title: string; url: string }>; rejected: number;
};
type SearchOutcome = {
  previousQuotes?: Array<{id:string; name:string; unitPrice:number; at:string; study:string; validUntil:string|null}>;
  status: string; message: string | null; candidates: Candidate[]; discarded: number;
  queries: Array<{ intent: string; query: string }>; manualLinks: Array<{ label: string; url: string }>; searchedAt: string;
  ai?: AiResearch | null;
};
type View = {
  opportunity: {
    id: string; title: string; mlItemId: string | null; permalink: string | null; brand: string | null; model: string | null;
    gtin: string | null; packQuantity: number | null; referencePrice: number | null; referenceSource: string | null;
    referenceAt: string | null; listingType: string; commissionPercent: number | null; fixedFee: number | null;
    shippingCost: number | null; taxPercent: number | null; operatingCost: number | null; budget: number | null;
    monthlyDemand: number | null; status: string; notes: string | null;
    identity: { facts?: Array<{ label: string; value: string; source: string }>; sourceNotes?: string[]; gtinValid?: boolean | null } | null;
    searchSnapshot: SearchOutcome | null;
    marketInsights: ListingInsights | null;
    marketInsightsAt: string | null;
  };
  purchaseLimit: { perListing: number | null; missing: string[] };
  sale: { targetMarginPercent: number; taxPercent: number | null; operatingCost: number | null };
  suppliers: Supplier[];
  quotes: Quote[];
  best: Viability | null;
  nextAction: { title: string; detail: string; tab: Tab };
};
type Tab = "mercado" | "fornecedores" | "margem" | "plano";

const TABS: Array<[Tab, string]> = [
  ["fornecedores", "Fornecedores"],
  ["mercado", "Custos da venda"],
  ["margem", "Comparar cotações"],
  ["plano", "Decisão"],
];

function stepDone(view: View, tab: Tab) {
  if (tab === "mercado") return view.purchaseLimit.missing.length === 0;
  if (tab === "fornecedores") return view.suppliers.length > 0;
  if (tab === "margem") return view.quotes.some(({ viability }) => viability.status === "CALCULADO" && viability.purchasePending.length === 0 && viability.perSale != null);
  return ["VIAVEL", "COMPRANDO", "DESCARTADA"].includes(view.opportunity.status);
}

export function SourcingWorkspace({ id }: { id: string }) {
  const [view, setView] = useState<View | null>(null);
  const [tab, setTab] = useState<Tab>("mercado");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const load = useCallback(async () => {
    try {
      const body = await api<View>(`/api/sourcing/opportunities/${id}`);
      setView(body);
      return body;
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Falha ao carregar.");
      return null;
    }
  }, [id]);

  useEffect(() => {
    void load().then((body) => {
      if (body) setTab(new URLSearchParams(location.search).has("buscar") ? "fornecedores" : body.nextAction.tab);
    });
  }, [load]);

  async function patch(data: Record<string, unknown>, message = "Salvo.") {
    setError("");
    try {
      setView(await api<View>(`/api/sourcing/opportunities/${id}`, { method: "PATCH", body: JSON.stringify(data) }));
      setNotice(message);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Falha ao salvar.");
    }
  }

  if (!view)
    return (
      <div className="vr">
        {error ? <p className="vr-alert" role="alert">{error}</p> : <p className="vr-muted">Carregando…</p>}
      </div>
    );

  const o = view.opportunity;
  return (
    <div className="vr vr-workspace-clean">
      <nav className="vr-crumbs"><Link href="/onde-comprar">Onde comprar</Link></nav>
      <header className="vr-product vr-study-header">
        <div>
          <h1>{o.title}</h1>
          <p className="vr-muted">{[o.brand, o.model && `modelo ${o.model}`, o.packQuantity && `${o.packQuantity} un. por anúncio`].filter(Boolean).join(" · ") || "Marca e modelo não informados"}</p>
        </div>
        <span className={`vr-status vr-status--${o.status.toLowerCase()}`}>{STATUS_LABEL[o.status] ?? o.status}</span>
      </header>

      <section className="vr-study-summary" aria-label="Resumo do estudo">
        <dl className="vr-summary-metrics">
          <div><dt>Preço de venda</dt><dd>{brl(o.referencePrice)}</dd></div>
          <div><dt>Orçamento para o lote</dt><dd>{brl(o.budget)}</dd></div>
          <div><dt>Meta de margem</dt><dd>{pct(view.sale.targetMarginPercent)}</dd></div>
          <div><dt>Limite de compra por pacote</dt><dd>{view.purchaseLimit.perListing == null ? "A calcular" : brl(view.purchaseLimit.perListing)}</dd></div>
        </dl>
        {view.best && (
          <div className="vr-summary-quote">
            <div><small>{view.best.status === "CALCULADO" && !view.best.purchasePending.length ? "Cotação em destaque" : "Cotação preliminar"}</small><strong>{view.best.supplierName}</strong></div>
            <div><small>Margem estimada</small><strong>{view.best.perSale ? pct(view.best.perSale.marginPercent) : "A calcular"}</strong></div>
            <div><small>Investimento simulado{view.best.freightPending ? " (sem frete)" : ""}</small><strong>{brl(view.best.order.capital)}</strong></div>
          </div>
        )}
        <aside className="vr-summary-action" aria-label="Próximo passo">
          <div><small>Próximo passo</small><strong>{view.nextAction.title}</strong><p>{view.nextAction.detail}</p></div>
          {tab !== view.nextAction.tab && <button className="vr-btn vr-btn--small" onClick={() => setTab(view.nextAction.tab)}>Ir para {TABS.find(([key]) => key === view.nextAction.tab)?.[1]}</button>}
        </aside>
      </section>

      <nav className="vr-study-tabs" aria-label="Etapas do estudo">
        <div className="vr-tabs" role="tablist" aria-label="Etapas">
          {TABS.map(([key, label]) => (
            <button key={key} type="button" role="tab" aria-selected={tab === key} onClick={() => setTab(key)}>
              {label}{stepDone(view, key) && <span className="vr-tab-done" aria-label="Concluído">✓</span>}
            </button>
          ))}
        </div>
      </nav>

      {error && <p className="vr-alert" role="alert">{error}</p>}
      {notice && !error && <p className="vr-notice" role="status">{notice}</p>}

      {tab === "mercado" && (
        <MarketTab
          view={view}
          onSave={patch}
          onSignals={async (message) => {
            await load();
            setNotice(message);
          }}
          setError={setError}
        />
      )}
      {tab === "fornecedores" && (
        <SuppliersTab view={view} reload={load} setError={setError} setNotice={setNotice} setView={setView} onMarket={() => setTab("mercado")} />
      )}
      {tab === "margem" && <MarginTab view={view} onMarket={() => setTab("mercado")} onSuppliers={() => setTab("fornecedores")} />}
      {tab === "plano" && <PlanTab view={view} onSave={patch} />}
    </div>
  );
}

function numField(form: FormData, name: string) {
  return parseNumber(String(form.get(name) ?? ""));
}

function MarketTab({
  view, onSave, onSignals, setError,
}: {
  view: View;
  onSave: (data: Record<string, unknown>, message?: string) => void;
  onSignals: (message: string) => Promise<unknown>;
  setError: (value: string) => void;
}) {
  const o = view.opportunity;
  const facts = o.identity?.facts ?? [];
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const price = numField(form, "referencePrice");
    onSave(
      {
        title: String(form.get("title") ?? "").trim(),
        brand: String(form.get("brand") ?? "").trim() || null,
        model: String(form.get("model") ?? "").trim() || null,
        gtin: String(form.get("gtin") ?? "").replace(/\D/g, "") || null,
        packQuantity: numField(form, "packQuantity"),
        ...(price !== o.referencePrice ? { referencePrice: price, referenceSource: price == null ? null : "MANUAL" } : {}),
        listingType: form.get("listingType"),
        commissionPercent: numField(form, "commissionPercent"),
        fixedFee: numField(form, "fixedFee"),
        shippingCost: numField(form, "shippingCost"),
        taxPercent: numField(form, "taxPercent"),
        operatingCost: numField(form, "operatingCost"),
        monthlyDemand: numField(form, "monthlyDemand"),
      },
      "Dados de mercado salvos.",
    );
  }
  return (
    <section className="vr-panel">
      <div className="vr-grid-2">
        <div className="vr-card">
          <h2>O que a fonte informa</h2>
          {facts.length ? (
            <dl className="vr-facts">
              {facts.map((fact) => (
                <div key={fact.label}>
                  <dt>{fact.label}</dt>
                  <dd>{fact.value} <small>{fact.source === "ATRIBUTO" ? "atributo do anúncio" : "lido do título"}</small></dd>
                </div>
              ))}
            </dl>
          ) : (
            <p className="vr-muted">Sem atributos do anúncio. Preencha marca e modelo se souber: eles guiam a busca de fornecedores.</p>
          )}
          {o.identity?.gtinValid === false && <p className="vr-warn">O GTIN informado não passa no dígito verificador.</p>}
          {(o.identity?.sourceNotes ?? []).map((note) => <p key={note} className="vr-warn">{note}</p>)}
          {o.permalink && <p><a href={o.permalink} target="_blank" rel="noopener noreferrer">Abrir anúncio ↗</a></p>}
        </div>
        <form className="vr-card vr-form" onSubmit={submit}>
          <h2>Venda no Mercado Livre</h2>
          <label>Produto<input name="title" required minLength={2} maxLength={200} defaultValue={o.title} /></label>
          <div className="vr-form--row">
            <label>Marca<input name="brand" defaultValue={o.brand ?? ""} /></label>
            <label>Modelo<input name="model" defaultValue={o.model ?? ""} /></label>
          </div>
          <div className="vr-form--row">
            <label>GTIN/EAN<input name="gtin" defaultValue={o.gtin ?? ""} inputMode="numeric" /></label>
            <label>Unidades por anúncio<input name="packQuantity" defaultValue={o.packQuantity ?? ""} inputMode="numeric" /></label>
          </div>
          <div className="vr-form--row">
            <label>Preço de venda (R$)<input name="referencePrice" defaultValue={o.referencePrice ?? ""} inputMode="decimal" /></label>
            <label>Tipo de anúncio
              <select name="listingType" defaultValue={o.listingType}>
                <option value="CLASSIC">Clássico</option>
                <option value="PREMIUM">Premium</option>
              </select>
            </label>
          </div>
          <div className="vr-form--row">
            <label>Comissão (%)<input name="commissionPercent" defaultValue={o.commissionPercent ?? ""} inputMode="decimal" /></label>
            <label>Tarifa fixa (R$)<input name="fixedFee" defaultValue={o.fixedFee ?? ""} inputMode="decimal" /></label>
          </div>
          <div className="vr-form--row">
            <label>Custo de envio do vendedor (R$)<input name="shippingCost" defaultValue={o.shippingCost ?? ""} placeholder="A confirmar" inputMode="decimal" /></label>
            <label>Imposto (%)<input name="taxPercent" defaultValue={o.taxPercent ?? ""} placeholder={view.sale.taxPercent != null ? `padrão ${view.sale.taxPercent}%` : "não informado"} inputMode="decimal" /></label>
          </div>
          <label>Custo operacional por venda (R$)<input name="operatingCost" defaultValue={o.operatingCost ?? ""} placeholder={view.sale.operatingCost == null ? "A confirmar" : brl(view.sale.operatingCost)} inputMode="decimal" /></label>
          <label>Vendas por mês observadas (opcional)<input name="monthlyDemand" defaultValue={o.monthlyDemand ?? ""} inputMode="numeric" /></label>
          <p className="vr-hint">Informe zero apenas quando souber que o envio não tem custo para você. O frete que o comprador vê é outro valor.</p>
          <button className="vr-btn">Salvar</button>
        </form>
      </div>
      <MarketSignals
        opportunityId={o.id}
        mlItemId={o.mlItemId}
        permalink={o.permalink}
        packQuantity={o.packQuantity}
        insights={o.marketInsights}
        insightsAt={o.marketInsightsAt}
        onChanged={onSignals}
        setError={setError}
      />
    </section>
  );
}

function SuppliersTab({
  view, reload, setError, setNotice, setView, onMarket,
}: {
  view: View;
  reload: () => Promise<View | null>;
  setError: (value: string) => void;
  setNotice: (value: string) => void;
  setView: (value: View) => void;
  onMarket: () => void;
}) {
  const o = view.opportunity;
  const [search, setSearch] = useState<SearchOutcome | null>(o.searchSnapshot);
  const [busy, setBusy] = useState("");
  const [deleting, setDeleting] = useState<string | null>(null);
  const [adding, setAdding] = useState<Partial<Supplier> | null>(null);
  const [quoting, setQuoting] = useState<string | null>(null);
  const [editingQuote, setEditingQuote] = useState<Quote | null>(null);
  const [priceByPack, setPriceByPack] = useState(true);
  const [directory, setDirectory] = useState<Array<{ id: string; name: string }> | null>(null);
  const [quoteQuantity, setQuoteQuantity] = useState("");
  const [quoteZip, setQuoteZip] = useState("");
  const [buyerProfile, setBuyerProfile] = useState("");
  const [copyError, setCopyError] = useState("");
  const [candidateKind, setCandidateKind] = useState("TODOS");
  const [productEvidenceOnly, setProductEvidenceOnly] = useState(false);

  const runSearch = useCallback(async () => {
    setBusy("search");
    setError("");
    try {
      const body = await api<{ search: SearchOutcome }>(`/api/sourcing/opportunities/${o.id}/search`, { method: "POST" });
      setSearch((previous) => previous?.candidates.length && !body.search.candidates.length && body.search.status !== "OK"
        ? { ...previous, previousQuotes: body.search.previousQuotes, message: body.search.message }
        : body.search);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Falha na busca.");
    } finally {
      setBusy("");
    }
  }, [o.id, setError]);

  useEffect(() => {
    const url = new URL(location.href);
    if (!url.searchParams.has("buscar")) return;
    url.searchParams.delete("buscar");
    history.replaceState(null, "", url);
    if (!o.searchSnapshot?.candidates.length) void runSearch();
  }, [o.searchSnapshot, runSearch]);

  async function findSavedSuppliers() {
    setBusy("directory");
    setError("");
    try {
      const result = await api<{ suppliers: Array<{ id: string; name: string }> }>("/api/sourcing/suppliers");
      setDirectory(result.suppliers);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Falha ao carregar fornecedores salvos.");
    } finally {
      setBusy("");
    }
  }

  async function linkSavedSupplier(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const supplierId = new FormData(event.currentTarget).get("supplierId");
    if (!supplierId) return;
    setBusy("link");
    setError("");
    try {
      await api("/api/sourcing/suppliers", { method: "POST", body: JSON.stringify({ supplierId, opportunityId: o.id }) });
      await reload();
      setDirectory(null);
      setNotice("Fornecedor vinculado a este produto.");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Falha ao vincular fornecedor.");
    } finally {
      setBusy("");
    }
  }

  async function copyQuoteRequest(supplier: Supplier) {
    const product = [...new Set([o.title, o.brand, o.model].filter(Boolean))].join(" · ");
    const quantity = quoteQuantity.trim() || (o.packQuantity ? String(o.packQuantity) : "");
    const cep = quoteZip.replace(/\D/g, "");
    if (cep && cep.length !== 8) {
      setError("Informe os oito dígitos do CEP para incluir a entrega na cotação.");
      return;
    }
    setError("");
    const shipping = cep ? ` para o CEP ${cep.slice(0, 5)}-${cep.slice(5)}` : "";
    const profile = buyerProfile ? ` A compra será por ${buyerProfile}.` : "";
    const message = `Olá, ${supplier.name}! Gostaria de cotar ${product}${quantity ? ` — ${quantity} unidades` : ""}.${profile} Vocês podem informar preço e quantidade por embalagem, pedido mínimo, frete${shipping}, prazo de envio, emissão de nota fiscal, formas de pagamento e validade da proposta?`;
    setCopyError("");
    try {
      await navigator.clipboard.writeText(message);
      setNotice("Pedido de cotação copiado. Cole no WhatsApp ou e-mail do fornecedor.");
    } catch {
      setCopyError(message);
    }
  }

  async function saveSupplier(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const tri = (name: string) => {
      const value = String(form.get(name) ?? "");
      return value === "sim" ? true : value === "nao" ? false : null;
    };
    const text = (name: string) => String(form.get(name) ?? "").trim() || null;
    setBusy("supplier");
    setError("");
    try {
      const payload = {
        name: text("name"),
        kind: form.get("kind"),
        cnpj: text("cnpj"),
        website: text("website"),
        phone: text("phone"),
        email: text("email"),
        city: text("city"),
        state: text("state"),
        sellsToCpf: tri("sellsToCpf"),
        requiresCnpj: tri("requiresCnpj"),
        issuesInvoice: tri("issuesInvoice"),
        minOrderUnits: numField(form, "minOrderUnits"),
        minOrderValue: numField(form, "minOrderValue"),
        leadTimeDays: numField(form, "leadTimeDays"),
        reputationNote: text("reputationNote"),
        paymentTerms: text("paymentTerms"),
        origin: adding?.origin ?? "MANUAL",
        originUrl: adding?.originUrl ?? null,
      };
      if (adding?.id) {
        await api(`/api/sourcing/suppliers/${adding.id}`, { method: "PATCH", body: JSON.stringify(payload) });
      } else {
        await api("/api/sourcing/suppliers", { method: "POST", body: JSON.stringify({ ...payload, opportunityId: o.id }) });
      }
      setAdding(null);
      setNotice("Fornecedor salvo.");
      await reload();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Falha ao salvar fornecedor.");
    } finally {
      setBusy("");
    }
  }

  async function removeSupplier(supplier: Supplier) {
    setBusy(`del-${supplier.id}`);
    setError("");
    try {
      await api(`/api/sourcing/suppliers/${supplier.id}`, { method: "DELETE" });
      setDeleting(null);
      setNotice(`Fornecedor ${supplier.name} excluído.`);
      await reload();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Falha ao excluir.");
    } finally {
      setBusy("");
    }
  }

  async function verifyCnpj(supplier: Supplier) {
    setBusy(`cnpj-${supplier.id}`);
    setError("");
    try {
      await api(`/api/sourcing/suppliers/${supplier.id}/cnpj`, { method: "POST" });
      setNotice("Situação cadastral consultada na base pública da Receita.");
      await reload();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Falha na consulta.");
    } finally {
      setBusy("");
    }
  }

  async function saveQuote(event: FormEvent<HTMLFormElement>, supplierId: string) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const match = String(form.get("exactMatch") ?? "");
    const unitsPerPack = numField(form, "unitsPerPack") ?? 1;
    const price = numField(form, "quotePrice");
    const unitPrice = price == null ? null : Math.round(price / (priceByPack ? unitsPerPack : 1) * 100000000) / 100000000;
    if (!unitPrice || unitPrice < 0.00000001 || !Number.isInteger(unitsPerPack) || unitsPerPack < 1) {
      setError("Confira o preço e informe uma quantidade inteira de peças por embalagem.");
      return;
    }
    const validity = String(form.get("validUntil") ?? "");
    setBusy("quote");
    setError("");
    try {
      const body = await api<View>(editingQuote ? `/api/sourcing/quotes/${editingQuote.id}` : "/api/sourcing/quotes", {
        method: editingQuote ? "PATCH" : "POST",
        body: JSON.stringify({
          opportunityId: o.id,
          supplierId,
          unitPrice,
          unitsPerPack,
          validUntil: validity ? new Date(`${validity}T23:59:59-03:00`).toISOString() : null,
          minUnits: numField(form, "minUnits"),
          freightCost: numField(form, "freightCost"),
          otherCosts: numField(form, "otherCosts"),
          exactMatch: match === "sim" ? true : match === "nao" ? false : null,
          source: form.get("source"),
          evidenceUrl: String(form.get("evidenceUrl") ?? "").trim() || null,
          notes: String(form.get("notes") ?? "").trim() || null,
        }),
      });
      setView(body);
      setQuoting(null);
      setEditingQuote(null);
      setNotice(editingQuote ? "Cotação atualizada." : "Cotação registrada.");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Falha ao salvar cotação.");
    } finally {
      setBusy("");
    }
  }

  async function removeQuote(quoteId: string) {
    setError("");
    try {
      setView(await api<View>(`/api/sourcing/quotes/${quoteId}`, { method: "DELETE" }));
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Falha ao remover.");
    }
  }

  const known = new Set(view.suppliers.flatMap((supplier) => [supplier.originUrl, supplier.website]).filter(Boolean));

  const manualLinks = search?.manualLinks ?? manualSearchLinks({
    ...extractIdentity({ title: o.title }),
    brand: o.brand,
  });
  const savedOptions = directory?.filter((supplier) => !view.suppliers.some((item) => item.id === supplier.id));
  const visibleCandidates = (search?.candidates ?? []).filter((candidate) =>
    (candidateKind === "TODOS" || candidate.kind === candidateKind) &&
    (!productEvidenceOnly || candidate.evidence === "PRODUTO"));

  return (
    <section className="vr-panel">
      <div className="vr-card">
        <div className="vr-card-head">
          <h2>Fornecedores para este produto</h2>
          <button className="vr-btn" onClick={runSearch} disabled={Boolean(busy)}>
            {busy === "search" ? "Buscando…" : search ? "Buscar de novo" : "Buscar fornecedores"}
          </button>
        </div>
        {busy === "search" && <p className="vr-muted" role="status">Consultando fontes de fornecedores…</p>}
        {o.mlItemId && o.title === `Anúncio ${o.mlItemId}` && (
          <div className="vr-actions">
            <p className="vr-muted">Só temos o código deste anúncio.</p>
            <button className="vr-btn vr-btn--ghost vr-btn--small" onClick={onMarket}>Informar nome do produto</button>
          </div>
        )}
        {search && (
          <>
            {!!search.previousQuotes?.length && <section><h3>Cotações anteriores deste produto</h3>
              <ul className="vr-study-list">{search.previousQuotes.map(q => <li key={q.id}><a className="vr-study" href={`/onde-comprar/${q.study}`}>
                <strong>{q.name} · {brl(q.unitPrice)} por unidade</strong>
                <small>Cotado em {dateBr(q.at)} · {q.validUntil ? "validade " + dateBr(q.validUntil) : "confirme o preço atual"}</small>
              </a></li>)}</ul></section>}
            {search.message && <p className="vr-warn">{search.message}</p>}
            {search.candidates.length > 0 && (
              <div className="vr-form vr-form--row">
                <label>Tipo de fornecedor<select aria-label="Tipo de fornecedor" value={candidateKind} onChange={(event) => setCandidateKind(event.target.value)}>
                  <option value="TODOS">Todos</option>
                  {Object.entries(KIND_LABEL).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                </select></label>
                <label><input type="checkbox" checked={productEvidenceOnly} onChange={(event) => setProductEvidenceOnly(event.target.checked)} /> Somente resultados com sinal do produto</label>
              </div>
            )}
            {search.candidates.length > 0 && <p className="vr-hint" role="status">{visibleCandidates.length} de {search.candidates.length} candidatos. Confira as fontes e confirme o atendimento no atacado antes de comprar.</p>}
            {search.candidates.length > 0 && !visibleCandidates.length && <p className="vr-muted">Nenhum candidato corresponde aos filtros. Altere os filtros para ver os outros resultados.</p>}
            {visibleCandidates.length > 0 && (
              <ul className="vr-candidates">
                {visibleCandidates.map((candidate) => (
                  <li key={candidate.url}>
                    <div>
                      <span className="vr-tag">{
                        candidate.evidence === "PRODUTO" ? "Sinal do produto" :
                          candidate.evidence === "MARCA" ? "Canal da marca a confirmar" : "Candidato a confirmar"
                      }</span>
                      <strong>{candidate.name}</strong>
                      <a href={candidate.url} target="_blank" rel="noopener noreferrer">{candidate.domain} ↗</a>
                      <small>{KIND_LABEL[candidate.kind]}</small>
                      <details className="vr-disclosure"><summary>Ver evidências</summary><p>{candidate.snippet || candidate.reasons.join(" · ")}</p>{candidate.origin === "IA" && <AiDetails candidate={candidate} />}</details>
                    </div>
                    <button
                      className="vr-btn vr-btn--ghost vr-btn--small"
                      disabled={Boolean(busy) || known.has(candidate.url)}
                      onClick={() =>
                        setAdding({
                          name: candidate.name,
                          kind: candidate.kind,
                          website: candidate.url,
                          origin: "BUSCA_WEB",
                          originUrl: candidate.url,
                          // Só entra no cadastro o contato confirmado na página; CNPJ é conferido na Receita depois.
                          phone: candidate.phone?.verified ? candidate.phone.value : null,
                          email: candidate.email?.verified ? candidate.email.value : null,
                          cnpj: candidate.cnpj?.verified ? candidate.cnpj.value : null,
                          // Localização e atendimento CPF sugeridos pela IA não foram verificados por campo.
                          // O comprador deve confirmar essas condições antes de salvá-las.
                          city: null,
                          state: null,
                          sellsToCpf: null,
                        })
                      }
                    >
                      {known.has(candidate.url) ? "Já adicionado" : "Adicionar"}
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {search.ai && <details className="vr-disclosure"><summary>Fontes e diagnóstico da pesquisa</summary><AiResearchNote research={search.ai} /></details>}
            <p className="vr-hint">Busca de {dateBr(search.searchedAt)}{search.discarded ? ` · ${search.discarded} resultado(s) sem evidência suficiente descartado(s)` : ""}.</p>
          </>
        )}
        <details open={search && !search.candidates.length ? true : undefined}>
          <summary>Pesquisar no navegador</summary>
          <div className="vr-manual">
            {manualLinks.map((link) => (
              <a key={link.url} href={link.url} target="_blank" rel="noopener noreferrer">{link.label} ↗</a>
            ))}
          </div>
        </details>
        <div className="vr-actions">
          <button className="vr-btn vr-btn--ghost" disabled={Boolean(busy)} onClick={() => setAdding({ kind: "OUTRO" })}>Cadastrar fornecedor</button>
          <button className="vr-btn vr-btn--ghost" disabled={Boolean(busy)} onClick={findSavedSuppliers}>Usar fornecedor salvo</button>
        </div>
        {savedOptions && (savedOptions.length > 0 ? (
          <form className="vr-form" onSubmit={linkSavedSupplier}>
            <label>Fornecedor salvo
              <select name="supplierId" required defaultValue="">
                <option value="">Selecione</option>
                {savedOptions.map((supplier) => <option key={supplier.id} value={supplier.id}>{supplier.name}</option>)}
              </select>
            </label>
            <button className="vr-btn" disabled={Boolean(busy)}>Vincular ao produto</button>
          </form>
        ) : <p className="vr-muted">Nenhum fornecedor salvo disponível para vincular.</p>)}
      </div>

      {view.suppliers.length > 0 && (
        <details className="vr-card">
          <summary>Dados para pedir cotação</summary>
          <div className="vr-form vr-form--row vr-form--three">
            <label>Quantidade a cotar<input inputMode="numeric" value={quoteQuantity} onChange={(event) => setQuoteQuantity(event.target.value.replace(/\D/g, ""))} placeholder={String(o.packQuantity ?? "Ex.: 5000")} /></label>
            <label>CEP de entrega<input autoComplete="postal-code" inputMode="numeric" maxLength={9} value={quoteZip} onChange={(event) => setQuoteZip(event.target.value.replace(/[^0-9-]/g, ""))} /></label>
            <label>Forma de compra<select value={buyerProfile} onChange={(event) => setBuyerProfile(event.target.value)}><option value="">A definir</option><option>CPF</option><option>CNPJ</option></select></label>
          </div>
        </details>
      )}
      {copyError && <label className="vr-card vr-form">Copie o pedido de cotação<textarea readOnly rows={4} value={copyError} onFocus={(event) => event.target.select()} /></label>}

      {adding && (
        <form key={adding.id ?? adding.website ?? "manual"} className="vr-card vr-form" onSubmit={saveSupplier}>
          <h2>{adding.id ? "Editar ficha do fornecedor" : "Ficha do fornecedor"}</h2>
          <div className="vr-form--row">
            <label>Nome<input name="name" required defaultValue={adding.name ?? ""} /></label>
            <label>Tipo
              <select name="kind" defaultValue={adding.kind ?? "OUTRO"}>
                {Object.entries(KIND_LABEL).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </select>
            </label>
          </div>
          <div className="vr-form--row">
            <label>CNPJ<input name="cnpj" defaultValue={adding.cnpj ?? ""} inputMode="numeric" /></label>
            <label>Site<input name="website" defaultValue={adding.website ?? ""} inputMode="url" /></label>
          </div>
          <div className="vr-form--row">
            <label>Telefone / WhatsApp<input name="phone" defaultValue={adding.phone ?? ""} /></label>
            <label>E-mail<input name="email" type="email" defaultValue={adding.email ?? ""} /></label>
          </div>
          <div className="vr-form--row">
            <label>Cidade<input name="city" defaultValue={adding.city ?? ""} /></label>
            <label>UF<input name="state" maxLength={2} defaultValue={adding.state ?? ""} /></label>
          </div>
          <div className="vr-form--row vr-form--three">
            <TriSelect name="sellsToCpf" label="Vende para CPF?" value={adding.sellsToCpf} />
            <TriSelect name="requiresCnpj" label="Exige CNPJ?" value={adding.requiresCnpj} />
            <TriSelect name="issuesInvoice" label="Emite nota fiscal?" value={adding.issuesInvoice} />
          </div>
          <div className="vr-form--row vr-form--three">
            <label>Pedido mínimo (un.)<input name="minOrderUnits" defaultValue={adding.minOrderUnits ?? ""} inputMode="numeric" /></label>
            <label>Pedido mínimo (R$)<input name="minOrderValue" defaultValue={adding.minOrderValue ?? ""} inputMode="decimal" /></label>
            <label>Prazo (dias)<input name="leadTimeDays" defaultValue={adding.leadTimeDays ?? ""} inputMode="numeric" /></label>
          </div>
          <label>Condições de pagamento<input name="paymentTerms" defaultValue={adding.paymentTerms ?? ""} placeholder="Ex.: Pix ou boleto em 28 dias" /></label>
          <label>Evidência de reputação<input name="reputationNote" defaultValue={adding.reputationNote ?? ""} placeholder="Ex.: Reclame Aqui 8,1; indicação de outro vendedor; compra anterior" /></label>
          <div className="vr-actions">
            <button className="vr-btn" disabled={Boolean(busy)}>Salvar fornecedor</button>
            <button type="button" className="vr-btn vr-btn--ghost" onClick={() => setAdding(null)}>Cancelar</button>
          </div>
        </form>
      )}

      {view.suppliers.map((supplier) => {
        const quotes = view.quotes.filter((quote) => quote.supplierId === supplier.id);
        return (
          <article key={supplier.id} className="vr-card vr-supplier">
            <header className="vr-card-head">
              <div>
                <span className="vr-tag">{KIND_LABEL[supplier.kind] ?? supplier.kind}</span>
                <h3>{supplier.name}</h3>
                <p className="vr-muted">
                  {[supplier.city && supplier.state ? `${supplier.city}/${supplier.state}` : supplier.state, supplier.cnpj && `CNPJ ${supplier.cnpj.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, "$1.$2.$3/$4-$5")}`].filter(Boolean).join(" · ") || "Localização e CNPJ a confirmar"}
                </p>
              </div>
              <span className={`vr-level vr-level--${supplier.qualification.level.toLowerCase()}`}>
                {supplier.qualification.label} · {supplier.qualification.confirmed}/{supplier.qualification.total}
              </span>
            </header>
            <details><summary>Condições e verificações</summary>
            {supplier.paymentTerms && <p className="vr-hint">Pagamento: {supplier.paymentTerms}</p>}
            <ul className="vr-criteria">
              {supplier.qualification.criteria.map((criterion) => (
                <li key={criterion.key} className={`vr-crit vr-crit--${criterion.state.toLowerCase()}`}>
                  <span className="vr-crit-mark" aria-hidden>{criterion.state === "OK" ? "✓" : criterion.state === "FALHA" ? "✕" : "?"}</span>
                  <span>
                    <strong>{criterion.label}</strong>
                    <small>{criterion.detail}{criterion.importance === "ESSENCIAL" ? " · essencial" : ""}</small>
                  </span>
                </li>
              ))}
            </ul>
            {supplier.cnpjCheck && (
              <p className="vr-hint">
                Base pública da Receita (BrasilAPI), {dateBr(supplier.cnpjCheck.checkedAt)}: {supplier.cnpjCheck.legalName ?? "razão social não informada"}
                {supplier.cnpjCheck.mainActivity ? ` · ${supplier.cnpjCheck.mainActivity}` : ""}. CNPJ ativo comprova cadastro, não confiabilidade.
              </p>
            )}
            </details>
            {quotes.map((quote) => (
              <div key={quote.id} className="vr-quote">
                <span className={`vr-source vr-source--${quote.source.toLowerCase()}`}>{SOURCE_LABEL[quote.source]}</span>
                <span className="vr-num">{brl(quote.unitPrice * quote.unitsPerPack)} / {quote.unitsPerPack.toLocaleString("pt-BR")} un.</span>
                <span>mín. {quote.viability.order.minimumUnits.toLocaleString("pt-BR")} un. · frete {quote.freightCost == null ? "a confirmar" : brl(quote.freightCost)} · {dateBr(quote.quotedAt)}</span>
                {quote.evidenceUrl && <a href={quote.evidenceUrl} target="_blank" rel="noopener noreferrer">evidência ↗</a>}
                {quote.validUntil && <span>Válida até {dateBr(quote.validUntil)}</span>}
                <button className="vr-link" disabled={Boolean(busy)} onClick={() => {
                  setEditingQuote(quote);
                  setPriceByPack(false);
                  setQuoting(supplier.id);
                }}>Editar cotação</button>
                <button className="vr-link" disabled={Boolean(busy)} onClick={() => removeQuote(quote.id)}>Remover cotação</button>
              </div>
            ))}
            {supplier.qualification.nextAsk && <p className="vr-supplier-next">A confirmar: {supplier.qualification.nextAsk}</p>}
            <div className="vr-actions">
              <button className="vr-btn vr-btn--small" disabled={Boolean(busy)} onClick={() => {
                setEditingQuote(null);
                setPriceByPack(true);
                setQuoting(supplier.id);
              }}>Registrar cotação</button>
              <button className="vr-btn vr-btn--ghost vr-btn--small" onClick={() => copyQuoteRequest(supplier)}>Copiar pedido de cotação</button>
            </div>
            <details className="vr-disclosure"><summary>Contatos e outras ações</summary><div className="vr-actions vr-secondary-actions">
              {supplier.website && <a href={supplier.website} target="_blank" rel="noopener noreferrer">Site ↗</a>}
              {supplier.phone && <a href={`tel:${supplier.phone.replace(/[^+\d]/g, "")}`}>{supplier.phone}</a>}
              {supplier.email && <a href={`mailto:${supplier.email}`}>E-mail</a>}
              {supplier.cnpj && (
                <button className="vr-btn vr-btn--ghost vr-btn--small" onClick={() => verifyCnpj(supplier)} disabled={busy === `cnpj-${supplier.id}`}>
                  {busy === `cnpj-${supplier.id}` ? "Consultando…" : "Verificar CNPJ"}
                </button>
              )}
              <button className="vr-btn vr-btn--ghost vr-btn--small" onClick={() => setAdding(supplier)}>Editar ficha</button>
              {deleting === supplier.id ? (
                <span className="vr-confirm">
                  Excluir {supplier.name} e as cotações dele em todos os produtos?
                  <button className="vr-btn vr-btn--small vr-btn--danger" disabled={busy === `del-${supplier.id}`} onClick={() => removeSupplier(supplier)}>
                    {busy === `del-${supplier.id}` ? "Excluindo…" : "Sim, excluir"}
                  </button>
                  <button className="vr-btn vr-btn--ghost vr-btn--small" onClick={() => setDeleting(null)}>Voltar</button>
                </span>
              ) : (
                <button className="vr-link" onClick={() => setDeleting(supplier.id)}>Excluir</button>
              )}
            </div></details>
            {quoting === supplier.id && (
              <form key={editingQuote?.id ?? "new"} className="vr-form vr-quote-form" onSubmit={(event) => saveQuote(event, supplier.id)}>
                <div className="vr-form--row vr-form--three">
                  <label>Preço informado (R$)<input name="quotePrice" required inputMode="decimal" defaultValue={editingQuote?.unitPrice} placeholder={priceByPack ? "18,00" : "0,018"} /></label>
                  <label>Como veio o preço?
                    <select value={priceByPack ? "pack" : "unit"} onChange={(event) => setPriceByPack(event.target.value === "pack")}>
                      <option value="pack">Por pacote, caixa ou milheiro</option>
                      <option value="unit">Por peça</option>
                    </select>
                  </label>
                  <label>Peças por embalagem<input name="unitsPerPack" inputMode="numeric" required={priceByPack} defaultValue={editingQuote?.unitsPerPack ?? o.packQuantity ?? ""} placeholder="1000" /></label>
                  <label>Mínimo (peças)<input name="minUnits" inputMode="numeric" defaultValue={editingQuote?.minUnits ?? ""} /></label>
                </div>
                <div className="vr-form--row vr-form--three">
                  <label>Frete até você para o lote cotado (R$)<input name="freightCost" inputMode="decimal" defaultValue={editingQuote?.freightCost ?? ""} placeholder="A confirmar" /></label>
                  <label>Outros custos (R$)<input name="otherCosts" inputMode="decimal" defaultValue={editingQuote?.otherCosts ?? ""} /></label>
                  <TriSelect name="exactMatch" label="Mesmo produto e variante?" value={editingQuote?.exactMatch} />
                </div>
                <div className="vr-form--row">
                  <label>Origem do preço
                    <select name="source" required defaultValue={editingQuote?.source ?? "COTACAO_RECEBIDA"}>
                      <option value="COTACAO_RECEBIDA">Cotação recebida do fornecedor</option>
                      <option value="PRECO_PUBLICADO">Preço publicado no site/catálogo</option>
                      <option value="ESTIMATIVA_USUARIO">Estimativa minha (não confirmada)</option>
                    </select>
                  </label>
                  <label>Link da evidência<input name="evidenceUrl" inputMode="url" defaultValue={editingQuote?.evidenceUrl ?? ""} placeholder="https://" /></label>
                </div>
                <label>Válida até<input name="validUntil" type="date" defaultValue={editingQuote?.validUntil ? new Date(editingQuote.validUntil).toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" }) : ""} /></label>
                <label>Observações<textarea name="notes" defaultValue={editingQuote?.notes ?? ""} /></label>
                <div className="vr-actions">
                  <button className="vr-btn" disabled={Boolean(busy)}>Salvar cotação</button>
                  <button type="button" className="vr-btn vr-btn--ghost" onClick={() => setQuoting(null)}>Cancelar</button>
                </div>
              </form>
            )}
          </article>
        );
      })}
    </section>
  );
}

function TriSelect({ name, label, value }: { name: string; label: string; value: boolean | null | undefined }) {
  return (
    <label>
      {label}
      <select name={name} defaultValue={value === true ? "sim" : value === false ? "nao" : ""}>
        <option value="">A confirmar</option>
        <option value="sim">Sim</option>
        <option value="nao">Não</option>
      </select>
    </label>
  );
}

const VERDICT: Record<string, [string, string]> = {
  GOOD: ["Compensa", "ok"],
  TIGHT: ["Apertado", "warn"],
  BAD: ["Não compensa", "risk"],
};

function MarginTab({ view, onMarket, onSuppliers }: { view: View; onMarket: () => void; onSuppliers: () => void }) {
  const best = view.best;
  if (!view.quotes.length)
    return (
      <section className="vr-panel">
        <div className="vr-card">
          <p className="vr-muted">Registre uma cotação para comparar preços e condições.</p>
          <button className="vr-btn" onClick={onSuppliers}>Ir para fornecedores</button>
        </div>
      </section>
    );
  return (
    <section className="vr-panel">
      {best?.perSale && (
        <div className="vr-card">
          <div className="vr-card-head">
            <h2>{best.purchasePending.length ? "Simulação preliminar" : "Cotação em destaque"} · {best.supplierName}</h2>
            {!best.purchasePending.length && <span className={`vr-verdict vr-verdict--${VERDICT[best.perSale.verdict]?.[1]}`}>{VERDICT[best.perSale.verdict]?.[0]}</span>}
          </div>
          {best.purchasePending.length > 0 && <p className="vr-warn">Confirme: {best.purchasePending.join(", ")}.</p>}
          <dl className="vr-summary-metrics vr-margin-metrics"><div><dt>Margem estimada</dt><dd>{pct(best.perSale.marginPercent)}</dd></div><div><dt>Resultado por venda</dt><dd>{brl(best.perSale.profit)}</dd></div><div><dt>Preço de equilíbrio</dt><dd>{brl(best.perSale.breakEvenPrice)}</dd></div></dl>
          <details className="vr-disclosure"><summary>Ver composição do resultado</summary><Waterfall v={best} /></details>
          <p className="vr-hint">
            Custo entregue de {brl(best.landedUnitCost)} por peça (preço + frete e custos rateados no lote de {best.order.units.toLocaleString("pt-BR")} un.). Origem: {SOURCE_LABEL[best.source]}.
            {best.maxUnitCostForTarget != null && ` Para a meta de ${view.sale.targetMarginPercent}% de margem, o custo de compra pode ir até ${brl(best.maxUnitCostForTarget)} por peça.`}
          </p>
        </div>
      )}
      <div className="vr-card">
        <h2>Comparar fornecedores</h2>
        <div className="vr-table-wrap">
          <table className="vr-table is-labeled">
            <thead>
              <tr><th>Fornecedor</th><th className="num">Lote mínimo</th><th className="num">Total no mínimo</th><th>Condições</th><th className="num">Custo entregue/peça</th><th className="num">Lucro estimado/venda</th><th className="num">Margem estimada</th></tr>
            </thead>
            <tbody>
              {view.quotes.map((quote) => {
                const v = quote.viability;
                const supplier = view.suppliers.find((item) => item.id === quote.supplierId);
                const decision = v.incompatible
                  ? { label: "Incompatível", tone: "risk" }
                  : v.status === "CAPITAL_INSUFICIENTE"
                    ? { label: "Fora do orçamento", tone: "risk" }
                    : v.purchasePending.length || v.missing.length
                      ? { label: "A confirmar", tone: "warn" }
                      : { label: VERDICT[v.perSale?.verdict ?? ""]?.[0] ?? "A confirmar", tone: VERDICT[v.perSale?.verdict ?? ""]?.[1] ?? "warn" };
                return (
                  <tr key={quote.id}>
                    <td data-label="">
                      {v.supplierName}
                      <small className={`vr-verdict vr-verdict--${decision.tone}`}>{decision.label}</small>
                      {v.status === "CALCULADO" && !v.purchasePending.length && v.perSale?.verdict === "GOOD" && <Link prefetch={false} className="vr-table-detail" href={"/assistente-anuncios?estudo=" + encodeURIComponent(view.opportunity.id) + "&cotacao=" + encodeURIComponent(quote.id)}>Criar rascunho com esta cotação</Link>}
                      <small className="vr-table-detail">{SOURCE_LABEL[v.source]} · {dateBr(quote.quotedAt)}</small>
                      {v.purchasePending.length > 0 && <small className="vr-table-detail">Confirme: {v.purchasePending.join(", ")}.</small>}
                    </td>
                    <td className="num" data-label="Lote mínimo">{v.order.minimumUnits.toLocaleString("pt-BR")} un.</td>
                    <td className="num" data-label="Total no mínimo">
                      <span>
                        {v.status === "CAPITAL_INSUFICIENTE" && <small className="vr-table-detail">Acima do orçamento</small>}
                        {brl(v.order.minimumUnits * quote.unitPrice + v.order.extraCosts)}
                        {v.freightPending && <small className="vr-table-detail">+ frete a confirmar</small>}
                      </span>
                    </td>
                    <td data-label="Condições">
                      <span>
                        {supplier?.leadTimeDays != null ? `${supplier.leadTimeDays} dia(s)` : "Prazo a confirmar"}
                        <small className="vr-table-detail">{supplier?.paymentTerms || "Pagamento a confirmar"}</small>
                        <small className="vr-table-detail">{supplier?.issuesInvoice == null ? "NF a confirmar" : supplier.issuesInvoice ? "Emite NF" : "Sem NF"}</small>
                      </span>
                    </td>
                    <td className="num" data-label="Custo entregue por peça">{v.freightPending || v.incompatible ? "—" : brl(v.landedUnitCost)}
                      {!v.freightPending && !v.incompatible && view.opportunity.packQuantity && <small className="vr-table-detail">{brl(v.landedUnitCost * view.opportunity.packQuantity)} por pacote de venda</small>}
                    </td>
                    <td data-label="Lucro estimado por venda" className={`num ${v.perSale && !v.purchasePending.length ? (v.perSale.profit > 0 ? "vr-pos" : "vr-neg") : ""}`}>{v.perSale ? brl(v.perSale.profit) : "—"}</td>
                    <td className="num" data-label="Margem estimada">{v.perSale ? pct(v.perSale.marginPercent) : "—"}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {best && best.missing.length > 0 && (
          <div className="vr-actions">
            <p className="vr-muted">Para estimar a margem, preencha {best.missing.join(", ")}.</p>
            <button className="vr-btn vr-btn--ghost vr-btn--small" onClick={onMarket}>Preencher custos da venda</button>
          </div>
        )}
      </div>
    </section>
  );
}

function Waterfall({ v }: { v: Viability }) {
  const p = v.perSale!;
  const rows: Array<[string, number, string]> = [
    ["Preço de venda", p.salePrice, "base"],
    ["Tarifa do Mercado Livre", -p.saleFeeAmount, "cost"],
    ["Frete do vendedor", -p.shippingCost, "cost"],
    ["Imposto", -p.taxAmount, "cost"],
    ["Custo operacional", -p.operatingCost, "cost"],
    ["Custo do produto (entregue)", -p.purchaseCost, "cost"],
    ["Lucro por venda", p.profit, p.profit > 0 ? "pos" : "neg"],
  ];
  const max = Math.max(p.salePrice, 1);
  return (
    <ul className="vr-waterfall">
      {rows.map(([label, value, kind]) => (
        <li key={label} className={`vr-wf vr-wf--${kind}`}>
          <span>{label}</span>
          <span className="vr-wf-bar"><span style={{ width: `${Math.min(100, (Math.abs(value) / max) * 100)}%` }} /></span>
          <span className="vr-num">{brl(value)}</span>
        </li>
      ))}
      <li className="vr-wf-foot">Margem {pct(p.marginPercent)} · ROI {pct(p.roiPercent)} · preço de equilíbrio {brl(p.breakEvenPrice)}</li>
    </ul>
  );
}

const LIMIT_LABEL: Record<string, string> = {
  PEDIDO_MINIMO: "pedido mínimo do fornecedor",
  ORCAMENTO: "seu orçamento",
  DEMANDA: "giro de ~2 meses observado",
};

function PlanTab({ view, onSave }: { view: View; onSave: (data: Record<string, unknown>, message?: string) => void }) {
  const best = view.best;
  const o = view.opportunity;
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    onSave({ budget: numField(form, "budget"), notes: String(form.get("notes") ?? "").trim() || null }, "Plano salvo.");
  }
  return (
    <section className="vr-panel">
      <div className="vr-grid-2">
        <div className="vr-card">
          <h2>Plano de compra</h2>
          {best && best.purchasePending.length > 0 && <p className="vr-warn">Cenário preliminar. Confirme: {best.purchasePending.join(", ")}.</p>}
          {!best ? (
            <p className="vr-muted">Registre uma cotação para montar o plano.</p>
          ) : (
            <>
              <dl className="vr-kpis">
                <div><dt>Lote simulado</dt><dd className="vr-num">{best.order.units.toLocaleString("pt-BR")} un.</dd><small>limitado pelo {LIMIT_LABEL[best.order.limitedBy]}</small></div>
                <div><dt>Investimento</dt><dd className="vr-num">{brl(best.order.capital)}</dd><small>mercadoria {brl(best.order.goodsCost)} · {best.freightPending ? "frete a confirmar" : `frete e outros ${brl(best.order.extraCosts)}`}</small></div>
                <div><dt>Anúncios vendáveis</dt><dd className="vr-num">{best.order.sellableListings}</dd><small>{o.packQuantity ?? 1} un. por venda</small></div>
                <div><dt>Vendas para recuperar</dt><dd className="vr-num">{best.plan.salesToRecoverCapital ?? "—"}</dd><small>{best.plan.profitIfAllSold != null ? `lucro se vender tudo: ${brl(best.plan.profitIfAllSold)}` : "margem ainda não calculada"}</small></div>
              </dl>
              {best.plan.monthsOfStock != null && <p className="vr-hint">Estoque para cerca de {best.plan.monthsOfStock.toLocaleString("pt-BR")} mês(es) no giro informado.</p>}
              <h3>Riscos</h3>
              {best.risks.length ? (
                <ul className="vr-risks">
                  {best.risks.map((risk) => <li key={risk.text} className={`vr-risk vr-risk--${risk.level.toLowerCase()}`}>{risk.text}</li>)}
                </ul>
              ) : <p className="vr-muted">Nenhum risco registrado com os dados atuais.</p>}
            </>
          )}
        </div>
        <form className="vr-card vr-form" onSubmit={submit}>
          <h2>Decisão</h2>
          <label>Quanto pode investir neste produto (R$)<input name="budget" defaultValue={o.budget ?? ""} inputMode="decimal" /></label>
          <label>Anotações<textarea name="notes" rows={4} defaultValue={o.notes ?? ""} /></label>
          <button className="vr-btn">Salvar plano</button>
          <div className="vr-status-actions" role="group" aria-label="Status">
            {(["COTANDO", "VIAVEL", "COMPRANDO", "DESCARTADA"] as const).map((status) => (
              <button key={status} type="button" className="vr-btn vr-btn--ghost vr-btn--small" aria-pressed={o.status === status} onClick={() => onSave({ status }, `Marcado como ${STATUS_LABEL[status].toLowerCase()}.`)}>
                {STATUS_LABEL[status]}
              </button>
            ))}
          </div>

        </form>
      </div>
    </section>
  );
}

function ContactLine({ label, contact }: { label: string; contact: AiContact | undefined }) {
  if (!contact) return null;
  return (
    <span className={contact.verified ? "vr-contact is-verified" : "vr-contact"}>
      {label}: {contact.value} <em>{contact.verified ? "confirmado na página" : "a confirmar"}</em>
    </span>
  );
}

function AiDetails({ candidate }: { candidate: Candidate }) {
  return (
    <div className="vr-ai">
      <ContactLine label="Telefone" contact={candidate.phone} />
      <ContactLine label="E-mail" contact={candidate.email} />
      <ContactLine label="CNPJ" contact={candidate.cnpj} />
      {(candidate.city || candidate.state) && <span className="vr-contact">{[candidate.city, candidate.state].filter(Boolean).join(" / ")} <em>a confirmar</em></span>}
      {candidate.sellsToCpf != null && <span className="vr-contact">Venda para CPF: {candidate.sellsToCpf ? "possivelmente sim" : "possivelmente não"} <em>a confirmar</em></span>}
      {candidate.minimumOrder && <span className="vr-contact">Pedido mínimo: {candidate.minimumOrder} <em>a confirmar</em></span>}
      {candidate.sources?.length ? (
        <span className="vr-sources">
          Fonte:{" "}
          {candidate.sources.map((source) => (
            <a key={source.url} href={source.url} target="_blank" rel="noopener noreferrer nofollow">{source.title} ↗</a>
          ))}
        </span>
      ) : null}
    </div>
  );
}

function AiResearchNote({ research }: { research: AiResearch }) {
  return (
    <div className="vr-ai-note">
      <p className="vr-hint">
        Pesquisa com IA ({research.model ?? "Gemini"} + Google Search): só ficam fornecedores com site entre as fontes do Google
        {research.rejected ? `; ${research.rejected} sugestão(ões) sem fonte ou de varejo descartada(s)` : ""}. Preço nunca vem da IA.
      </p>
      {research.status !== "OK" && research.message && <p className="vr-warn">{research.message}</p>}
      {research.searchEntryPointHtml && (
        <iframe
          className="vr-search-entry"
          title="Sugestões de pesquisa do Google"
          sandbox="allow-popups allow-popups-to-escape-sandbox"
          srcDoc={research.searchEntryPointHtml}
        />
      )}
    </div>
  );
}
