"use client";

import { Fragment, useCallback, useEffect, useMemo, useState } from "react";
import { groupListings, type ListingGroup } from "@/lib/listing-groups";
import { packQuantity } from "@/lib/cost-family";

type ProductRow = {
  id: string;
  mlItemId: string;
  title: string;
  sku: string | null;
  categoryId: string | null;
  status: string;
  listingTypeId: string | null;
  currentPrice: number | null;
  availableQuantity: number;
  soldQuantity: number;
  visitsTotal: number | null;
  permalink: string | null;
  thumbnail: string | null;
  freeShipping: boolean;
  supplier: string | null;
  supplierPrice: number | null;
  discountPercent: number;
  netUnitCost: number | null;
  costSuggestion?: { supplierPrice: number; reason: string } | null;
  lastSyncedAt: string;
  economics: {
    saleFee: number;
    shippingCost: number;
    estimatedProfit: number;
    estimatedMarginPercent: number;
    amountReceived: number;
  } | null;
  health: {
    periodDays: number;
    unitsSold: number;
    revenue: number;
    dailyVelocity: number;
    coverageDays: number | null;
    realizedMarginPercent: number | null;
    decisionMarginPercent: number | null;
    unitCost: number | null;
    grossMarkupPercent: number | null;
    inventoryCapital: number | null;
    action:
      | "ADD_COST"
      | "STOP_BUYING"
      | "RESTOCK"
      | "WATCH"
      | "MAINTAIN"
      | "VALIDATE_PROFIT"
      | "OBSERVE";
    suggestedReorder: number;
    capitalNeeded: number | null;
  };
};

type ProductPayload = {
  nickname: string | null;
  summary: {
    total: number;
    active: number;
    paused: number;
    stockUnits: number;
    soldUnits: number;
  };
  products: ProductRow[];
};

const money = new Intl.NumberFormat("pt-BR", {
  style: "currency",
  currency: "BRL",
});

function listingLabel(value: string | null) {
  if (value === "gold_pro") return "Premium";
  if (value === "gold_special") return "Clássico";
  return value ?? "—";
}

function healthLabel(value: ProductRow["health"]["action"]) {
  if (value === "RESTOCK") return "Repor";
  if (value === "WATCH") return "Atenção";
  if (value === "MAINTAIN") return "Saudável";
  if (value === "STOP_BUYING") return "Parar compra";
  if (value === "ADD_COST") return "Cadastrar custo";
  if (value === "VALIDATE_PROFIT") return "Validar lucro";
  return "Sem venda em 30 dias";
}

function healthTone(value: ProductRow["health"]["action"]) {
  if (value === "RESTOCK" || value === "MAINTAIN") return "good";
  if (value === "STOP_BUYING") return "bad";
  return "attention";
}

export function ProductsDashboard() {
  const [data, setData] = useState<ProductPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  useEffect(() => { const item = new URLSearchParams(window.location.search).get("item"); if (item) setQuery(item); }, []);
  const [filter, setFilter] = useState<"ALL" | "ATTENTION" | "NO_COST">("ALL");
  const [costEditorId, setCostEditorId] = useState<string | null>(null);
  const [costDraft, setCostDraft] = useState({
    supplier: "",
    supplierPrice: "",
    discountPercent: "0",
    applyToPast: false,
  });
  const [costSaving, setCostSaving] = useState(false);
  const [grouped, setGrouped] = useState(true);
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>({});
  const [applyToSiblings, setApplyToSiblings] = useState(true);
  const [notice, setNotice] = useState("");
  const [supplierNames, setSupplierNames] = useState<string[]>([]);
  useEffect(() => {
    fetch("/api/sourcing/suppliers", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : { suppliers: [] }))
      .then((b: { suppliers?: Array<{ name: string }> }) => setSupplierNames((b.suppliers ?? []).map((x) => x.name)))
      .catch(() => {});
  }, []);

  const load = useCallback(async (refresh = false) => {
    refresh ? setRefreshing(true) : setLoading(true);
    setError("");

    try {
      const response = await fetch(
        `/api/ml/products${refresh ? "?refresh=1" : ""}`,
        { cache: "no-store" },
      );
      const payload = await response.json();

      if (!response.ok) {
        throw new Error(payload.error ?? "Falha ao carregar produtos.");
      }

      setData(payload);
    } catch (caught) {
      setError(
        caught instanceof Error ? caught.message : "Falha ao carregar produtos.",
      );
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void load(false);
  }, [load]);

  const products = useMemo(() => {
    const rows = data?.products ?? [];
    const normalized = query.trim().toLowerCase();

    return rows.filter((product) => {
      const textMatch =
        !normalized ||
        product.title.toLowerCase().includes(normalized) ||
        product.mlItemId.toLowerCase().includes(normalized) ||
        product.sku?.toLowerCase().includes(normalized) ||
        product.supplier?.toLowerCase().includes(normalized);

      if (!textMatch) return false;
      if (filter === "NO_COST") return product.netUnitCost == null;
      if (filter === "ATTENTION") {
        return (
          product.health.action === "STOP_BUYING" ||
          product.health.action === "WATCH" ||
          product.health.action === "ADD_COST" ||
          product.health.action === "VALIDATE_PROFIT"
        );
      }
      return true;
    });
  }, [data, filter, query]);

  // Cores, tamanhos de kit e anúncios repetidos do mesmo produto viram uma linha.
  const groups = useMemo(() => groupListings(products), [products]);
  const groupOf = useMemo(() => {
    const map = new Map<string, ListingGroup<ProductRow>>();
    for (const g of groups) for (const m of g.members) map.set(m.item.mlItemId, g);
    return map;
  }, [groups]);
  /** Outros anúncios do mesmo produto com a mesma quantidade: o custo é o mesmo. */
  const siblingsOf = (product: ProductRow) => {
    const g = groupOf.get(product.mlItemId);
    if (!g) return [];
    const qty = packQuantity(product.title);
    return g.members.filter((m) => m.item.mlItemId !== product.mlItemId && packQuantity(m.item.title) === qty);
  };

  const summary = useMemo(() => {
    const rows = data?.products ?? [];
    const knownCost = rows.filter((product) => product.netUnitCost != null);
    const inventoryCapital = knownCost.reduce(
      (sum, product) => sum + Number(product.health.inventoryCapital ?? 0),
      0,
    );
    const healthy = rows.filter(
      (product) =>
        product.health.action === "MAINTAIN" ||
        product.health.action === "RESTOCK",
    ).length;
    const healthScore = rows.length
      ? Math.round(
          (knownCost.length / rows.length) * 40 +
            (healthy / rows.length) * 35 +
            (rows.filter((product) => product.health.unitsSold > 0).length /
              rows.length) *
              25,
        )
      : 0;

    return {
      knownCost: knownCost.length,
      inventoryCapital,
      healthScore,
    };
  }, [data]);

  function openCostEditor(product: ProductRow) {
    setCostEditorId(product.mlItemId);
    setCostDraft({
      supplier: product.supplier ?? "",
      supplierPrice:
        product.supplierPrice == null ? "" : String(product.supplierPrice),
      discountPercent: String(product.discountPercent ?? 0),
      applyToPast: false,
    });
  }

  async function saveCost(product: ProductRow) {
    const supplierPrice = Number(costDraft.supplierPrice);
    const discountPercent = Number(costDraft.discountPercent);

    if (!Number.isFinite(supplierPrice) || supplierPrice <= 0) {
      setError("Informe quanto foi pago no produto.");
      return;
    }

    if (
      !Number.isFinite(discountPercent) ||
      discountPercent < 0 ||
      discountPercent > 100
    ) {
      setError("Informe um desconto entre 0% e 100%.");
      return;
    }

    setCostSaving(true);
    setError("");
    setNotice("");

    try {
      const response = await fetch("/api/ml/products/cost", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mlItemId: product.mlItemId,
          supplier: costDraft.supplier.trim() || null,
          supplierPrice,
          discountPercent,
          applyToPast: costDraft.applyToPast,
        }),
      });

      const payload = await response.json();
      if (!response.ok) {
        throw new Error(payload.error ?? "Falha ao salvar custo.");
      }

      // Mesmo custo nas outras cores/anúncios repetidos do produto, se o vendedor deixou marcado.
      const siblings = applyToSiblings ? siblingsOf(product) : [];
      let copied = 0;
      for (const sibling of siblings) {
        const r = await fetch("/api/ml/products/cost", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            mlItemId: sibling.item.mlItemId,
            supplier: costDraft.supplier.trim() || null,
            supplierPrice,
            discountPercent,
            applyToPast: costDraft.applyToPast,
          }),
        });
        if (r.ok) copied += 1;
      }

      setCostEditorId(null);
      setNotice(
        "Custo de " + product.title + " salvo: " + money.format(payload.netUnitCost) + " por unidade." +
          (copied ? " Também aplicado em " + copied + " anúncio(s) do mesmo produto." : "") +
          (siblings.length > copied ? " " + (siblings.length - copied) + " não puderam ser atualizados; confira na lista." : "") +
          (payload.ordersRecalculated
            ? " " + payload.ordersRecalculated + " venda(s) recalculada(s) com o novo custo."
            : " As próximas vendas já usam o novo custo; as anteriores mantêm o custo da época."),
      );
      await load(false);
    } catch (caught) {
      setError(
        caught instanceof Error ? caught.message : "Falha ao salvar custo.",
      );
    } finally {
      setCostSaving(false);
    }
  }

  function renderRow(product: ProductRow, variant = "", nested = false, repeated = false) {
    return (
                      <Fragment key={product.mlItemId}>
                        <tr
                          className={
                            [costEditorId === product.mlItemId ? "is-editing" : "", nested ? "listing-member-row" : ""].filter(Boolean).join(" ") || undefined
                          }
                        >
                          <td>
                            <div className="clean-product-cell">
                              {product.thumbnail ? (
                                <img src={product.thumbnail} alt="" loading="lazy" />
                              ) : (
                                <span className="clean-product-thumb">MR</span>
                              )}
                              <div>
                                <strong>{nested && variant ? variant : product.title}</strong>
                                <small>
                                  {[product.mlItemId, product.sku ? "SKU " + product.sku : null, listingLabel(product.listingTypeId)].filter(Boolean).join(" · ")}
                                  {repeated && <em className="listing-repeated" title="Outro anúncio tem exatamente o mesmo título">Repetido</em>}
                                </small>
                              </div>
                            </div>
                          </td>
                          <td>
                            {product.supplier ? (
                              <span>{product.supplier}</span>
                            ) : (
                              <button
                                type="button"
                                className="inline-link-button"
                                onClick={() => openCostEditor(product)}
                              >
                                {product.costSuggestion ? `Custo sugerido ${money.format(product.costSuggestion.supplierPrice)}` : "Vincular"}
                              </button>
                            )}
                          </td>
                          <td className="is-num">
                            <button
                              type="button"
                              className={"cost-pill" + (product.netUnitCost == null ? " is-missing" : "")}
                              aria-label={(product.netUnitCost == null ? "Informar custo de " : "Mudar custo de ") + product.title}
                              onClick={() => (costEditorId === product.mlItemId ? setCostEditorId(null) : openCostEditor(product))}
                            >
                              {product.netUnitCost == null ? "Informar custo" : money.format(product.netUnitCost)}
                              <span aria-hidden="true">✎</span>
                            </button>
                          </td>
                          <td className="is-num products-stock">
                            <strong className="num">{product.availableQuantity}</strong>
                            {product.health.coverageDays != null && (
                              <small className="table-subtext">
                                cobre {Math.round(product.health.coverageDays)} dias
                              </small>
                            )}
                          </td>
                          <td className="is-num num">
                            {product.currentPrice == null
                              ? "—"
                              : money.format(product.currentPrice)}
                          </td>
                          <td
                            className={
                              "is-num num" +
                              (product.health.decisionMarginPercent != null &&
                              product.health.decisionMarginPercent < 15
                                ? " danger-value"
                                : "")
                            }
                          >
                            {product.health.decisionMarginPercent == null
                              ? "—"
                              : `${product.health.decisionMarginPercent.toLocaleString("pt-BR", { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%`}
                          </td>
                          <td>
                            <span
                              className={
                                "table-status " + healthTone(product.health.action)
                              }
                            >
                              {healthLabel(product.health.action)}
                            </span>
                          </td>
                        </tr>

                        {costEditorId === product.mlItemId && (
                          <tr className="product-editor-row">
                            <td colSpan={7}>
                              <div className="product-inline-editor">
                                <div className="product-inline-editor-head">
                                  <div>
                                    <strong>Custo e fornecedor</strong>
                                    <small>
                                      O Radar usa isso para margem, lucro real e capital.
                                    </small>
                                  </div>
                                  {product.permalink && (
                                    <a
                                      className="inline-link-button"
                                      href={product.permalink}
                                      target="_blank"
                                      rel="noreferrer"
                                    >
                                      Abrir anúncio ↗
                                    </a>
                                  )}
                                </div>

                                {product.costSuggestion && (
                                  <p className="product-cost-suggestion">
                                    Custo sugerido {money.format(product.costSuggestion.supplierPrice)}: {product.costSuggestion.reason}.{" "}
                                    <button
                                      type="button"
                                      className="inline-link-button"
                                      onClick={() =>
                                        setCostDraft((current) => ({
                                          ...current,
                                          supplierPrice: String(product.costSuggestion!.supplierPrice),
                                          discountPercent: "0",
                                        }))
                                      }
                                    >
                                      Usar este valor
                                    </button>
                                  </p>
                                )}
                                <div className="product-inline-editor-grid">
                                  <label>
                                    <span>Fornecedor</span>
                                    <datalist id="registered-suppliers">{supplierNames.map((n) => <option key={n} value={n} />)}</datalist>
                                    <input
                                      value={costDraft.supplier}
                                      list="registered-suppliers"
                                      placeholder={supplierNames.length ? "Escolha ou digite" : "Ex.: Bibelô"}
                                      onChange={(event) =>
                                        setCostDraft((current) => ({
                                          ...current,
                                          supplier: event.target.value,
                                        }))
                                      }
                                    />
                                  </label>
                                  <label>
                                    <span>Preço de tabela (R$)</span>
                                    <input
                                      type="number"
                                      min="0.01"
                                      step="0.01"
                                      value={costDraft.supplierPrice}
                                      onChange={(event) =>
                                        setCostDraft((current) => ({
                                          ...current,
                                          supplierPrice: event.target.value,
                                        }))
                                      }
                                    />
                                  </label>
                                  <label>
                                    <span>Desconto (%)</span>
                                    <input
                                      type="number"
                                      min="0"
                                      max="100"
                                      step="0.01"
                                      value={costDraft.discountPercent}
                                      onChange={(event) =>
                                        setCostDraft((current) => ({
                                          ...current,
                                          discountPercent: event.target.value,
                                        }))
                                      }
                                    />
                                  </label>
                                  <div className="product-inline-cost">
                                    <span>Custo líquido</span>
                                    <strong>
                                      {Number(costDraft.supplierPrice) > 0
                                        ? money.format(
                                            Number(costDraft.supplierPrice) *
                                              (1 -
                                                Number(
                                                  costDraft.discountPercent || 0,
                                                ) /
                                                  100),
                                          )
                                        : "—"}
                                    </strong>
                                  </div>
                                  {siblingsOf(product).length > 0 && (
                                    <label className="cost-apply-past">
                                      <input type="checkbox" checked={applyToSiblings} onChange={(event) => setApplyToSiblings(event.target.checked)} />
                                      <span>
                                        Usar o mesmo custo em mais {siblingsOf(product).length} anúncio(s) deste produto
                                        {" ("}
                                        {siblingsOf(product).map((m) => m.variant || m.item.mlItemId).slice(0, 4).join(", ")}
                                        {siblingsOf(product).length > 4 ? "…" : ""})
                                      </span>
                                    </label>
                                  )}
                                  <label className="cost-apply-past">
                                    <input
                                      type="checkbox"
                                      checked={costDraft.applyToPast}
                                      onChange={(event) => setCostDraft((current) => ({ ...current, applyToPast: event.target.checked }))}
                                    />
                                    <span>Corrigir também as vendas já feitas com o custo antigo (use quando o valor antigo estava errado)</span>
                                  </label>
                                  <button
                                    type="button"
                                    className="primary inline"
                                    disabled={costSaving}
                                    onClick={() => void saveCost(product)}
                                  >
                                    {costSaving ? "Salvando..." : "Salvar custo"}
                                  </button>
                                </div>

                                {product.economics && (
                                  <div className="product-inline-economics">
                                    <div>
                                      <span>Tarifa de venda</span>
                                      <strong>{money.format(product.economics.saleFee)}</strong>
                                    </div>
                                    <div>
                                      <span>Frete</span>
                                      <strong>
                                        {money.format(product.economics.shippingCost)}
                                      </strong>
                                    </div>
                                    <div>
                                      <span>Lucro estimado</span>
                                      <strong>
                                        {money.format(product.economics.estimatedProfit)}
                                      </strong>
                                    </div>
                                    <div>
                                      <span>Margem estimada</span>
                                      <strong>
                                        {product.economics.estimatedMarginPercent.toLocaleString("pt-BR", { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%
                                      </strong>
                                    </div>
                                  </div>
                                )}
                              </div>
                            </td>
                          </tr>
                        )}
                      </Fragment>
    );
  }

  return (
    <section className="products-page">
      <header className="page-header clean-page-header">
        <div>
          <p className="vr-eyebrow">Custos e fornecedores</p>
          <h1>Quanto você paga em cada produto</h1>
          <p className="products-lead">Toque no custo de um produto para mudar. As próximas vendas usam o novo custo; se o antigo estava errado, você pode corrigir as vendas passadas também.</p>
        </div>
        <div className="page-header-actions">
          <button
            type="button"
            className="clean-secondary"
            disabled={refreshing}
            onClick={() => void load(true)}
          >
            {refreshing ? "Atualizando..." : "Atualizar produtos"}
          </button>
        </div>
      </header>

      {loading && <div className="clean-loading">Carregando produtos...</div>}
      {error && <div className="error">{error}</div>}
      {notice && <p className="products-notice" role="status">{notice}</p>}

      {data && (
        <>
          <details className="work-details"><summary>Indicadores de estoque</summary>
          <section className="clean-kpi-grid product-overview-kpis">
            <article className="clean-kpi-card">
              <span>SKUs / anúncios</span>
              <strong>{data.summary.total}</strong>
              <small>{data.summary.active} ativos</small>
            </article>
            <article className="clean-kpi-card">
              <span>Unidades em estoque</span>
              <strong>{data.summary.stockUnits}</strong>
              <small>somando anúncios ativos</small>
            </article>
            <article className="clean-kpi-card">
              <span>Capital conhecido</span>
              <strong>{money.format(summary.inventoryCapital)}</strong>
              <small>{summary.knownCost} produto(s) com custo</small>
            </article>
            <article className="clean-kpi-card accent">
              <span>Saúde do estoque</span>
              <strong>
                {summary.healthScore}
                <small className="products-kpi-scale">/100</small>
              </strong>
              <small>custo, giro e margem</small>
            </article>
          </section>
          </details>

          <section className="clean-panel products-table-panel">
            <div className="products-table-toolbar">
              <div className="products-table-title">
                <strong>Catálogo</strong>
                <span className="products-table-count">
                  {products.length} de {data.summary.total}
                </span>
                {groups.length < products.length && (
                  <small className="listing-group-count">em {groups.length} produtos</small>
                )}
              </div>

              <div className="products-table-actions">
                <input
                  type="search"
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder="Buscar por nome, SKU ou fornecedor"
                  aria-label="Buscar produtos"
                />
                <select
                  value={filter}
                  onChange={(event) =>
                    setFilter(event.target.value as "ALL" | "ATTENTION" | "NO_COST")
                  }
                  aria-label="Filtrar produtos"
                >
                  <option value="ALL">Todos</option>
                  <option value="ATTENTION">Precisam atenção</option>
                  <option value="NO_COST">Sem custo</option>
                </select>
                <label className="listing-group-toggle">
                  <input type="checkbox" checked={grouped} onChange={(e) => setGrouped(e.target.checked)} />
                  <span>Juntar produtos iguais</span>
                </label>
              </div>
            </div>

            {products.length === 0 ? (
              <div className="module-empty products-empty">
                <strong>Nenhum produto encontrado</strong>
                <span>Ajuste a busca ou o filtro, ou atualize os produtos do Mercado Livre.</span>
              </div>
            ) : (
              <div className="clean-table-wrap">
                <table className="clean-table products-table">
                  <thead>
                    <tr>
                      <th>Produto</th>
                      <th>Fornecedor</th>
                      <th className="is-num">Custo</th>
                      <th className="is-num">Estoque</th>
                      <th className="is-num">Preço</th>
                      <th className="is-num">Margem</th>
                      <th>Ação do Radar</th>
                    </tr>
                  </thead>
                  <tbody>
                    {grouped
                      ? groups.map((g) => {
                          if (g.members.length === 1) return renderRow(g.members[0].item);
                          const items = g.members.map((m) => m.item);
                          const open = openGroups[g.key] ?? query.trim() !== "";
                          const range = (vals: Array<number | null>, fmt: (v: number) => string) => {
                            const v = vals.filter((x): x is number => x != null);
                            if (!v.length) return null;
                            const lo = Math.min(...v);
                            const hi = Math.max(...v);
                            return lo === hi ? fmt(lo) : fmt(lo) + " a " + fmt(hi);
                          };
                          const pct = (v: number) => v.toLocaleString("pt-BR", { maximumFractionDigits: 1 }) + "%";
                          const suppliers = [...new Set(items.map((i) => i.supplier).filter(Boolean))];
                          const missingCost = items.filter((i) => i.netUnitCost == null).length;
                          const margins = items.map((i) => i.health.decisionMarginPercent).filter((v): v is number => v != null);
                          const lead = items.find((i) => i.thumbnail) ?? items[0];
                          const toggle = () => setOpenGroups((o) => ({ ...o, [g.key]: !open }));
                          return (
                            <Fragment key={"g-" + g.key}>
                              <tr className={"listing-group-row" + (open ? " is-open" : "")}>
                                <td>
                                  <button type="button" className="listing-group-head" aria-expanded={open} onClick={toggle}>
                                    {lead.thumbnail ? <img src={lead.thumbnail} alt="" loading="lazy" /> : <span className="clean-product-thumb">MR</span>}
                                    <span>
                                      <strong>{g.name}</strong>
                                      <small>
                                        {items.length} anúncios
                                        {g.members.some((m) => m.variant) ? " · " + g.members.map((m) => m.variant).filter(Boolean).slice(0, 4).join(", ") + (items.length > 4 ? "…" : "") : ""}
                                        {g.repeatedCount > 0 && <em className="listing-repeated">{g.repeatedCount} repetidos</em>}
                                      </small>
                                    </span>
                                    <i aria-hidden="true">{open ? "▾" : "▸"}</i>
                                  </button>
                                </td>
                                <td>{suppliers.length === 0 ? <span className="table-muted">Sem fornecedor</span> : suppliers.length === 1 ? suppliers[0] : suppliers.length + " fornecedores"}</td>
                                <td className="is-num">
                                  <button type="button" className={"cost-pill" + (missingCost ? " is-missing" : "")} onClick={toggle}>
                                    {missingCost === items.length ? "Informar custo" : range(items.map((i) => i.netUnitCost), (v) => money.format(v))}
                                    {missingCost > 0 && missingCost < items.length ? " · " + missingCost + " sem" : ""}
                                  </button>
                                </td>
                                <td className="is-num products-stock"><strong className="num">{items.reduce((sum, i) => sum + i.availableQuantity, 0)}</strong></td>
                                <td className="is-num num">{range(items.map((i) => i.currentPrice), (v) => money.format(v)) ?? "—"}</td>
                                <td className={"is-num num" + (margins.length && Math.min(...margins) < 15 ? " danger-value" : "")}>{range(margins, pct) ?? "—"}</td>
                                <td>
                                  {(() => {
                                    // O que pede ação dentro do grupo aparece já na linha do grupo.
                                    const urgent = (["RESTOCK", "STOP_BUYING", "ADD_COST"] as const).map((a) => [a, items.filter((i) => i.health.action === a).length] as const).find(([, n]) => n > 0);
                                    return urgent && !open ? (
                                      <button type="button" className={"table-status " + healthTone(urgent[0])} onClick={toggle}>{healthLabel(urgent[0])} · {urgent[1]} de {items.length}</button>
                                    ) : (
                                      <button type="button" className="inline-link-button" onClick={toggle}>{open ? "Recolher" : "Ver " + items.length + " anúncios"}</button>
                                    );
                                  })()}
                                </td>
                              </tr>
                              {open && g.members.map((m) => renderRow(m.item, m.variant, true, m.repeated))}
                            </Fragment>
                          );
                        })
                      : products.map((product) => renderRow(product))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      )}
    </section>
  );
}
