"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import type { Portfolio, PortfolioItem } from "@/lib/ads-portfolio";
import type { AdsMarginResult } from "@/lib/ads-margin";
import type { AdsOriginBreakdown } from "@/lib/ads-origin";
import { AdsPerformance } from "@/components/ads-performance";
import { groupListings, type ListingGroup } from "@/lib/listing-groups";

type AdGroup = {
  id: string | null;
  externalId: string | null;
  campaignId?: string | null;
  status?: string;
  title: string | null;
  product: { mlItemId: string; title: string; thumbnail: string | null } | null;
  metrics: { cost: number; totalAmount: number; units: number };
  margin: AdsMarginResult;
};

type Campaign = {
  id: string | null;
  name: string;
  status: string;
  budget: number | null;
  metricsConfirmed?: boolean;
  saleOrigins?: AdsOriginBreakdown;
  metrics: { cost: number; totalAmount: number; acos: number };
};

type AdsPayload = {
  dataStatus?: "OK" | "PARTIAL" | "ERROR";
  enabled: boolean;
  totalsConfirmed?: boolean;
  days: number;
  error?: string;
  message?: string;
  summary?: {
    cost: number;
    total_amount: number;
    units_quantity: number;
    saleOrigins?: AdsOriginBreakdown;
    realizedProfitBeforeAds: number;
    realizedProfitAfterAds: number | null;
    profitCoveragePercent: number;
  };
  campaigns?: Campaign[];
  adGroups?: AdGroup[];
  freshness?: { note: string };
};

type Lane = "invest" | "fix" | "keep" | "wait";

const money = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
const integer = new Intl.NumberFormat("pt-BR");
const pct = (v: number | null | undefined) =>
  v == null ? "—" : v.toLocaleString("pt-BR", { maximumFractionDigits: 1 }) + "%";

const ADS_MANAGER = "https://ads.mercadolivre.com.br/";

/** Cada decisão do Radar vira uma frase de ação simples. */
const ACTIONS: Record<PortfolioItem["action"], { lane: Lane; verb: string; tone: string }> = {
  "Testar Ads": { lane: "invest", verb: "Comece a anunciar", tone: "good" },
  "Aumentar orçamento": { lane: "invest", verb: "Pode valer uma revisão de verba", tone: "good" },
  "Pausar e revisar": { lane: "fix", verb: "Pause o anúncio pago", tone: "risk" },
  "Revisar oferta": { lane: "fix", verb: "Ajuste o anúncio antes de pagar por visitas", tone: "warn" },
  Manter: { lane: "keep", verb: "Deixe como está", tone: "brand" },
  "Aguardar dados": { lane: "wait", verb: "Ainda sem decisão", tone: "muted" },
  "Sem aporte": { lane: "wait", verb: "Não invista agora", tone: "muted" },
};

const LANES: { key: Lane; title: string; empty: string }[] = [
  { key: "fix", title: "Revisar primeiro", empty: "Nenhum anúncio foi sinalizado para revisão." },
  { key: "keep", title: "Manter", empty: "Nenhum anúncio recomendado para manter." },
  { key: "invest", title: "Avaliar um teste", empty: "Nenhum teste sinalizado." },
];

export function AdvertisingDashboard({ initialItem }: { initialItem?: string } = {}) {
  const [review, setReview] = useState<Portfolio | null>(null);
  const [ads, setAds] = useState<AdsPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [term, setTerm] = useState(initialItem ?? "");
  const [days, setDays] = useState<7 | 30>(30);
  const [overview, setOverview] = useState<{ days: number; data: AdsPayload | null }>();
  const [version, setVersion] = useState(0);
  const [openCampaign, setOpenCampaign] = useState<string | null>(null);
  const [section, setSection] = useState<"overview" | "campaigns" | "decisions">(initialItem ? "decisions" : "overview");
  const stats = days === 30 ? ads : overview?.days === days ? overview.data : null;
  const loadingStats = days === 30 ? loading : overview?.days !== days;

  useEffect(() => {
    if (days === 30) return;
    const controller = new AbortController();
    fetch("/api/ml/ads?days=" + days, { signal: controller.signal, cache: "no-store" })
      .then(async (res) => res.ok ? await res.json() as AdsPayload : null)
      .then((data) => { if (!controller.signal.aborted) setOverview({ days, data }); })
      .catch(() => { if (!controller.signal.aborted) setOverview({ days, data: null }); });
    return () => controller.abort();
  }, [days, version]);

  const load = useCallback(async (fresh = false) => {
    setLoading(true);
    setError("");
    if (fresh) { setOverview(undefined); setVersion((n) => n + 1); }
    try {
      const [recs, stats] = await Promise.allSettled([
        fetch("/api/ml/ads/recommendations", { method: fresh ? "POST" : "GET", cache: "no-store" }),
        fetch("/api/ml/ads?days=30", { cache: "no-store" }),
      ]);
      setAds(stats.status === "fulfilled" && stats.value.ok ? await stats.value.json().catch(() => null) : null);
      const rb = recs.status === "fulfilled" ? await recs.value.json().catch(() => null) : null;
      if (recs.status !== "fulfilled" || !recs.value.ok || !rb?.items) {
        setReview(null);
        throw new Error(rb?.error || "Não foi possível conferir as recomendações agora.");
      }
      setReview(rb);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Não foi possível analisar seus anúncios.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load(false);
  }, [load]);

  const items = review?.items ?? [];
  const groupsById = useMemo(() => {
    const map = new Map<string, AdGroup[]>();
    for (const g of ads?.adGroups ?? []) {
      if (!g.product) continue;
      map.set(g.product.mlItemId, [...(map.get(g.product.mlItemId) ?? []), g]);
    }
    return map;
  }, [ads]);

  const needle = term.trim().toLocaleLowerCase("pt-BR");
  const visible = needle
    ? items.filter((i) => (i.title + " " + i.id).toLocaleLowerCase("pt-BR").includes(needle))
    : items;
  const fromOrder = initialItem && needle === initialItem.toLowerCase() ? initialItem : null;
  const selectedProduct = fromOrder ? items.find((i) => i.id === fromOrder) : undefined;
  const byLane = (lane: Lane) => visible.filter((i) => ACTIONS[i.action].lane === lane);
  const invest = items.filter((i) => ACTIONS[i.action].lane === "invest");
  const fix = items.filter((i) => ACTIONS[i.action].lane === "fix");
  const needsSync = items.some((i) => i.action === "Aguardar dados" && i.reason.startsWith("Sincronize"));
  const partialAds = stats?.dataStatus === "PARTIAL";
  const summary = stats?.enabled && stats.dataStatus !== "ERROR" && stats.totalsConfirmed !== false ? stats.summary : undefined;
  const campaignRows = (stats?.campaigns ?? []).slice().sort((a, b) => b.metrics.cost - a.metrics.cost);
  const active = campaignRows.filter((c) => c.status === "active");
  const totalBudget = stats?.dataStatus === "OK" && active.length && active.every((c) => c.budget != null && Number.isFinite(c.budget))
    ? active.reduce((sum, c) => sum + c.budget!, 0)
    : null;
  const postAds = summary?.profitCoveragePercent === 100 && stats?.dataStatus === "OK" ? summary.realizedProfitAfterAds : null;
  const hiddenSignal = ads?.dataStatus !== "OK" || loading;
  const decisionSignals = hiddenSignal ? [] : [...fix, ...invest];

  async function syncAndReview() {
    setBusy("sync");
    setError("");
    try {
      for (const url of ["/api/ml/products?refresh=1", "/api/ml/sales?days=30&refresh=1"]) {
        const res = await fetch(url, { cache: "no-store" });
        const body = await res.json();
        if (!res.ok || body.error) throw new Error(body.error || "Falha na sincronização.");
        if (body.sync?.truncated) throw new Error("Histórico parcial. Confira a sincronização em Vendas.");
      }
      await load(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Falha na sincronização.");
    } finally {
      setBusy(null);
    }
  }

  async function applyCost(mlItemId: string, supplierPrice: number) {
    setBusy(mlItemId);
    setError("");
    try {
      const res = await fetch("/api/ml/products/cost", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ mlItemId, supplierPrice }),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok) throw new Error(body?.error || "Não foi possível salvar o custo.");
      await load(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Não foi possível salvar o custo.");
    } finally {
      setBusy(null);
    }
  }

  const headline = "Acompanhe gasto e vendas. Use as recomendações para decidir o próximo ajuste.";

  return (
    <section className="ads-page pub-page pub-control">
      <header className="pub-hero">
        <div>
          <p className="vr-eyebrow">Mercado Livre</p>
          <h1>Publicidade</h1>
          <p className="pub-lead">{headline}</p>
        </div>
        <button type="button" className="clean-secondary" disabled={loading || !!busy} onClick={() => void load(true)}>
          {loading ? "Atualizando…" : "Atualizar dados"}
        </button>
      </header>
      <nav className="pub-views" aria-label="Áreas de publicidade">
        {([["overview", "Visão geral"], ["campaigns", "Campanhas"], ["decisions", "O que fazer"]] as const).map(([key, label]) =>
          <button key={key} type="button" aria-pressed={section === key} onClick={() => setSection(key)}>{label}
            {key === "decisions" && decisionSignals.length > 0 && <small>{decisionSignals.length}</small>}
          </button>)}
      </nav>
      {section !== "decisions" && <div className="pub-period">
        <span>Período</span>
        {[7, 30].map((value) => <button key={value} type="button" aria-pressed={days === value} onClick={() => setDays(value as 7 | 30)}>{value} dias</button>)}
        <small>Hoje ainda pode mudar</small>
      </div>}
      {section !== "decisions" && (partialAds || (!loadingStats && !summary && (!stats || stats.error || stats.dataStatus === "ERROR"))) && (
        <p className="ads-note" role="status">{partialAds
          ? "Dados parciais do Mercado Ads. Não use estes totais para mudar orçamento."
          : "Não foi possível confirmar os totais do Mercado Ads. Atualize para tentar de novo."}</p>
      )}
      {section !== "decisions" && !loadingStats && stats && !stats.enabled && !stats.error && <p className="pub-empty">A conta conectada ainda não tem um anunciante Product Ads disponível.</p>}
      {section === "overview" && <>
        <section className="clean-kpi-grid pub-kpis" aria-label={"Resumo de " + days + " dias"}>
          <article className="clean-kpi-card"><span>Gasto com publicidade</span><strong>{summary && !loadingStats ? money.format(summary.cost) : "—"}</strong><small>Valor cobrado por cliques no período</small></article>
          <article className="clean-kpi-card"><span>Vendas atribuídas aos anúncios</span><strong>{summary && !loadingStats ? money.format(summary.total_amount) : "—"}</strong><small>Diretas e assistidas. Não é lucro.</small></article>
          <article className="clean-kpi-card"><span>Orçamento médio por dia</span><strong>{totalBudget != null && !loadingStats ? money.format(totalBudget) : "—"}</strong><small>{active.length ? active.length + " campanha(s) ativa(s) · valor configurado" : "Campanhas ativas · valor configurado"}</small></article>
          <article className={"clean-kpi-card " + (postAds != null && postAds < 0 ? "radar-loss" : "")}><span>Resultado dos pedidos após Ads</span><strong>{postAds != null && !loadingStats ? money.format(postAds) : "A apurar"}</strong><small>{postAds == null ? "Precisa de custos completos e gasto confirmado." : "Vendas com e sem publicidade. Não é o lucro da campanha."}</small></article>
        </section>
        <AdsPerformance days={days} version={version} saleOrigins={loadingStats ? undefined : summary?.saleOrigins} originsLoading={loadingStats} />
        <section className="clean-panel pub-overview-next">
          <div><h2>Próxima revisão</h2><p>{loading ? "Conferindo a base dos últimos 30 dias." : hiddenSignal ? "Conecte ou atualize os dados antes de tomar uma decisão." : decisionSignals.length ? decisionSignals.length + " anúncio(s) com um ponto para revisar." : "Nenhum ajuste foi sinalizado com os dados disponíveis."}</p></div>
          <button type="button" className="clean-secondary" onClick={() => setSection("decisions")}>Ver o que fazer</button>
        </section>
      </>}

      {section === "decisions" && <>
      {fromOrder && <OrderAdsContext item={selectedProduct} loading={loading} onClear={() => setTerm("")} />}
      <div className="pub-section-head"><div><h2>O que revisar nos anúncios</h2><p>As sugestões sempre usam os últimos 30 dias. Nada muda sozinho no Mercado Ads.</p></div></div>
      {hiddenSignal && !loading && <p className="ads-note" role="status">Os dados de publicidade não estão completos. Confira as campanhas antes de tomar decisões.</p>}
      {error && <p role="alert" className="ads-note">{error}</p>}
      {ads?.summary && ads.summary.profitCoveragePercent < 70 && ads.summary.cost > 0 && (
        <p className="ads-note">
          Só {pct(ads.summary.profitCoveragePercent)} dos pedidos têm resultado calculado. <a href="/vendas">Complete os custos</a> para
          o Radar decidir sobre todos os produtos.
        </p>
      )}
      {needsSync && (
        <div className="pub-sync">
          <div>
            <strong>Atualize as vendas para o Radar decidir</strong>
            <p>Precisamos dos pedidos completos dos últimos 30 dias.</p>
          </div>
          <button type="button" className="clean-primary" disabled={!!busy || loading} onClick={() => void syncAndReview()}>
            {busy === "sync" ? "Sincronizando…" : "Sincronizar 30 dias e avaliar"}
          </button>
        </div>
      )}
      {loading && !review && <div className="clean-loading">Analisando seus anúncios…</div>}

      {review && items.length > 0 && (
        <label className="pub-search">
          <span className="sr-only">Buscar produto</span>
          <input type="search" placeholder="Buscar produto pelo nome ou código MLB" value={term} onChange={(e) => setTerm(e.target.value)} />
        </label>
      )}
      {review && needle && !visible.length && <p className="pub-empty">Nenhum produto corresponde à busca.</p>}
      {review && !items.length && (
        <p className="pub-empty">Sincronize seus anúncios na integração com o Mercado Livre para receber recomendações.</p>
      )}

      {review && !hiddenSignal && items.length > 0 && (
        <div className="pub-lanes">
          {!visible.some((item) => ACTIONS[item.action].lane !== "wait") && !needle && <p className="pub-empty">Nenhuma ação tem evidência suficiente por enquanto.</p>}
          {LANES.map((lane) => {
            const list = byLane(lane.key);
            if (!list.length) return null;
            // Variações do mesmo produto (cores, kits, anúncios repetidos) viram um cartão só.
            const families = groupListings(list.map((item) => ({ mlItemId: item.id, title: item.title, item })));

            return (
              <section key={lane.key} className={"pub-lane lane-" + lane.key} aria-labelledby={"lane-" + lane.key}>
                <h2 id={"lane-" + lane.key}>
                  {lane.title} <span>{families.length}</span>
                  {families.length < list.length && <small className="pub-lane-sub">{list.length} anúncios</small>}
                </h2>
                {!list.length && <p className="pub-empty">{lane.empty}</p>}
                <ul>
                  {families.map((f) =>
                    f.members.length === 1 ? (
                      <ProductCard key={f.key} item={f.members[0].item.item} groups={groupsById.get(f.members[0].item.mlItemId) ?? []} allowPause={!hiddenSignal} onDone={() => load(true)} />
                    ) : (
                      <FamilyCard key={f.key} family={f} groupsById={groupsById} allowPause={!hiddenSignal} onDone={() => load(true)} />
                    ),
                  )}
                </ul>
              </section>
            );
          })}
        </div>
      )}

      {review && byLane("wait").length > 0 && (
        <details className="clean-panel pub-wait">
          <summary>
            Ainda sem decisão · {byLane("wait").length} produto(s)
            <small>Falta venda, custo ou estoque. Veja o que falta em cada um.</small>
          </summary>
          <ul>
            {byLane("wait").map((i) => (
              <li key={i.id}>
                <div>
                  <strong>{i.title}</strong>
                  <p>{i.reason}</p>
                  {i.adsEvidence && !fromOrder && <small>{money.format(i.adsEvidence.spent)} em Ads · {integer.format(i.adsEvidence.directUnits)} un. diretas{ i.adsEvidence.indirectUnits == null ? " · indiretas não informadas" : " · " + integer.format(i.adsEvidence.indirectUnits) + " un. indiretas"}</small>}
                </div>
                {i.reason.startsWith("Revise custos") && i.costSuggestion ? (
                  <div className="ads-cost-suggestion">
                    <small>{i.costSuggestion.reason}</small>
                    <button type="button" className="clean-secondary" disabled={busy === i.id} onClick={() => void applyCost(i.id, i.costSuggestion!.supplierPrice)}>
                      {busy === i.id ? "Salvando…" : "Usar custo de " + money.format(i.costSuggestion.supplierPrice)}
                    </button>
                  </div>
                ) : i.reason.startsWith("Revise custos") ? (
                  <a className="clean-secondary" href={"/produtos?item=" + encodeURIComponent(i.id)}>Informar custo</a>
                ) : null}
              </li>
            ))}
          </ul>
        </details>
      )}

      </>}

      {section === "campaigns" && <section className="clean-panel pub-campaigns" aria-labelledby="pub-campaign-title">
        <div className="pub-section-head"><div><h2 id="pub-campaign-title">Suas campanhas</h2><p>Mais gasto no topo. Compare o que saiu com as vendas que o Mercado Ads atribuiu a cada campanha.</p></div></div>
        {loadingStats ? <p className="pub-empty" role="status">Carregando campanhas…</p> : campaignRows.length === 0 ? (
          <p className="pub-empty">{stats?.dataStatus === "OK" ? "Nenhuma campanha retornada para a conta." : "Campanhas ainda não confirmadas."}</p>
        ) : <ul className="pub-campaign-grid">
          {campaignRows.map((c, i) => {
            const rate = c.metricsConfirmed && c.metrics.totalAmount > 0 ? pct(100 * c.metrics.cost / c.metrics.totalAmount) : "—";
            return <li key={c.id ?? c.name + i} className={openCampaign === c.id && c.id ? "pub-campaign-expanded" : undefined}>
              <header><h3>{c.name}</h3><span>{c.status === "active" ? "Ativa" : c.status === "paused" ? "Pausada" : "Outra situação"}</span></header>
              <dl className="pub-numbers">
                <div><dt>Orçamento médio/dia</dt><dd>{c.budget == null || !Number.isFinite(c.budget) ? "—" : money.format(c.budget)}</dd></div>
                <div><dt>Gasto</dt><dd>{c.metricsConfirmed ? money.format(c.metrics.cost) : "—"}</dd></div>
                <div><dt>Vendas atribuídas</dt><dd>{c.metricsConfirmed ? money.format(c.metrics.totalAmount) : "—"}</dd></div>
                <div><dt>Quanto da venda foi para Ads</dt><dd>{rate}</dd></div>
              </dl>
              {c.metricsConfirmed && c.metrics.cost > 0 && !c.metrics.totalAmount && <p className="pub-campaign-note">{partialAds ? "Vendas não confirmadas na consulta parcial." : "Houve gasto, mas nenhuma venda atribuída no período."}</p>}
              {c.id && /^\d{1,20}$/.test(c.id) && <button type="button" className="clean-secondary pub-campaign-view" aria-expanded={openCampaign === c.id} onClick={() => setOpenCampaign(openCampaign === c.id ? null : c.id)}>
                {openCampaign === c.id ? "Fechar gráficos" : "Ver gráficos da campanha"}
              </button>}
              {c.id && openCampaign === c.id && <AdsPerformance days={days} version={version} campaign={{ id: c.id, name: c.name }} saleOrigins={c.saleOrigins} />}
            </li>;
          })}
        </ul>}
        <a className="pub-manager-link" href={ADS_MANAGER} target="_blank" rel="noreferrer">Abrir Mercado Ads ↗</a>
      </section>}
      <p className="pilot-foot">
        Recomendações para 30 dias{review ? ", atualizadas em " + new Date(review.checkedAt).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" }) : ""}.
        Para mudar orçamento ou criar campanhas, abra o{" "}
        <a href={ADS_MANAGER} target="_blank" rel="noreferrer">Mercado Ads</a>.
      </p>
    </section>
  );
}

type Act =
  { action: "PAUSE"; mlItemId: string };

async function sendAct(body: Act) {
  const res = await fetch("/api/ml/ads/actions", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ ...body, confirm: true }),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new Error(data?.error || "Não foi possível aplicar no Mercado Ads.");
  return data;
}

/** Plano de ação de um produto: o que muda no Mercado Ads se o vendedor confirmar. */
function planFor(item: PortfolioItem, groups: AdGroup[], allowPause: boolean) {
  const sponsored = groups.length === 1 ? groups[0] : null;
  if (allowPause && item.action === "Pausar e revisar" && sponsored?.status === "active")
    return { label: "Pausar anúncio pago", text: "O anúncio pago deste produto para de gastar agora. O anúncio continua à venda, sem patrocínio. Você pode reativar o patrocínio depois.", step: { action: "PAUSE", mlItemId: item.id } as Act };
  return null;
}

function OrderAdsContext({ item, loading, onClear }: { item?: PortfolioItem; loading: boolean; onClear: () => void }) {
  const evidence = item?.adsEvidence;
  const message = item?.adsLookup === "not_sponsored"
    ? "Não foi encontrado patrocínio ativo para este anúncio na consulta."
    : item?.adsLookup === "inseparable"
      ? "O Mercado Ads não separou os dados deste anúncio."
      : "Não consegui confirmar dados de publicidade para este anúncio.";
  return <section className="clean-panel pub-order-context" aria-labelledby="pub-order-context-title">
    <div className="pub-section-head">
      <div><h2 id="pub-order-context-title">Publicidade deste produto</h2>{item && <p>{item.title}</p>}</div>
      <button type="button" className="clean-secondary" onClick={onClear}>Ver todos os produtos</button>
    </div>
    {loading ? <p role="status">Consultando os dados do anúncio…</p> : evidence ? <>
      <dl className="pub-origin-values">
        <div><dt>Gasto em 30 dias</dt><dd>{money.format(evidence.spent)}</dd></div>
        <div><dt>Unidades por Ads direto</dt><dd>{integer.format(evidence.directUnits)}</dd></div>
        <div><dt>Unidades de outros produtos via Ads deste anúncio</dt><dd>{evidence.indirectUnits == null ? "Não informado" : integer.format(evidence.indirectUnits)}</dd></div>
      </dl>
    </> : <p>{message}</p>}
    <p className="pub-empty">Estes dados são do anúncio, não do pedido. A venda ainda pode ter vindo de um clique em outro produto.</p>
  </section>;
}

type FamilyEntry = { mlItemId: string; title: string; item: PortfolioItem };

/** Um produto com vários anúncios: mostra o resumo e abre cada anúncio com a ação dele. */
function FamilyCard({ family, groupsById, allowPause, onDone }: { family: ListingGroup<FamilyEntry>; groupsById: Map<string, AdGroup[]>; allowPause: boolean; onDone: () => void }) {
  const items = family.members.map((m) => m.item.item);
  const meta = ACTIONS[items[0].action];
  const groups = items.flatMap((i) => groupsById.get(i.id) ?? []);
  const spent = groups.reduce((s, g) => s + g.metrics.cost, 0);
  const sold = groups.reduce((s, g) => s + g.metrics.totalAmount, 0);
  const units = groups.reduce((s, g) => s + g.metrics.units, 0);
  const orders = items.reduce((s, i) => s + i.orders, 0);
  const stock = items.reduce((s, i) => s + i.stock, 0);
  const reasons = [...new Set(items.map((i) => i.reason))];
  const thumb = groups.find((g) => g.product?.thumbnail)?.product?.thumbnail;
  return (
    <li className={"pub-card pub-family tone-" + meta.tone}>
      <div className="pub-card-head">
        {thumb ? <img src={thumb} alt="" /> : <span className="pub-thumb" aria-hidden="true">{family.name.slice(0, 1)}</span>}
        <div>
          <span className={"pub-verb tone-" + meta.tone}>{meta.verb}</span>
          <strong title={family.name}>{family.name}</strong>
          <small className="pub-family-count">
            {items.length} anúncios{family.members.some((m) => m.variant) ? ": " + family.members.map((m) => m.variant).filter(Boolean).slice(0, 4).join(", ") + (items.length > 4 ? "…" : "") : ""}
            {family.repeatedCount > 0 && <em className="listing-repeated">{family.repeatedCount} repetidos</em>}
          </small>
        </div>
      </div>
      <p className="pub-why">{reasons.length === 1 ? reasons[0] : "Cada anúncio tem um motivo diferente. Abra para ver."}</p>
      <dl className="pub-numbers">
        <div><dt>Pedidos 30 dias</dt><dd>{integer.format(orders)}</dd></div>
        <div><dt>Estoque somado</dt><dd>{integer.format(stock)}</dd></div>
        {spent > 0 && (
          <>
            <div><dt>Gasto 30 dias</dt><dd>{money.format(spent)}</dd></div>
            <div><dt>Vendas atribuídas</dt><dd>{money.format(sold)}<small>{integer.format(units)} un.</small></dd></div>
          </>
        )}
      </dl>
      <details className="pub-family-list">
        <summary>Ver os {items.length} anúncios</summary>
        <ul>
          {family.members.map((m) => (
            <ProductCard key={m.item.mlItemId} item={m.item.item} label={m.variant || undefined} groups={groupsById.get(m.item.mlItemId) ?? []} allowPause={allowPause} onDone={onDone} />
          ))}
        </ul>
      </details>
    </li>
  );
}

function ProductCard({ item, groups, allowPause, onDone, label }: { item: PortfolioItem; groups: AdGroup[]; allowPause: boolean; onDone: () => void; label?: string }) {
  const [confirming, setConfirming] = useState(false);
  const [working, setWorking] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  const plan = planFor(item, groups, allowPause);
  async function apply() {
    if (!plan) return;
    setWorking(true);
    setResult(null);
    try {
      await sendAct(plan.step);
      setResult({ ok: true, text: "Feito no Mercado Ads. A mudança aparece nos números em algumas horas." });
      setConfirming(false);
      onDone();
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Não foi possível aplicar.";
      setResult({ ok: false, text: msg });
    } finally {
      setWorking(false);
    }
  }
  const meta = ACTIONS[item.action];
  const spent = groups.reduce((s, g) => s + g.metrics.cost, 0);
  const sold = groups.reduce((s, g) => s + g.metrics.totalAmount, 0);
  const units = groups.reduce((s, g) => s + g.metrics.units, 0);
  const after = groups.length === 1 ? groups[0].margin.profitAfterAds : null;
  const thumb = groups.find((g) => g.product?.thumbnail)?.product?.thumbnail;
  return (
    <li className={"pub-card tone-" + meta.tone}>
      <div className="pub-card-head">
        {thumb ? <img src={thumb} alt="" /> : <span className="pub-thumb" aria-hidden="true">{item.title.slice(0, 1)}</span>}
        <div>
          <span className={"pub-verb tone-" + meta.tone}>{meta.verb}</span>
          <strong title={item.title}>{label ?? item.title}</strong>
        </div>
      </div>
      <p className="pub-why">{item.reason}</p>
      <dl className="pub-numbers">
        {item.action === "Testar Ads" && (
          <>
            <div><dt>Orçamento</dt><dd>{money.format(item.daily)}<small>/dia</small></dd></div>
            <div><dt>Na semana</dt><dd>até {money.format(item.total)}</dd></div>
            <div><dt>ACOS máximo</dt><dd>{pct(item.acosTarget)}</dd></div>
          </>
        )}
        {spent > 0 && (
          <>
            <div><dt>Gasto 30 dias</dt><dd>{money.format(spent)}</dd></div>
            <div><dt>Vendas atribuídas</dt><dd>{money.format(sold)}<small>{integer.format(units)} un.</small></dd></div>
            {after != null && (
              <div><dt>Resultado do produto após Ads</dt><dd className={after < 0 ? "danger-value" : "good-value"}>{money.format(after)}</dd></div>
            )}
          </>
        )}
        {item.perUnit > 0 && item.action !== "Testar Ads" && (
          <div><dt>Pode custar por venda</dt><dd>até {money.format(item.perUnit)}</dd></div>
        )}
      </dl>
      <div className="pub-card-actions">
        {item.action === "Testar Ads" && (
          <p>Confira o orçamento da campanha no Mercado Ads antes de incluir o produto. O Radar não altera a campanha para este teste.</p>
        )}
        {plan && !confirming && (
          <button type="button" className={item.action === "Pausar e revisar" ? "clean-secondary" : "clean-primary"} onClick={() => { setConfirming(true); setResult(null); }}>
            {plan.label}
          </button>
        )}
        {plan && confirming && (
          <div className="pub-confirm" role="group" aria-label="Confirmar mudança no Mercado Ads">
            <p>{plan.text}</p>
            <div>
              <button type="button" className="clean-primary" disabled={working} onClick={() => void apply()}>{working ? "Aplicando…" : "Confirmar"}</button>
              <button type="button" className="clean-secondary" disabled={working} onClick={() => setConfirming(false)}>Cancelar</button>
            </div>
          </div>
        )}
        {result && <p className={"pub-result" + (result.ok ? " is-ok" : " is-error")} role={result.ok ? "status" : "alert"}>{result.text}</p>}
        {(meta.lane === "invest" || item.action === "Pausar e revisar") && (
          <a className="pub-manager-link" href={ADS_MANAGER} target="_blank" rel="noreferrer">
            {plan ? "Ou ajuste no Mercado Ads ↗" : item.action === "Testar Ads" ? "Configurar teste no Mercado Ads ↗" : "Ajustar no Mercado Ads ↗"}
          </a>
        )}
        {item.action === "Revisar oferta" && (
          <a className="clean-primary" href={"/melhorar-anuncio?item=" + encodeURIComponent(item.id)}>Melhorar o anúncio</a>
        )}
        <details>
          <summary>Ver números</summary>
          <p>
            {item.id} · {item.orders} pedido(s) pago(s) · {item.visits ?? "—"} visitas · {item.stock} em estoque
          </p>
          <p>
            {item.median == null
              ? "Ainda não há ofertas parecidas suficientes para comparar preço."
              : "Preço do meio entre " + item.offers + " ofertas parecidas: " + money.format(item.median) + "."}
          </p>
        </details>
      </div>
    </li>
  );
}
