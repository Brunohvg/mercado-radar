"use client";

import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ListingInsightPanel } from "@/components/listing-insight-panel";
import { groupListings } from "@/lib/listing-groups";
import type { catalogSyncView } from "@/lib/ml-catalog-sync-quality";
import "@/app/styles/modules/listings-mobile.css";

type Listing = {
  mlItemId: string;
  title: string;
  sku: string | null;
  status: string;
  listingTypeId: string | null;
  channel: "CATALOG" | "TRADITIONAL";
  catalogProductId: string | null;
  userProductId: string | null;
  listingCreatedAt: string | null;
  currentPrice: number | null;
  availableQuantity: number;
  soldQuantity: number;
  visitsTotal: number | null;
  permalink: string | null;
  thumbnail: string | null;
  freeShipping: boolean;
  score: {
    total: number;
    breakdown: {
      status: number;
      cost: number;
      margin: number;
      sales: number;
      inventory: number;
      visibility: number;
    };
  };
  economics: {
    estimatedProfit: number;
    estimatedMarginPercent: number;
    saleFee: number;
    shippingCost: number;
  } | null;
  health: {
    unitsSold: number;
    periodUnitsSold?: number;
    unitCost?: number | null;
    decisionMarginPercent: number | null;
    action: string;
  };
};

type ProductPayload = {
  summary: {
    total: number;
    active: number;
    paused: number;
    stockUnits: number;
    soldUnits: number;
  };
  products: Listing[];
  periodComplete?: boolean;
  catalogSync?: ReturnType<typeof catalogSyncView>;
};

type SalesPayload = {
  summary: {
    orders: number;
    grossRevenue: number;
    averageTicket: number;
  };
};

type ListingInsight = {
  item: {
    mlItemId: string;
    title: string;
    currentPrice: number | null;
    status: string;
    listingTypeId: string | null;
    channel: "CATALOG" | "TRADITIONAL";
  };
  ranking: {
    position: number | null;
    searched: number;
    note: string | null;
    source?: "EXTENSION_SEARCH" | "NOT_CAPTURED";
    capturedAt?: string | null;
  };
  market: {
    count: number;
    minimum: number | null;
    p25: number | null;
    median: number | null;
    p75: number | null;
    maximum: number | null;
    average: number | null;
    gapToMedian: number | null;
    cheaperThanYou?: number | null;
    source?: "EXTENSAO" | "CATALOGO" | "BUSCA" | "SEM_DADOS";
    notice?: string | null;
  };
  profitability: {
    profit: number;
    marginPercent: number;
    roiPercent: number;
    breakEvenPrice: number;
    minimumSuggestedPrice: number;
    verdict: "GOOD" | "TIGHT" | "BAD";
  } | null;
  strategy: {
    action: "HOLD" | "RAISE" | "REDUCE" | "RAISE_OR_EXIT";
    recommendedPrice: number;
    safeFloor: number;
    marketReferencePrice: number;
    message: string;
    caveat: string;
  } | null;
  competitors: Array<{
    id: string;
    title: string;
    price: number | null;
    freeShipping: boolean;
    listingTypeId: string | null;
    similarityPercent: number | null;
    searchPosition?: number | null;
    logisticType?: string | null;
    source?: string;
  }>;
  catalogCompetition?: {
    status: string | null;
    priceToWin: number | null;
    visitShare: string | null;
    competitorsSharingFirstPlace: number | null;
    consistent: boolean | null;
    reasons: string[];
    winner: {
      itemId: string | null;
      price: number | null;
    } | null;
  } | null;
  history: Array<{
    position: number | null;
    testedPrice: number | null;
    medianPrice: number | null;
    p25Price: number | null;
    createdAt: string;
  }>;
};

type Filter =
  | "ALL"
  | "ACTIVE"
  | "PAUSED"
  | "CATALOG"
  | "TRADITIONAL"
  | "SCORE_70";

const money = new Intl.NumberFormat("pt-BR", {
  style: "currency",
  currency: "BRL",
});

function listingType(value: string | null) {
  if (value === "gold_pro") return "Premium";
  if (value === "gold_special") return "Clássico";
  return value ?? "—";
}

function statusLabel(value: string) {
  if (value === "active") return "Ativo";
  if (value === "paused") return "Pausado";
  if (value === "closed") return "Encerrado";
  if (value === "under_review") return "Em revisão no ML";
  if (value === "inactive") return "Inativo";
  if (value === "payment_required") return "Pagamento pendente";
  return value;
}

function channelLabel(value: Listing["channel"]) {
  return value === "CATALOG" ? "Catálogo" : "Tradicional";
}

function scoreTone(score: number) {
  if (score >= 75) return "good";
  if (score >= 55) return "attention";
  return "bad";
}

const sold = (item: { health: { unitsSold: number; periodUnitsSold?: number } }) => item.health.periodUnitsSold ?? item.health.unitsSold;

function CatalogSyncStatus({ sync }: { sync: NonNullable<ProductPayload["catalogSync"]> }) {
  const affected = [
    [sync.affected.details, "fichas pendentes"],
    [sync.affected.stock, "estoques não confirmados"],
    [sync.affected.prices, "preços não confirmados"],
    [sync.affected.visits, "totais de visitas não confirmados"],
    [sync.affected.status, "status não confirmados"],
  ].filter(([n]) => Number(n) > 0).map(([n, label]) => `${n} ${label}`);
  const last = sync.lastCompleteAt
    ? "Última atualização completa: " + new Date(sync.lastCompleteAt).toLocaleString("pt-BR") + "."
    : "Ainda não há uma atualização completa registrada.";
  if (sync.state === "FRESH" && affected.length === 0) {
    return <p className="table-footer-note" role="status">{last}</p>;
  }
  const messages = {
    FRESH: ["Catálogo atualizado; algumas métricas não vieram.", "O Radar preservou os últimos valores disponíveis."],
    RUNNING: ["Atualização em andamento.", "Os números guardados continuam disponíveis enquanto a conta é consultada."],
    FAILED: ["Não foi possível atualizar os anúncios.", "O Radar manteve os dados guardados. Use Atualizar dados para tentar novamente."],
    PARTIAL: ["Atualização parcial do Mercado Livre.", "O Radar manteve os valores anteriores que não pôde confirmar. Confira os dados pendentes antes de decidir."],
    STALE: ["A lista está desatualizada.", "Use Atualizar dados para buscar preços e estoque recentes da conta."],
    UNKNOWN: ["Ainda não foi possível confirmar a lista completa.", "Use Atualizar dados para consultar sua conta."],
  } as const;
  const [title, message] = messages[sync.state];
  return <aside className={sync.state === "RUNNING" ? "table-footer-note" : "notice-warn"} role="status" aria-label="Atualização do catálogo">
    <strong>{title}</strong>{" "}{message} {last}
    {sync.total !== null && <span className="table-subtext">Leitura: {sync.itemsRead} de {sync.total} anúncios encontrados no Mercado Livre.
      {sync.truncated && " Este lote não cobriu a lista inteira."}
    </span>}
    {affected.length > 0 && <span className="table-subtext">Pendências: {affected.join("; ")}.</span>}
  </aside>;
}

async function readListingPayload<T>(url: string, fallback: string) {
  const response = await fetch(url, { cache: "no-store" });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error ?? fallback);
  return data as T;
}

export function ListingsDashboard() {
  const [data, setData] = useState<ProductPayload | null>(null);
  const [sales, setSales] = useState<SalesPayload | null>(null);
  const [days, setDays] = useState(30);
  const [filter, setFilter] = useState<Filter>("ALL");
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<"SCORE" | "SALES" | "PRICE" | "ORIGINAL">(
    "SCORE",
  );
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");
  const [salesUnavailable, setSalesUnavailable] = useState(false);
  const requestNumber = useRef(0);
  const [insightItemId, setInsightItemId] = useState<string | null>(null);
  const [insightLoading, setInsightLoading] = useState<string | null>(null);
  const [insightById, setInsightById] = useState<Record<string, ListingInsight>>({});
  const [insightError, setInsightError] = useState("");
  const insightRequest = useRef<AbortController | null>(null);
  const insightHeading = useRef<HTMLHeadingElement | null>(null);
  const [notFound, setNotFound] = useState(false);
  const [grouped, setGrouped] = useState(true);
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>({});

  const load = useCallback(
    async (refresh = false) => {
      const request = ++requestNumber.current;
      setRefreshing(refresh);
      setLoading(!refresh);
      setError("");

      try {
        const query = "days=" + days + (refresh ? "&refresh=1" : "");
        const [products, sales] = await Promise.allSettled([
          readListingPayload<ProductPayload>("/api/ml/products?" + query, "Falha ao carregar anúncios."),
          readListingPayload<SalesPayload>("/api/ml/sales?" + query, "Falha ao carregar indicadores de venda."),
        ]);
        if (request !== requestNumber.current) return;
        if (products.status === "rejected") throw products.reason;
        setData(products.value);
        setSales(sales.status === "fulfilled" ? sales.value : null);
        setSalesUnavailable(sales.status === "rejected");
      } catch (caught) {
        if (request === requestNumber.current) {
          setError(caught instanceof Error ? caught.message : "Falha ao carregar anúncios.");
        }
      } finally {
        if (request === requestNumber.current) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [days],
  );

  useEffect(() => {
    void load(false);
  }, [load]);

  // Atalho vindo de outras telas: /anuncios?item=MLB... já filtra e abre a análise.
  const [deepLinkDone, setDeepLinkDone] = useState(false);
  useEffect(() => {
    if (deepLinkDone || !data) return;
    setDeepLinkDone(true);
    const wanted = new URLSearchParams(window.location.search).get("item")?.trim().toUpperCase();
    if (!wanted) return;
    const match = data.products.find((p) => p.mlItemId.toUpperCase() === wanted);
    if (!match) {
      setNotFound(true);
      return;
    }
    setFilter("ALL");
    setQuery(match.mlItemId);
    setOpenGroups({});
    void toggleInsight(match);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, deepLinkDone]);

  useEffect(() => () => insightRequest.current?.abort(), []);
  useEffect(() => {
    if (!insightItemId || !insightHeading.current) return;
    insightHeading.current.focus({ preventScroll: true });
    insightHeading.current.scrollIntoView({ block: "nearest" });
  }, [insightItemId]);

  async function toggleInsight(item: Listing) {
    insightRequest.current?.abort();
    if (insightItemId === item.mlItemId) {
      setInsightItemId(null);
      setInsightLoading(null);
      document.getElementById("listing-edit-" + item.mlItemId)?.focus({ preventScroll: true });
      return;
    }

    setInsightItemId(item.mlItemId);
    setInsightError("");
    setInsightLoading(null);
    if (insightById[item.mlItemId]) return;
    const request = new AbortController();
    insightRequest.current = request;
    setInsightLoading(item.mlItemId);

    try {
      const response = await fetch(
        "/api/ml/listing-insights?id=" + encodeURIComponent(item.mlItemId),
        { cache: "no-store", signal: request.signal },
      );
      const payload = await response.json();
      if (request.signal.aborted) return;
      if (!response.ok) throw new Error(payload.error ?? "Falha ao analisar posição e mercado.");

      setInsightById((current) => ({ ...current, [item.mlItemId]: payload }));
    } catch (caught) {
      if (!request.signal.aborted) {
        setInsightError(caught instanceof Error ? caught.message : "Falha ao analisar posição e mercado.");
      }
    } finally {
      if (!request.signal.aborted) setInsightLoading(null);
    }
  }

  const normalizeSearch = (value: string) => value.trim().normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase("pt-BR");

  const listings = useMemo(() => {
    const normalized = normalizeSearch(query);

    const filtered = (data?.products ?? []).filter((item) => {
      if (filter === "ACTIVE" && item.status !== "active") return false;
      if (filter === "PAUSED" && item.status !== "paused") return false;
      if (filter === "CATALOG" && item.channel !== "CATALOG") return false;
      if (filter === "TRADITIONAL" && item.channel !== "TRADITIONAL") return false;
      if (filter === "SCORE_70" && item.score.total < 70) return false;

      if (!normalized) return true;

      return (
        [item.title, item.mlItemId, item.sku, item.userProductId, item.catalogProductId]
          .some(value => value != null && normalizeSearch(value).includes(normalized))
      );
    });

    return [...filtered].sort((a, b) => {
      if (sort === "SCORE") return b.score.total - a.score.total;
      if (sort === "SALES") return sold(b) - sold(a);
      if (sort === "PRICE") {
        return Number(b.currentPrice ?? 0) - Number(a.currentPrice ?? 0);
      }
      return 0;
    });
  }, [data, filter, query, sort]);

  // Mesmo produto em vários anúncios (cores, tamanhos de kit, repetidos) vira uma linha só.
  const groups = useMemo(() => groupListings(listings), [listings]);

  const metrics = useMemo(() => {
    const rows = data?.products ?? [];
    const scoreRows = rows.filter((item) => Number.isFinite(item.score.total));

    const averageScore = scoreRows.length
      ? Math.round(
          scoreRows.reduce((sum, item) => sum + item.score.total, 0) /
            scoreRows.length,
        )
      : 0;

    const withHealthyMargin = rows.filter(
      (item) =>
        item.health.decisionMarginPercent != null &&
        item.health.decisionMarginPercent >= 15,
    ).length;

    const catalogCount = rows.filter((item) => item.channel === "CATALOG").length;

    return {
      averageScore,
      healthyMargins: withHealthyMargin,
      catalogCount,
      scored: scoreRows.length,
    };
  }, [data]);

  const salesLabel = "Vendas " + days + "d" + (data?.periodComplete === false ? " *" : "");
  const mobileLabel = (text: string) => <span className="listing-mobile-label" aria-hidden="true">{text}</span>;

  function renderRow(item: Listing, variant = "", nested = false, repeated = false) {
                    const insight = insightById[item.mlItemId] ?? null;
                    const isOpen = insightItemId === item.mlItemId;
                    const isLoadingInsight =
                      insightLoading === item.mlItemId;

                    return (
                      <Fragment key={item.mlItemId}>
                        <tr role="row" className={nested ? "listing-member-row" : undefined}>
                          <td role="cell">
                            <div className="clean-product-cell">
                              {item.thumbnail ? (
                                <img src={item.thumbnail.replace(/^http:\/\//i, "https://")} alt="" loading="lazy" onError={event => { event.currentTarget.hidden = true; }} />
                              ) : (
                                <span className="clean-product-thumb">ML</span>
                              )}

                              <div>
                                <strong>{nested && variant ? variant : item.title}</strong>
                                <small>
                                  {item.sku || item.mlItemId}
                                  {repeated && <em className="listing-repeated" title="Outro anúncio tem exatamente o mesmo título">Repetido</em>}
                                </small>
                              </div>
                            </div>
                          </td>

                          <td role="cell">
                            {mobileLabel("Status")}
                            <span className={"listing-status " + item.status}>
                              {statusLabel(item.status)}
                            </span>
                          </td>

                          <td role="cell">
                            {mobileLabel("Preço")}
                            <strong className="listing-price">
                              {item.currentPrice == null
                                ? "—"
                                : money.format(item.currentPrice)}
                            </strong>
                          </td>

                          <td role="cell" className="num">{mobileLabel("Estoque")}{item.availableQuantity}</td>
                          <td role="cell" className="num">{mobileLabel(salesLabel)}{sold(item)}</td>

                          <td role="cell">
                            {mobileLabel("Margem")}
                            {item.health.decisionMarginPercent == null ? (
                              <span className="table-muted">{item.health.unitCost == null ? "Sem custo" : sold(item) > 0 ? "Margem pendente" : ("Sem venda em " + days + " dias")}</span>
                            ) : (
                              <span
                                className={
                                  item.health.decisionMarginPercent >= 15
                                    ? "margin-good"
                                    : "margin-bad"
                                }
                              >
                                {item.health.decisionMarginPercent.toLocaleString("pt-BR", { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%
                              </span>
                            )}
                          </td>

                          <td role="cell">
                            <div className="listing-row-actions">
                              <button
                                type="button"
                                className={
                                  "row-insight-button " +
                                  (isOpen ? "active" : "")
                                }
                                onClick={() => void toggleInsight(item)}
                                id={"listing-edit-" + item.mlItemId}
                                aria-expanded={isOpen}
                                aria-controls={isOpen ? "listing-detail-" + item.mlItemId : undefined}
                                aria-label={(isOpen ? "Fechar edição de " : "Editar ") + item.title}
                                title="Editar preço, estoque e status"
                              >
                                {isOpen ? "Fechar edição" : "Editar anúncio"}
                              </button>

                              {isOpen && <a className="row-improve-link" href={"/melhorar-anuncio?item=" + item.mlItemId} title="Título, ficha técnica e descrição com IA">
                                Editar conteúdo
                              </a>}

                              {isOpen && <a className="row-improve-link" href={"/assistente-anuncios?base=" + item.mlItemId} title="Novo anúncio com a mesma categoria, ficha, fotos e medidas">
                                Criar parecido
                              </a>}

                              {isOpen && item.permalink && (
                                <a
                                  className="row-external-link"
                                  href={item.permalink}
                                  target="_blank"
                                  rel="noreferrer"
                                  aria-label={"Abrir " + item.title}
                                >
                                  <span className="listing-desktop-external" aria-hidden="true">↗</span>
                                  <span className="listing-mobile-label" aria-hidden="true">Abrir no ML ↗</span>
                                </a>
                              )}
                            </div>
                          </td>
                        </tr>

                        {isOpen && (
                          <tr role="row" className="listing-insight-row">
                            <td role="cell" colSpan={7}>
                              <div className="listing-insight-panel" id={"listing-detail-" + item.mlItemId}>
                                  <h3 ref={insightHeading} tabIndex={-1} className="listing-edit-heading">Editar {item.title}</h3>
                                  <p className="listing-reference">{[item.mlItemId, listingType(item.listingTypeId), channelLabel(item.channel), item.listingCreatedAt ? "Desde " + new Date(item.listingCreatedAt).toLocaleDateString("pt-BR") : null, "Pontuação " + item.score.total + "/100"].filter(Boolean).join(" · ")}</p>
                                  <ListingInsightPanel
                                    item={item}
                                    insight={insight ?? null}
                                    onEdited={(patch) =>
                                      setData((current) =>
                                        current
                                          ? { ...current, products: current.products.map((p) => (p.mlItemId === item.mlItemId ? { ...p, ...patch } : p)) }
                                          : current,
                                      )
                                    }
                                  />
                                  {isLoadingInsight && <p className="listing-insight-loading" role="status">Consultando dados de mercado… As opções de edição já estão disponíveis.</p>}
                                  {!isLoadingInsight && insightError && !insight && <p className="notice-warn" role="status">{insightError} Você ainda pode revisar a edição deste anúncio.</p>}
                              </div>
                            </td>
                          </tr>
                        )}
                      </Fragment>
                    );
  }

  const activePercent =
    data && data.summary.total > 0
      ? (data.summary.active / data.summary.total) * 100
      : 0;

  return (
    <section className="listings-page">
      <header className="page-header clean-page-header">
        <div>
          <h1>Anúncios</h1>
        </div>

        <div className="page-header-actions">
          <a className="vr-btn" href="/assistente-anuncios">Criar anúncio</a>
          <select
            className="clean-select"
            value={days}
            onChange={(event) => setDays(Number(event.target.value))}
            aria-label="Período"
          >
            <option value={7}>Últimos 7 dias</option>
            <option value={30}>Últimos 30 dias</option>
            <option value={90}>Últimos 90 dias</option>
          </select>

          <button
            type="button"
            className="clean-secondary"
            disabled={refreshing}
            onClick={() => void load(true)}
          >
            {refreshing ? "Atualizando..." : "Atualizar dados"}
          </button>
        </div>
      </header>

      {loading && <div className="clean-loading">Carregando anúncios...</div>}
      {notFound && <p className="notice-warn" role="status">O anúncio do atalho não apareceu na lista desta conta. Você pode buscar pelo ID ou atualizar os dados.</p>}
      {error && <div className="error" role="alert">{error}</div>}
      {data?.catalogSync && <CatalogSyncStatus sync={data.catalogSync} />}
      {salesUnavailable && <p className="notice-warn" role="status">Os indicadores gerais de vendas não carregaram. A lista de anúncios continua disponível.</p>}

      {data && (
        <>
          <details className="work-details"><summary>Indicadores dos anúncios</summary>
          <section className="listing-overview-grid">
            <div className="listing-overview-stack">
              <article className="clean-kpi-card listing-kpi-compact">
                <span>Total de anúncios</span>
                <strong>{data.summary.total}</strong>
                <small>{metrics.catalogCount} em catálogo</small>
              </article>

              <article className="clean-kpi-card listing-kpi-compact">
                <span>Anúncios ativos</span>
                <strong>{data.summary.active}</strong>
                <small>{activePercent.toLocaleString("pt-BR", { minimumFractionDigits: 1, maximumFractionDigits: 1 })}% do total</small>
              </article>
            </div>

            <article className="clean-kpi-card listing-kpi-feature">
              <div>
                <span>Ticket médio</span>
                <strong>
                  {sales ? money.format(sales.summary.averageTicket) : "—"}
                </strong>
                <small>
                  {sales
                    ? sales.summary.orders + " pedido(s) no período"
                    : "aguardando vendas"}
                </small>
              </div>
            </article>

            <article className="clean-kpi-card listing-score-card">
              <div className="listing-score-head">
                <div>
                  <span>Score médio dos anúncios</span>
                  <small>{metrics.scored} anúncio(s) avaliados</small>
                </div>
                <span className={"table-status " + scoreTone(metrics.averageScore)}>
                  {metrics.averageScore >= 75
                    ? "Saudável"
                    : metrics.averageScore >= 55
                      ? "Atenção"
                      : "Revisar"}
                </span>
              </div>

              <div
                className="score-dial"
                style={
                  {
                    "--score": metrics.averageScore,
                  } as React.CSSProperties
                }
              >
                <div>
                  <strong>{metrics.averageScore}</strong>
                  <span>/100</span>
                </div>
              </div>

              <p>
                {metrics.healthyMargins} anúncio(s) com margem conhecida de 15%+.
              </p>
            </article>
          </section>
          <footer className="table-footer-note">
              <span>
                O score Radar combina status, custo cadastrado, margem, vendas
                recentes, cobertura de estoque e visibilidade. Não mistura
                períodos incompatíveis para estimar conversão.
              </span>
            </footer>
          </details>

          <section className="clean-panel products-table-panel listings-panel">
            <div className="products-table-toolbar">
              <div>
                <strong>Lista de anúncios</strong>
                <span className="num">{listings.length}</span>
                {groups.length < listings.length && (
                  <small className="listing-group-count">em {groups.length} produtos</small>
                )}
              </div>

              <div className="products-table-actions listings-toolbar-actions">
                <input
                  value={query}
                  onChange={(event) => { setQuery(event.target.value); setOpenGroups({}); setNotFound(false); }}
                  placeholder="Buscar título, ID ou SKU"
                  aria-label="Buscar anúncios"
                  type="search"
                />

                <select
                  value={filter}
                  onChange={(event) => setFilter(event.target.value as Filter)}
                  aria-label="Filtrar anúncios"
                >
                  <option value="ALL">Todos</option>
                  <option value="ACTIVE">Ativos</option>
                  <option value="PAUSED">Pausados</option>
                  <option value="CATALOG">Catálogo</option>
                  <option value="TRADITIONAL">Tradicional</option>
                  <option value="SCORE_70">Score 70+</option>
                </select>

                <select
                  value={sort}
                  onChange={(event) =>
                    setSort(
                      event.target.value as
                        | "SCORE"
                        | "SALES"
                        | "PRICE"
                        | "ORIGINAL",
                    )
                  }
                  aria-label="Ordenar anúncios"
                >
                  <option value="SCORE">Melhor pontuação</option>
                  <option value="SALES">Mais vendidos</option>
                  <option value="PRICE">Maior preço</option>
                  <option value="ORIGINAL">Ordem original</option>
                </select>

                <label className="listing-group-toggle">
                  <input type="checkbox" checked={grouped} onChange={(e) => setGrouped(e.target.checked)} />
                  <span>Juntar produtos iguais</span>
                </label>
              </div>
            </div>

            <div className="clean-table-wrap">
              <table role="table" aria-label="Anúncios da conta" className="clean-table listings-table">
                <thead role="rowgroup">
                  <tr role="row">
                    <th role="columnheader" scope="col">Anúncio</th>
                    <th role="columnheader" scope="col">Status</th>
                    <th role="columnheader" scope="col">Preço</th>
                    <th role="columnheader" scope="col">Estoque</th>
                    <th role="columnheader" scope="col" title={data.periodComplete === false ? "Histórico deste período ainda não está todo importado: o número pode estar menor. Atualize as vendas." : undefined}>
                      {salesLabel}
                    </th>
                    <th role="columnheader" scope="col">Margem</th>
                    <th role="columnheader" scope="col" aria-label="Ações" />
                  </tr>
                </thead>

                <tbody role="rowgroup">
                  {listings.length === 0 && (
                    <tr role="row" className="listing-empty-row">
                      <td role="cell" colSpan={7}>
                        <div className="empty-result">
                          <strong>
                            {data.products.length === 0
                              ? "Nenhum anúncio sincronizado"
                              : "Nenhum anúncio com esses filtros"}
                          </strong>
                          <span>
                            {data.products.length === 0
                              ? data.catalogSync?.state === "FRESH"
                                ? "O Mercado Livre não retornou anúncios que ainda possam ser gerenciados."
                                : "Não há anúncios guardados para exibir. Confira a situação da atualização acima."
                              : "Ajuste a busca, o filtro ou a ordenação para ver mais resultados."}
                          </span>
                          {data.products.length > 0 && <button type="button" className="clean-secondary" onClick={() => {
                            setQuery(""); setFilter("ALL"); setOpenGroups({});
                          }}>Limpar filtros</button>}
                        </div>
                      </td>
                    </tr>
                  )}
                  {grouped
                    ? groups.map((g) => {
                        if (g.members.length === 1) return renderRow(g.members[0].item);
                        const items = g.members.map((m) => m.item);
                        const open = openGroups[g.key] ?? query.trim() !== "";
                        const prices = items.map((i) => i.currentPrice).filter((v): v is number => v != null);
                        const min = prices.length ? Math.min(...prices) : null;
                        const max = prices.length ? Math.max(...prices) : null;
                        const active = items.filter((i) => i.status === "active").length;
                        const margins = items.map((i) => i.health.decisionMarginPercent).filter((v): v is number => v != null);
                        const lead = items.find((i) => i.thumbnail) ?? items[0];
                        const pct = (v: number) => v.toLocaleString("pt-BR", { maximumFractionDigits: 1 }) + "%";
                        return (
                          <Fragment key={"g-" + g.key}>
                            <tr role="row" className={"listing-group-row" + (open ? " is-open" : "")}>
                              <td role="cell">
                                <button type="button" className="listing-group-head" aria-expanded={open} onClick={() => setOpenGroups((o) => ({ ...o, [g.key]: !open }))}>
                                  {lead.thumbnail ? (
                                    <img src={lead.thumbnail.replace(/^http:\/\//i, "https://")} alt="" loading="lazy" onError={(event) => { event.currentTarget.hidden = true; }} />
                                  ) : (
                                    <span className="clean-product-thumb">ML</span>
                                  )}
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
                              <td role="cell">
                                {mobileLabel("Status")}
                                <span className={"listing-status " + (active ? "active" : "paused")}>
                                  {active === items.length ? "Todos ativos" : active + " de " + items.length + " ativos"}
                                </span>
                              </td>
                              <td role="cell">
                                {mobileLabel("Preço")}
                                <strong className="listing-price">
                                  {min == null ? "—" : min === max ? money.format(min) : money.format(min) + " a " + money.format(max!)}
                                </strong>
                              </td>
                              <td role="cell" className="num">{mobileLabel("Estoque")}{items.reduce((s, i) => s + i.availableQuantity, 0)}</td>
                              <td role="cell" className="num">{mobileLabel(salesLabel)}{items.reduce((s, i) => s + sold(i), 0)}</td>
                              <td role="cell">
                                {mobileLabel("Margem")}
                                {margins.length === 0 ? (
                                  <span className="table-muted">{!items.some((i) => i.health.unitCost != null) ? "Sem custo" : items.some((i) => sold(i) > 0) ? "Margem pendente" : ("Sem venda em " + days + " dias")}</span>
                                ) : (
                                  <span className={Math.min(...margins) >= 15 ? "margin-good" : "margin-bad"}>
                                    {Math.min(...margins) === Math.max(...margins) ? pct(margins[0]) : pct(Math.min(...margins)) + " a " + pct(Math.max(...margins))}
                                  </span>
                                )}
                              </td>
                              <td role="cell">
                                <button type="button" className="row-insight-button" onClick={() => setOpenGroups((o) => ({ ...o, [g.key]: !open }))}>
                                  {open ? "Recolher" : "Ver " + items.length}
                                </button>
                              </td>
                            </tr>
                            {open && g.members.map((m) => renderRow(m.item, m.variant, true, m.repeated))}
                          </Fragment>
                        );
                      })
                    : listings.map((item) => renderRow(item))}
                </tbody>
              </table>
            </div>


          </section>
        </>
      )}
    </section>
  );
}
