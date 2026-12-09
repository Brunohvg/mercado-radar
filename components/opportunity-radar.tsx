"use client";

import { parseOpportunityReferenceIds } from "@/lib/competitor-analysis";
import { matchesOpportunitySearch } from "@/lib/opportunity-relevance";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { assessMarket } from "@/lib/market-assessment";
import {
  DEFAULT_FILTERS,
  EMPTY_TOGGLES,
  activeFilterCount,
  applyFilters,
  availability,
  countToggle,
  countWith,
  sortItems,
  type FilterState,
  type SortKey,
  type ToggleKey,
} from "@/lib/opportunity-filters";

type Demand = "BAIXA" | "MEDIA" | "ALTA" | "EXCELENTE";
type Evidence = "LOW" | "MEDIUM" | "HIGH";
type Rhythm = "MEDIDO" | "VIDA" | null;

type Opportunity = {
  id: string;
  title: string;
  price: number | null;
  thumbnail: string | null;
  permalink: string | null;
  categoryId: string | null;
  sellerId: string | null;
  listingTypeId: string | null;
  freeShipping: boolean;
  logisticType: string | null;
  shippingMode: string | null;
  catalogProductId: string | null;
  userProductId: string | null;
  searchPosition: number;
  similarityPercent: number;
  soldQuantity: number;
  visits: number | null;
  dateCreated: string | null;
  gapToMedian: number | null;
  score: number;
  demandLabel: Demand | null;
  scorePartial?: boolean;
  rhythm?: Rhythm;
  measurementDays?: number | null;
  evidence: Evidence;
  salesPerDay: number | null;
  salesPerMonth: number | null;
  visitsPerDay: number | null;
  revenuePerDay: number | null;
  revenuePerMonth: number | null;
  ageDays: number | null;
  bestSellerPosition: number | null;
  scoreComponents: {
    demand: number;
    velocity: number;
    relevance: number;
    price: number;
    logistics: number;
    evidence: number;
  };
  sources: {
    discovery?: string;
    price: string;
    soldQuantity: string;
    visits: string;
  };
};

function marketReading(item: Opportunity) {
  const product = {
    id: item.id,
    price: item.price,
    soldLower:
      item.sources.soldQuantity === "UNAVAILABLE" ? null : item.soldQuantity,
    soldHasPlus: false,
    bestSellerLabel:
      item.bestSellerPosition != null
        ? `${item.bestSellerPosition}º mais vendido`
        : null,
  };
  const measured = item.rhythm === "MEDIDO" && item.measurementDays != null;
  const lifetime =
    item.rhythm === "VIDA" && item.sources.soldQuantity !== "CATALOG_PRODUCT";
  return assessMarket(
    product,
    measured || lifetime
      ? {
          id: item.id,
          estimate: {
            method: measured ? "HISTORICO" : "VIDA",
            windowDays: item.measurementDays,
            salesPerDay: { value: item.salesPerDay },
            ageDays: { value: item.ageDays, source: "API" },
            sold: { lower: product.soldLower, exact: true },
          },
        }
      : null,
  );
}

type SearchPayload = {
  bestSellers?: Array<{ position: number; id: string; kind: string; own?: boolean; title: string; price: number | null; thumbnail: string | null; permalink: string | null; soldQuantity: number | null }>;
  bestSellersBand?: { count: number; p25: number; median: number; p75: number } | null;
  marketStatus?: "AVAILABLE" | "RESTRICTED" | "UNAVAILABLE";
  sources?: { captures: number; direct: number; links: number;
    catalog: { status: string; matching: number; offers: number } };
  manual?: {requested:number; accepted:number};
  observed?: Array<{permalink?: string | null; id: string; title: string; price: number; source:string; at: string; daily:number|null; days:number|null; seller: string | null}>;
  generatedAt: string;
  query: string;
  category: {
    id: string | null;
    name: string | null;
    source: "USER" | "PREDICTED" | "CATALOG";
  };
  summary: {
    comparableCount: number;
    uniqueSellers: number;
    competitionLevel: "BAIXA" | "MEDIA" | "ALTA";
    minimum: number | null;
    p25: number | null;
    median: number | null;
    p75: number | null;
    maximum: number | null;
    average: number | null;
    freeShippingPercent: number;
    fullPercent: number;
    flexPercent: number;
    catalogPercent: number;
    highEvidenceCount: number;
    exactPricePercent: number;
    medianEstimatedSalesPerMonth: number | null;
    medianEstimatedRevenuePerMonth: number | null;
  } | null;
  opportunities: Opportunity[];
  source?: "CATALOG_SEARCH";
  extensionRecommended?: boolean;
  extensionMessage?: string;
  message?: string;
  methodology?: {
    exact: string;
    estimated: string;
    score: string;
  };
};

type Trend = {
  keyword: string;
  position: number;
};

const money = new Intl.NumberFormat("pt-BR", {
  style: "currency",
  currency: "BRL",
});

const compactMoney = new Intl.NumberFormat("pt-BR", {
  style: "currency",
  currency: "BRL",
  notation: "compact",
  maximumFractionDigits: 1,
});

const SORT_LABELS: Record<SortKey, string> = {
  SCORE: "Prioridade da busca",
  SALES: "Mais vendas por mês",
  REVENUE: "Maior receita projetada/mês",
  NEWEST: "Mais novos",
  PRICE_ASC: "Menor preço",
  SEARCH_POSITION: "Posição na busca",
  BEST_SELLER: "Ranking de mais vendidos",
};

const COMPONENT_LABEL: Record<keyof Opportunity["scoreComponents"], string> = {
  demand: "demanda",
  velocity: "vendas acumuladas",
  relevance: "relevância",
  price: "preço",
  logistics: "logística",
  evidence: "confiança dos dados",
};

function scoreExplanation(item: Opportunity) {
  const entries = Object.entries(item.scoreComponents) as Array<
    [keyof Opportunity["scoreComponents"], number]
  >;
  const usable = item.scorePartial
    ? entries.filter(([key]) => key !== "demand" && key !== "velocity")
    : entries;
  const sorted = [...usable].sort((a, b) => b[1] - a[1]);
  const best = sorted.slice(0, 2).map(([k, v]) => `${COMPONENT_LABEL[k]} ${v}`);
  const worst = sorted[sorted.length - 1];
  const lines = [
    item.scorePartial
      ? `Nota parcial (${item.score} de 100): este anúncio não tem vendas conhecidas, então a nota usa só relevância, preço, logística e confiança, com teto de 60.`
      : `Nota ${item.score} de 100: combina demanda, vendas acumuladas, relevância, preço, logística e confiança dos dados.`,
    `Pontos fortes: ${best.join(", ")}.`,
  ];
  if (worst && worst[1] < 50)
    lines.push(`Ponto fraco: ${COMPONENT_LABEL[worst[0]]} ${worst[1]}.`);
  return lines;
}

function gapPill(gap: number | null) {
  if (gap == null) return null;
  const rounded = Math.round(gap);
  if (Math.abs(gap) < 3) return { tone: "flat", text: "na mediana" };
  if (gap < 0)
    return { tone: "below", text: `${Math.abs(rounded)}% abaixo da mediana` };
  return {
    tone: gap >= 25 ? "above" : "flat",
    text: `${rounded}% acima da mediana`,
  };
}

function formatAge(days: number) {
  if (days >= 730) return `${Math.floor(days / 365)} anos`;
  if (days >= 365) return "1 ano";
  if (days >= 60) return `${Math.round(days / 30)} meses`;
  return `${days} dias`;
}

const SCORE_OPTIONS = [50, 65, 80];
const RELEVANCE_OPTIONS = [50, 70, 85];
const SALES_OPTIONS = [10, 30, 100, 300];
const REVENUE_OPTIONS = [1000, 5000, 10000, 50000];
const AGE_OPTIONS = [90, 180, 365, 730];

const TOGGLES: Array<{ key: ToggleKey; label: string }> = [
  { key: "freeShipping", label: "Frete grátis" },
  { key: "catalog", label: "Catálogo" },
  { key: "full", label: "Full" },
  { key: "flex", label: "Flex" },
  { key: "bestSeller", label: "Mais vendidos da categoria" },
  { key: "measured", label: "Com ritmo medido" },
  { key: "highEvidence", label: "Alta confiança" },
];

export function OpportunityRadar({ discovery }: { discovery?: React.ReactNode }) {
  const [query, setQuery] = useState("");
  const [data, setData] = useState<SearchPayload | null>(null);
  const [trends, setTrends] = useState<Trend[]>([]);
  const [categoryTrends, setCategoryTrends] = useState<Array<{ categoryId: string; name: string | null; keywords: string[] }>>([]);
  const [loading, setLoading] = useState(false);
  const [trendsLoading, setTrendsLoading] = useState(false);
  const [ideasOpen, setIdeasOpen] = useState(false);
  const [trendsLoaded, setTrendsLoaded] = useState(false);
  const [error, setError] = useState("");
  const [monitored, setMonitored] = useState<Set<string>>(new Set());
  const [referenceText, setReferenceText] = useState("");
  const [referenceError, setReferenceError] = useState("");
  const [referenceOpen, setReferenceOpen] = useState(false);
  const [observedOrder, setObservedOrder] = useState<"original" | "lowest" | "highest">("original");
  const [monitoringId, setMonitoringId] = useState<string | null>(null);

  const [filters, setFilters] = useState<FilterState>(DEFAULT_FILTERS);
  const [sort, setSort] = useState<SortKey>("SCORE");
  const [filtersOpen, setFiltersOpen] = useState(false);
  const searchController = useRef<AbortController | null>(null);

  useEffect(() => () => searchController.current?.abort(), []);

  const searchRun = useRef(0);
  const runSearch = useCallback(async (term: string, references: string[] = []) => {
    const normalized = term.trim();
    if (normalized.length < 2) {
      setError("Digite pelo menos 2 caracteres para pesquisar.");
      return;
    }

    const run = ++searchRun.current;
    searchController.current?.abort();
    const controller = new AbortController();
    searchController.current = controller;
    if (!references.length) {
      setReferenceText("");
      setReferenceOpen(false);
    }
    setReferenceError("");
    setQuery(normalized);
    setLoading(true);
    setData(null);
    setError("");

    try {
      const response = await fetch("/api/ml/opportunity-search", {
        method: "POST",
        signal: controller.signal,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          query: normalized,
          limit: 24,
          ...(references.length ? {referenceIds: references} : {}),
        }),
      });

      const payload = await response.json();
      if (controller.signal.aborted || run !== searchRun.current) return;

      if (!response.ok) {
        throw new Error(payload.error ?? "Falha ao pesquisar oportunidades.");
      }

      setData(payload);
      setQuery(normalized);
      setFilters(DEFAULT_FILTERS);
      setSort("SCORE");

      const url = new URL(window.location.href);
      url.searchParams.set("q", normalized);
      window.history.replaceState({}, "", url);
    } catch (caught) {
      if (controller.signal.aborted || run !== searchRun.current) return;
      setError(
        caught instanceof Error
          ? caught.message
          : "Falha ao pesquisar oportunidades.",
      );
    } finally {
      if (run === searchRun.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;

    async function loadMonitored() {
      try {
        const response = await fetch("/api/monitoring/watchlist", {
          cache: "no-store",
        });
        const payload = await response.json();
        if (!cancelled && response.ok) {
          setMonitored(
            new Set(
              (payload.items ?? []).map(
                (item: { mlItemId: string }) => item.mlItemId,
              ),
            ),
          );
        }
      } catch {
        // Monitoring is optional for opportunity discovery.
      }
    }

    void loadMonitored();

    const entry = new URLSearchParams(window.location.search);
    const initialQuery = entry.get("q")?.trim();

    if (initialQuery) {
      setQuery(initialQuery);
      void runSearch(initialQuery);
    } else if (entry.get("explorar") === "1") {
      setIdeasOpen(true);
    }

    return () => {
      cancelled = true;
    };
  }, [runSearch]);

  useEffect(() => {
    if (!ideasOpen || trendsLoaded) return;
    const controller = new AbortController();
    setTrendsLoading(true);
    void fetch("/api/ml/opportunity-trends", { cache: "no-store", signal: controller.signal })
      .then(async (response) => response.ok ? await response.json() : null)
      .then((payload) => {
        if (!controller.signal.aborted) {
          setTrendsLoading(false);
          setTrends(payload?.trends ?? []);
          setCategoryTrends(payload?.categoryTrends ?? []);
          setTrendsLoaded(true);
        }
      })
      .catch(() => { if (!controller.signal.aborted) { setTrendsLoading(false); setTrendsLoaded(true); } })
      .finally(() => { if (!controller.signal.aborted) setTrendsLoading(false); });
    return () => controller.abort();
  }, [ideasOpen, trendsLoaded]);

  function clearSearch() {
    ++searchRun.current;
    searchController.current?.abort();
    setQuery("");
    setReferenceText("");
    setReferenceOpen(false);
    setObservedOrder("original");
    setReferenceError("");
    setData(null);
    setError("");
    setLoading(false);
    setIdeasOpen(false);
    const url = new URL(window.location.href);
    url.searchParams.delete("q");
    url.searchParams.delete("explorar");
    window.history.replaceState({}, "", url);
  }

  const all = useMemo(() => data?.opportunities ?? [], [data]);
  const avail = useMemo(() => availability(all), [all]);

  const filtered = useMemo(
    () => sortItems(applyFilters(all, filters), sort),
    [all, filters, sort],
  );

  const columns = useMemo(() => {
    const sold = all.some((i) => i.soldQuantity > 0);
    const visits = all.some((i) => i.visitsPerDay != null);
    return {
      sales: avail.sales,
      revenue: avail.revenue,
      sold,
      visits: !sold && visits,
    };
  }, [all, avail]);
  const hasAnyColumn =
    columns.sales || columns.revenue || columns.sold || columns.visits;

  // se a ordenação escolhida deixar de ter dado (nova busca), volta para a nota
  const sortOptions = (Object.keys(SORT_LABELS) as SortKey[]).filter((key) => {
    if (key === "SALES") return avail.sales;
    if (key === "REVENUE") return avail.revenue;
    if (key === "NEWEST") return avail.age;
    if (key === "BEST_SELLER") return avail.bestSeller;
    return true;
  });
  const activeSort = sortOptions.includes(sort) ? sort : "SCORE";
  const activeCount = activeFilterCount(filters);

  function patch(next: Partial<FilterState>) {
    setFilters((current) => ({ ...current, ...next }));
  }

  function toggle(key: ToggleKey) {
    setFilters((current) => ({
      ...current,
      toggles: { ...current.toggles, [key]: !current.toggles[key] },
    }));
  }

  function resetFilters() {
    setFilters({ ...DEFAULT_FILTERS, toggles: { ...EMPTY_TOGGLES } });
    setSort("SCORE");
  }

  async function monitorOpportunity(item: Opportunity) {
    if (monitored.has(item.id)) return;

    setMonitoringId(item.id);
    setError("");

    try {
      const response = await fetch("/api/monitoring/watchlist", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          itemId: item.id,
          referenceId: data?.query ?? item.title,
        }),
      });
      const payload = await response.json();

      if (!response.ok) {
        throw new Error(
          payload.error ?? "Falha ao adicionar ao monitoramento.",
        );
      }

      setMonitored((current) => {
        const next = new Set(current);
        next.add(item.id);
        return next;
      });
    } catch (caught) {
      setError(
        caught instanceof Error
          ? caught.message
          : "Falha ao adicionar ao monitoramento.",
      );
    } finally {
      setMonitoringId(null);
    }
  }

  function thresholdOptions(
    values: number[],
    field: "scoreMin" | "relevanceMin" | "salesMin" | "revenueMin",
    format: (v: number) => string,
  ) {
    return values.map((v) => {
      const count = countWith(all, filters, { [field]: v });
      return (
        <option
          key={v}
          value={v}
          disabled={count === 0 && filters[field] !== v}
        >
          {format(v)} ({count})
        </option>
      );
    });
  }

  const summary = data?.summary ?? null;
  const measuredCount = all.filter((i) => i.rhythm === "MEDIDO").length;
  const observedCount = data?.observed?.length ?? 0;
  const observedOffers = [...(data?.observed ?? [])];
  if (observedOrder !== "original")
    observedOffers.sort((a, b) => observedOrder === "lowest" ? a.price - b.price : b.price - a.price);
  const comparableBest = data?.bestSellers?.filter((row) => row.price != null && row.price > 0 &&
    !row.own && matchesOpportunitySearch(data.query, row.title)) ?? [];
  const offers = new Set([...all.map((item) => item.id), ...(data?.observed ?? []).map((item) => item.id),
    ...comparableBest.map((item) => item.id)]).size;
  const narrowSample = offers > 0 && offers < 3;
  const liveObserved = data?.observed?.some((row) => row.daily != null) ?? false;
  const lookupBlocked = data?.marketStatus === "RESTRICTED";
  const manual = data?.manual;
  const directSearch = data ? "https://lista.mercadolivre.com.br/" + encodeURIComponent(data.query.trim().replace(/\s+/g, "-")) : "";
  function refreshOffers() {
    if (!data) return;
    let ids: string[] = [];
    if (manual?.requested) {
      try { ids = parseOpportunityReferenceIds(referenceText); } catch { /* refresh the search anyway */ }
    }
    void runSearch(data.query, ids);
  }

  return (
    <section className="opportunity-page">
      <header className="page-header clean-page-header opportunity-page-header">
        <div>
          <p className="vr-eyebrow">Oportunidades</p>
          <h1>O que vale estudar para revender</h1>
          <p className="opp-lead">Pesquise um produto para ver preços de ofertas parecidas e entender o que falta confirmar antes de comprar estoque.</p>
        </div>
      </header>

      <section className="opportunity-search-panel">
        <form
          className="opportunity-search-form"
          onSubmit={(event) => {
            event.preventDefault();
            void runSearch(query);
          }}
        >
          <div className="opportunity-search-input-wrap">
            <svg
              width="19"
              height="19"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              aria-hidden="true"
            >
              <circle cx="11" cy="11" r="6" />
              <path d="m16 16 4 4" />
            </svg>
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Ex.: ilhós nº 54 Baxmann, pistola cola quente 20W..."
              aria-label="Pesquisar oportunidade"
            />
          </div>
          <button type="submit" className="primary" disabled={loading}>
            {loading ? "Lendo mercado..." : "Pesquisar"}
          </button>
          {(data || query || error) && <button type="button" className="clean-secondary" onClick={clearSearch}>Limpar busca</button>}
        </form>
      </section>

      {!loading && !data && !error && !query && <details className="clean-panel opp-discovery" open={ideasOpen} onToggle={(event) => setIdeasOpen(event.currentTarget.open)}>
        <summary>Explorar ideias sem um produto em mente</summary>
        <p>Termos em alta são sugestões para pesquisar, não indicações de compra.</p>
        {ideasOpen && <>
        {discovery}
        <div className="opportunity-trends">
          <span>
            {trendsLoading ? "Lendo tendências..." : "Em alta no Mercado Livre"}
          </span>
          {!trendsLoading &&
            trends.slice(0, 8).map((trend) => (
              <button
                type="button"
                key={trend.keyword}
                onClick={() => void runSearch(trend.keyword)}
              >
                <b>{trend.position}</b>
                {trend.keyword}
              </button>
            ))}
          {!trendsLoading && trends.length === 0 && (
            <small>
              Tendências indisponíveis agora. A pesquisa funciona normalmente.
            </small>
          )}
        </div>
        {!trendsLoading && categoryTrends.map((c) => (
          <div className="opportunity-trends is-yours" key={c.categoryId}>
            <span>Em alta {c.name ? "em " + c.name : "na sua categoria"}</span>
            {c.keywords.map((keyword) => (
              <button type="button" key={keyword} onClick={() => void runSearch(keyword)}>{keyword}</button>
            ))}
          </div>
        ))}
        </>}
      </details>}

      {error && (
        <div className="error opportunity-error" role="alert">
          {error}
        </div>
      )}

      {loading && (
        <section
          className="opportunity-loading-grid"
          aria-live="polite"
          aria-label="Lendo o mercado"
        >
          <div className="opportunity-loading-card" />
          <div className="opportunity-loading-card" />
          <div className="opportunity-loading-card" />
        </section>
      )}

      {!loading && data && <section className="clean-panel opp-decision" aria-labelledby="opp-decision-title">
        <div>
          <p className="vr-eyebrow">Sua pesquisa · {data.query}</p>
          <h2 id="opp-decision-title">{!offers ? "Nenhuma oferta confirmada no Radar" : narrowSample ? "Há preços, mas a amostra é pequena" : "Há ofertas para comparar"}</h2>
          <p>{offers ? `${offers} ${offers === 1 ? "oferta parecida" : "ofertas parecidas"} na amostra. ` : ""}
            {offers ? (measuredCount || liveObserved ? "Parte da amostra tem histórico de vendas." : "Ainda não há histórico recente suficiente para confirmar o ritmo de vendas.")
              : lookupBlocked ? "O Mercado Livre não liberou a busca aberta para o Radar. Isso não quer dizer que o produto não exista." :
                data.message ?? "Não consegui confirmar ofertas comparáveis."}</p>
          {!!manual?.requested && <p role="status">{manual.accepted} de {manual.requested} links entraram na comparação.
            {manual.accepted < manual.requested ? " Os demais não tinham preço confirmado, estavam indisponíveis ou não batiam com a busca." : ""}</p>}
          {offers > 0 && <p>Antes de comprar, compare embalagens iguais, confirme o custo do fornecedor e calcule o lucro.</p>}
          {data.sources && <details className="opp-source-details">
            <summary>De onde vieram os preços?</summary>
            <p>Busca geral do Mercado Livre: {lookupBlocked ? "acesso negado para esta integração" :
              data.marketStatus === "AVAILABLE" ? `${data.sources.direct} ofertas aceitas` : "indisponível"}.</p>
            <p>Capturas recentes: {data.sources.captures} · Links conferidos: {data.sources.links}.</p>
            <p>Catálogo: {data.sources.catalog.status === "UNAVAILABLE" ? "consulta indisponível" :
              data.sources.catalog.status === "NOT_CHECKED" ? "não consultado" :
              `${data.sources.catalog.matching} fichas compatíveis e ${data.sources.catalog.offers} ofertas com preço`}.</p>
          </details>}
        </div>
        <div className="vr-actions">
          {offers > 0 && <a className="clean-primary" href={observedCount ? "#opp-observed" : summary ? "#opp-comparables" : "#opp-best-title"}>Ver ofertas e preços</a>}
          {offers > 0 && <button type="button" className="clean-secondary" onClick={refreshOffers}>Atualizar ofertas</button>}
          {!offers && <>
            <a className="clean-primary" href={directSearch} target="_blank" rel="noreferrer">Ver busca no Mercado Livre ↗</a>
            <button type="button" className="clean-secondary" aria-expanded={referenceOpen} aria-controls="opp-reference-links"
              onClick={() => setReferenceOpen(open => !open)}>Comparar por link</button>
          </>}
          {offers > 0 && <details className="opp-more-actions">
            <summary>Mais opções</summary>
            <div>
              {offers >= 3 && <a href={"/onde-comprar?q=" + encodeURIComponent(data.query)}>Cotar fornecedores</a>}
              <a href={directSearch} target="_blank" rel="noreferrer">Ver busca no Mercado Livre ↗</a>
              <button type="button" aria-expanded={referenceOpen} aria-controls="opp-reference-links"
                onClick={() => setReferenceOpen(open => !open)}>Comparar por link</button>
            </div>
          </details>}
        </div>
      </section>}

      {!loading && data && referenceOpen && (
        <form id="opp-reference-links" className="clean-panel opp-recovery" onSubmit={event => {
          event.preventDefault();
          try { void runSearch(data.query, parseOpportunityReferenceIds(referenceText)); }
          catch (error) { setReferenceError((error as Error).message); }
        }}>
          <h2>Comparar anúncios pelo link</h2>
          <label htmlFor="opp-reference-text">Cole links completos ou códigos MLB, um por linha (até 8).</label>
          <textarea id="opp-reference-text" rows={3} maxLength={12000} value={referenceText}
            onChange={event => { setReferenceText(event.target.value); setReferenceError(""); }} />
          {referenceError && <p role="alert">{referenceError}</p>}
          <div className="vr-actions"><button className="clean-primary" type="submit">Conferir ofertas</button></div>
        </form>
      )}

      {!loading && data && !offers && (
        <section className="clean-panel opp-recovery" aria-label="Buscar com a extensão do Radar">
          <h2>Traga os anúncios que aparecem na busca do Mercado Livre</h2>
          <p>Abra a busca no Mercado Livre. Na página dos resultados, a barra da extensão mostra se os preços chegaram, se falta conectar ou se a leitura falhou. O selo “Mercado Livre conectado” aqui não confirma essa captura.</p>
          <p>Depois que a barra confirmar o envio, clique em <strong>Ver no Radar</strong> lá ou atualize as ofertas aqui. <a href="/extensao">Ver conexão da extensão</a></p>
          <div className="vr-actions"><button type="button" className="clean-secondary" onClick={refreshOffers}>Atualizar ofertas</button></div>
        </section>
      )}

      {!loading && data && observedCount > 0 && (
        <section id="opp-observed" className="clean-panel opp-observed" aria-labelledby="opp-observed-title">
          <header className="opp-observed-header">
            <div>
              <span className="opp-observed-count">{observedCount} {observedCount === 1 ? "oferta" : "ofertas"}</span>
              <h2 id="opp-observed-title">Preços encontrados</h2>
              <p>Preço do anúncio inteiro. Confira quantidade e metragem antes de comparar.</p>
            </div>
            {observedCount > 1 && <label className="opp-observed-sort">
              Ordenar por
              <select value={observedOrder} onChange={event => {
                const value = event.currentTarget.value;
                if (value === "original" || value === "lowest" || value === "highest") setObservedOrder(value);
              }}>
                <option value="original">Ordem da busca</option>
                <option value="lowest">Menor preço</option>
                <option value="highest">Maior preço</option>
              </select>
            </label>}
          </header>
          <ul className="opp-observed-list" role="list">
            {observedOffers.map(row => (
              <li key={row.id} className="opp-observed-row">
                <div className="opp-observed-item">
                  <h3>{row.permalink
                    ? <a href={row.permalink} target="_blank" rel="noreferrer">{row.title}<span aria-hidden="true"> ↗</span></a>
                    : row.title}</h3>
                  {row.seller && <p>{row.seller}</p>}
                </div>
                <div className="opp-observed-price"><span>Preço</span><strong>{money.format(row.price)}</strong></div>
                <details className="opp-observed-details">
                  <summary>Detalhes</summary>
                  <div>
                    <p>{row.source} · {row.id} · {new Date(row.at).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" })}</p>
                    {row.daily != null && <p>{row.daily.toLocaleString("pt-BR", { maximumFractionDigits: 2 })} vendas/dia estimadas em {row.days} dias de histórico.</p>}
                    <a href={"/onde-comprar?q=" + encodeURIComponent(row.title)}>Pesquisar fornecedores</a>
                  </div>
                </details>
              </li>
            ))}
          </ul>
        </section>
      )}

      {!loading && summary && (
        <>
          <div className="opportunity-context-line">
            <div>
              <h2>{data!.query}</h2>
              <span>
                {data!.category.name ?? data!.category.id ?? "categoria aberta"}{" "}
                ·{" "}
                {data!.category.source === "PREDICTED"
                  ? "categoria prevista pelo Mercado Livre"
                  : data!.category.source === "USER"
                    ? "categoria informada"
                    : "busca oficial de produtos"}
              </span>
            </div>
            <span>
              Atualizado em{" "}
              {new Date(data!.generatedAt).toLocaleString("pt-BR")}
            </span>
          </div>

          <section id="opp-comparables" className="opp-strip" aria-label="Resumo do mercado">
            <div className="opp-strip__cell is-main">
              <span>Preço mediano</span>
              <strong className="num">
                {summary.median == null
                  ? "sem preço"
                  : money.format(summary.median)}
              </strong>
              <small>
                {summary.p25 != null && summary.p75 != null
                  ? `faixa típica ${money.format(summary.p25)} a ${money.format(summary.p75)}`
                  : "faixa indisponível"}
              </small>
            </div>
            {summary.medianEstimatedSalesPerMonth != null && (
              <div className="opp-strip__cell">
                <span>Vendas por mês</span>
                <strong className="num">
                  ~
                  {Math.round(
                    summary.medianEstimatedSalesPerMonth,
                  ).toLocaleString("pt-BR")}
                </strong>
                <small>mediana por anúncio, estimada</small>
              </div>
            )}
            {summary.medianEstimatedRevenuePerMonth != null && (
              <div className="opp-strip__cell">
                <span>Receita projetada/mês</span>
                <strong className="num">
                  ~{compactMoney.format(summary.medianEstimatedRevenuePerMonth)}
                </strong>
                <small>mediana por anúncio, estimada</small>
              </div>
            )}
            <div className="opp-strip__cell">
              <span>Vendedores na amostra</span>
              <strong>{summary.uniqueSellers}</strong>
              <small>
                {summary.uniqueSellers} vendedores em {summary.comparableCount}{" "}
                anúncios
              </small>
            </div>
            <div className="opp-strip__cell">
              <span>Frete grátis</span>
              <strong className="num">{summary.freeShippingPercent}%</strong>
              <small>
                Full {summary.fullPercent}% · Flex {summary.flexPercent}%
              </small>
            </div>
          </section>

          <section className="opportunity-workspace">
            <aside className="opp-filters" aria-label="Filtros">
              <div className="opp-filters__head">
                <button
                  type="button"
                  className="opp-filters__toggle"
                  aria-expanded={filtersOpen}
                  aria-controls="opp-filters-body"
                  onClick={() => setFiltersOpen((open) => !open)}
                >
                  Filtros
                  {activeCount > 0 && (
                    <b className="opp-filters__badge">{activeCount}</b>
                  )}
                </button>
                <button
                  type="button"
                  className="opp-filters__clear"
                  onClick={resetFilters}
                  disabled={activeCount === 0}
                >
                  Limpar
                </button>
              </div>

              <div
                id="opp-filters-body"
                className="opp-filters__body"
                hidden={!filtersOpen}
              >
                {avail.demand && (
                  <fieldset className="opp-field">
                    <legend>Demanda</legend>
                    <div
                      className="opp-seg"
                      role="radiogroup"
                      aria-label="Demanda"
                    >
                      {(
                        [
                          ["ALL", "Todas"],
                          ["HIGH", "Alta ou mais"],
                          ["EXCELLENT", "Excelente"],
                        ] as const
                      ).map(([value, label]) => {
                        const count = countWith(all, filters, {
                          demand: value,
                        });
                        return (
                          <button
                            key={value}
                            type="button"
                            role="radio"
                            aria-checked={filters.demand === value}
                            disabled={count === 0 && filters.demand !== value}
                            className={
                              filters.demand === value ? "is-on" : undefined
                            }
                            onClick={() => patch({ demand: value })}
                          >
                            {label} <em>{count}</em>
                          </button>
                        );
                      })}
                    </div>
                  </fieldset>
                )}

                <label className="opp-field">
                  <span>Score mínimo</span>
                  <select
                    value={filters.scoreMin}
                    onChange={(event) =>
                      patch({ scoreMin: Number(event.target.value) })
                    }
                  >
                    <option value={0}>
                      Qualquer ({countWith(all, filters, { scoreMin: 0 })})
                    </option>
                    {thresholdOptions(
                      SCORE_OPTIONS,
                      "scoreMin",
                      (v) => `${v} ou mais`,
                    )}
                  </select>
                </label>

                <label className="opp-field">
                  <span>Relevância mínima</span>
                  <select
                    value={filters.relevanceMin}
                    onChange={(event) =>
                      patch({ relevanceMin: Number(event.target.value) })
                    }
                  >
                    <option value={0}>
                      Qualquer ({countWith(all, filters, { relevanceMin: 0 })})
                    </option>
                    {thresholdOptions(
                      RELEVANCE_OPTIONS,
                      "relevanceMin",
                      (v) => `${v}% ou mais`,
                    )}
                  </select>
                </label>

                {avail.sales && (
                  <label className="opp-field">
                    <span>Vendas por mês</span>
                    <select
                      value={filters.salesMin}
                      onChange={(event) =>
                        patch({ salesMin: Number(event.target.value) })
                      }
                    >
                      <option value={0}>
                        Qualquer ({countWith(all, filters, { salesMin: 0 })})
                      </option>
                      {thresholdOptions(
                        SALES_OPTIONS,
                        "salesMin",
                        (v) => `${v} ou mais`,
                      )}
                    </select>
                  </label>
                )}

                {avail.revenue && (
                  <label className="opp-field">
                    <span>Receita projetada/mês</span>
                    <select
                      value={filters.revenueMin}
                      onChange={(event) =>
                        patch({ revenueMin: Number(event.target.value) })
                      }
                    >
                      <option value={0}>
                        Qualquer ({countWith(all, filters, { revenueMin: 0 })})
                      </option>
                      {thresholdOptions(
                        REVENUE_OPTIONS,
                        "revenueMin",
                        (v) =>
                          `R$ ${(v / 1000).toLocaleString("pt-BR")} mil ou mais`,
                      )}
                    </select>
                  </label>
                )}

                {avail.age && (
                  <label className="opp-field">
                    <span>Idade do anúncio</span>
                    <select
                      value={filters.ageMax ?? 0}
                      onChange={(event) => {
                        const v = Number(event.target.value);
                        patch({ ageMax: v === 0 ? null : v });
                      }}
                    >
                      <option value={0}>
                        Qualquer ({countWith(all, filters, { ageMax: null })})
                      </option>
                      {AGE_OPTIONS.map((v) => {
                        const count = countWith(all, filters, { ageMax: v });
                        return (
                          <option
                            key={v}
                            value={v}
                            disabled={count === 0 && filters.ageMax !== v}
                          >
                            Até {formatAge(v)} ({count})
                          </option>
                        );
                      })}
                    </select>
                  </label>
                )}

                {!avail.sales && (
                  <p className="opp-filters__note">
                    Filtros de vendas, faturamento e idade aparecem quando o
                    Mercado Livre libera esses dados para os anúncios da busca.
                  </p>
                )}

                <div
                  className="opp-switches"
                  role="group"
                  aria-label="Características"
                >
                  {TOGGLES.map(({ key, label }) => {
                    const on = filters.toggles[key];
                    const count = countToggle(all, filters, key);
                    const disabled = !on && count === 0;
                    return (
                      <button
                        key={key}
                        type="button"
                        role="switch"
                        aria-checked={on}
                        disabled={disabled}
                        className="opp-switch"
                        onClick={() => toggle(key)}
                      >
                        <span className="opp-switch__label">{label}</span>
                        <em>{on ? filtered.length : count}</em>
                        <i aria-hidden="true" />
                      </button>
                    );
                  })}
                </div>
              </div>
            </aside>

            <div className="opportunity-results">
              <div className="opportunity-results-toolbar">
                <div className="opportunity-filter-result" aria-live="polite">
                  <strong>{filtered.length}</strong>
                  <span>
                    {filtered.length === all.length
                      ? filtered.length === 1
                        ? "anúncio"
                        : "anúncios"
                      : `de ${all.length} anúncios`}
                  </span>
                  {measuredCount > 0 && (
                    <small>{measuredCount} com ritmo medido</small>
                  )}
                </div>

                <label className="opportunity-sort">
                  <span>Ordenar</span>
                  <select
                    value={activeSort}
                    onChange={(event) => setSort(event.target.value as SortKey)}
                  >
                    {sortOptions.map((key) => (
                      <option key={key} value={key}>
                        {SORT_LABELS[key]}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              {!hasAnyColumn && (
                <p className="opp-missing" role="note">
                  <strong>Sem vendas nem faturamento por enquanto.</strong> O
                  Mercado Livre não liberou idade e vendidos destes {all.length}{" "}
                  anúncios. Abra-os com a extensão em dias diferentes e o Radar
                  mede o ritmo de cada um.{" "}
                  <a href="/extensao">Ver a extensão</a>
                </p>
              )}

              {filtered.length === 0 ? (
                <div className="module-empty opportunity-empty">
                  <strong>Nenhum anúncio passou pelos filtros</strong>
                  <span>Afrouxe algum filtro ou pesquise outro termo.</span>
                  <button
                    type="button"
                    className="secondary inline"
                    onClick={resetFilters}
                  >
                    Limpar filtros
                  </button>
                </div>
              ) : (
                <ol className="opp-list">
                  {filtered.map((item) => {
                    const gap = gapPill(item.gapToMedian);
                    const reading = marketReading(item);
                    return (
                      <li
                        className="opp-row"
                        key={item.id}
                        data-opportunity-id={item.id}
                      >
                        <div className="opp-thumb">
                          {item.thumbnail ? (
                            <img src={item.thumbnail} alt="" loading="lazy" />
                          ) : (
                            <span aria-hidden="true">Sem foto</span>
                          )}
                        </div>

                        <div className="opp-main">
                          <h3>
                            {item.permalink ? (
                              <a
                                href={item.permalink}
                                target="_blank"
                                rel="noreferrer"
                              >
                                {item.title}
                              </a>
                            ) : (
                              item.title
                            )}
                          </h3>
                          <div className="opp-meta">
                            {reading.demand.level ? (
                              <span
                                className={
                                  "opp-demand is-" +
                                  reading.demand.level.toLowerCase()
                                }
                              >
                                {reading.demand.text} · {reading.demand.label}
                              </span>
                            ) : (
                              <span className="opp-demand is-none">
                                Demanda a confirmar
                              </span>
                            )}
                            {item.catalogProductId && <span>Catálogo</span>}
                            {item.logisticType === "fulfillment" && (
                              <span className="is-full">Full</span>
                            )}
                            {item.logisticType === "self_service" && (
                              <span>Flex</span>
                            )}
                            {item.freeShipping && <span>Frete grátis</span>}
                            {item.bestSellerPosition != null && (
                              <span className="is-best">
                                {item.bestSellerPosition}º mais vendido
                              </span>
                            )}
                            <small>{item.searchPosition}º na busca</small>
                          </div>
                        </div>

                        <div className="opp-price">
                          <strong className="num">
                            {item.price == null
                              ? "sem preço"
                              : money.format(item.price)}
                          </strong>
                          {gap && (
                            <span className={"opp-gap is-" + gap.tone}>
                              {gap.text}
                            </span>
                          )}
                        </div>

                        {hasAnyColumn &&
                          !(
                            item.salesPerMonth != null ||
                            item.revenuePerMonth != null ||
                            item.soldQuantity > 0 ||
                            item.visitsPerDay != null
                          ) && (
                            <p className="opp-metrics opp-metrics--empty">
                              Sem vendas conhecidas deste anúncio. Abra-o com a
                              extensão em outro dia para medir o ritmo.
                            </p>
                          )}
                        {hasAnyColumn &&
                          (item.salesPerMonth != null ||
                            item.revenuePerMonth != null ||
                            item.soldQuantity > 0 ||
                            item.visitsPerDay != null) && (
                            <dl className="opp-metrics">
                              {reading.reference && (
                                <div title={reading.reference.detail}>
                                  <dt>
                                    Receita de referência
                                    {item.sources.soldQuantity ===
                                    "CATALOG_PRODUCT"
                                      ? " · catálogo"
                                      : ""}
                                  </dt>
                                  <dd className="num">
                                    {reading.reference.text}
                                  </dd>
                                  <small>acumulado × preço atual</small>
                                </div>
                              )}
                              {item.salesPerMonth != null && (
                                <div>
                                  <dt>Vendas por mês</dt>
                                  <dd className="num">
                                    {item.salesPerMonth == null ? (
                                      <span className="opp-none">sem dado</span>
                                    ) : (
                                      "~" +
                                      Math.round(
                                        item.salesPerMonth,
                                      ).toLocaleString("pt-BR")
                                    )}
                                  </dd>
                                  {item.salesPerMonth != null && (
                                    <small>
                                      {item.rhythm === "MEDIDO"
                                        ? "medido pelo Radar"
                                        : "média desde a criação"}
                                    </small>
                                  )}
                                </div>
                              )}
                              {item.revenuePerMonth != null && (
                                <div>
                                  <dt>Receita projetada/mês</dt>
                                  <dd className="num">
                                    {item.revenuePerMonth == null ? (
                                      <span className="opp-none">sem dado</span>
                                    ) : (
                                      "~" +
                                      compactMoney.format(item.revenuePerMonth)
                                    )}
                                  </dd>
                                  {item.revenuePerMonth != null && (
                                    <small>vendas × preço</small>
                                  )}
                                </div>
                              )}
                              {columns.sold && (
                                <div>
                                  <dt>Vendidos no total</dt>
                                  <dd className="num">
                                    {item.soldQuantity > 0 ? (
                                      item.soldQuantity.toLocaleString("pt-BR")
                                    ) : (
                                      <span className="opp-none">sem dado</span>
                                    )}
                                  </dd>
                                  {item.soldQuantity > 0 && (
                                    <small>
                                      {item.sources.soldQuantity ===
                                      "CATALOG_PRODUCT"
                                        ? "total do catálogo"
                                        : "acumulado do anúncio"}
                                    </small>
                                  )}
                                </div>
                              )}
                              {item.visitsPerDay != null && (
                                <div>
                                  <dt>Visitas por dia</dt>
                                  <dd className="num">
                                    {item.visitsPerDay == null ? (
                                      <span className="opp-none">sem dado</span>
                                    ) : (
                                      "~" +
                                      Math.round(
                                        item.visitsPerDay,
                                      ).toLocaleString("pt-BR")
                                    )}
                                  </dd>
                                </div>
                              )}
                            </dl>
                          )}

                        <div className="opp-score">
                          <span
                            className={
                              "market-potential is-" + reading.potential.tone
                            }
                            title={reading.potential.reason}
                          >
                            {reading.potential.title}
                          </span>
                          <details className="opp-criteria">
                            <summary>Critérios</summary>
                            <p>{reading.potential.reason}</p>
                            {scoreExplanation(item).map((line) => (
                              <p key={line}>{line}</p>
                            ))}
                          </details>
                        </div>

                        <div className="opp-actions">
                          <button
                            type="button"
                            className={
                              "secondary inline opportunity-monitor-action " +
                              (monitored.has(item.id) ? "is-monitored" : "")
                            }
                            disabled={
                              monitored.has(item.id) || monitoringId === item.id
                            }
                            onClick={() => void monitorOpportunity(item)}
                          >
                            {monitored.has(item.id)
                              ? "Monitorando"
                              : monitoringId === item.id
                                ? "Salvando..."
                                : "Monitorar"}
                          </button>
                          <a
                            className="primary inline"
                            href={
                              "/analisar?q=" + encodeURIComponent(item.title)
                            }
                          >
                            Analisar custo
                          </a>
                        </div>
                      </li>
                    );
                  })}
                </ol>
              )}
            </div>
          </section>

          {data!.extensionRecommended && data!.extensionMessage && (
            <section className="opportunity-extension-banner">
              <div>
                <strong>Quer ver todos os anúncios da busca?</strong>
                <p>{data!.extensionMessage}</p>
              </div>
              <a className="secondary" href="/extensao">
                Abrir a extensão
              </a>
            </section>
          )}

          {data!.methodology && (
            <section
              className="opportunity-methodology"
              aria-label="Como os números são calculados"
            >
              <div>
                <strong>Dados reais</strong>
                <p>{data!.methodology.exact}</p>
              </div>
              <div>
                <strong>Estimativas</strong>
                <p>{data!.methodology.estimated}</p>
              </div>
              <div>
                <strong>Score</strong>
                <p>{data!.methodology.score}</p>
              </div>
            </section>
          )}
        </>
      )}

      {!loading && data && !data.summary && comparableBest.length > 0 && (
        <section className="clean-panel opp-best" aria-labelledby="opp-best-title">
          <p className="vr-eyebrow">Referência real do mercado</p>
          <h2 id="opp-best-title">Mais vendidos que correspondem à busca</h2>
          <p>
            Estes anúncios têm termos compatíveis com “{data.query}”. Confira medidas e quantidades antes de comparar.
          </p>
          <ol className="opp-best-list">
            {comparableBest.map((row) => (
              <li key={row.id}>
                <span className="opp-best-pos">{row.position}º</span>
                {row.thumbnail ? <img src={row.thumbnail} alt="" loading="lazy" /> : <span className="opp-best-thumb" aria-hidden="true" />}
                <div>
                  {row.own && <span className="vr-chip-inline">Seu anúncio</span>}
                  {row.permalink ? <a href={row.permalink} target="_blank" rel="noreferrer"><strong>{row.permalink ? <a href={row.permalink} target="_blank" rel="noreferrer">{row.title}</a> : row.title}</strong></a> : <strong>{row.permalink ? <a href={row.permalink} target="_blank" rel="noreferrer">{row.title}</a> : row.title}</strong>}
                  <small>
                    {row.price != null ? money.format(row.price) : "preço não informado"}
                    {row.soldQuantity ? " · " + row.soldQuantity.toLocaleString("pt-BR") + " vendidos no total" : ""}
                  </small>
                </div>
                {!row.own && <a className="clean-secondary" href={"/onde-comprar?q=" + encodeURIComponent(row.title)}>Onde comprar</a>}
              </li>
            ))}
          </ol>
        </section>
      )}
    </section>
  );
}
