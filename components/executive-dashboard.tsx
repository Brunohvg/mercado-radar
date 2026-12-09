"use client";

import { SetupChecklist } from "@/components/setup-checklist";
import { HomeSignals } from "@/components/home-signals";
import { PilotBriefing } from "@/components/pilot-briefing";
import { RadarAssistant } from "@/components/radar-assistant";
import { LiveFeed } from "@/components/live-feed";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";

type Decision = {
  mlItemId: string;
  title: string;
  thumbnail: string | null;
  stock: number;
  units: number;
  action: string;
  label: string;
  reason: string;
  marginPercent: number | null;
  inventoryCapital: number | null;
  stockDays: number | null;
  suggestedReorder: number | null;
  capitalNeeded: number | null;
  breakEvenRoas: number | null;
  adBudgetRoomPercent: number | null;
  profitCoveragePercent: number | null;
};
type Payload = {
  connected: boolean;
  configured: boolean;
  workspaceName: string;
  nickname?: string | null;
  historyComplete: boolean;
  reportComplete: boolean;
  lastSyncedAt: string | null;
  productsSyncedAt?: string | null;
  days: number;
  summary: null | {
    orders: number;
    grossRevenue: number;
    realizedProfit: number;
    realizedMarginPercent: number | null;
    profitReadyCount: number;
    awaitingCostCount: number;
    profitCoveragePercent: number | null;
    units: number;
  };
  decisions: Decision[];
};
type PulseSum = { revenue: number; orders: number; profit: number | null; profitOrders: number };
type Pulse = { days: number; current: PulseSum; previous: PulseSum; yesterday: PulseSum; today: PulseSum; dailyCovered: boolean; comparisonCovered: boolean };
type DraftSummary = { id: string; name: string; status: string };
const draftStates = new Set(["DRAFT", "REVIEW", "VALIDATED", "ME2_PREVIEW_READY", "PUBLISHING"]);
const freshness = new Intl.DateTimeFormat("pt-BR", {
  dateStyle: "short", timeStyle: "short", timeZone: "America/Sao_Paulo",
});

/** Variação contra o período anterior, em texto curto ("↑ 12%"). */
function delta(cur: number | null, prev: number | null) {
  if (cur == null || prev == null || prev <= 0) return null;
  const d = ((cur - prev) / prev) * 100;
  if (Math.abs(d) < 1) return { text: "igual", tone: "flat" };
  return { text: `${d > 0 ? "↑" : "↓"} ${Math.abs(d).toLocaleString("pt-BR", { maximumFractionDigits: 0 })}%`, tone: d > 0 ? "up" : "down" };
}

const money = new Intl.NumberFormat("pt-BR", {
  style: "currency",
  currency: "BRL",
});
const percent = (n: number | null) =>
  n == null
    ? "—"
    : `${n.toLocaleString("pt-BR", { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%`;

// Saudação pela hora do vendedor (Brasil). Calculada só no navegador: o servidor roda em UTC
// e, à noite no Brasil, dizia "Bom dia" e ainda gerava erro de hidratação.
function useGreeting() {
  const [greeting, setGreeting] = useState("Olá");
  useEffect(() => {
    const h = Number(new Intl.DateTimeFormat("pt-BR", { hour: "numeric", hourCycle: "h23", timeZone: "America/Sao_Paulo" }).format(new Date()));
    setGreeting(h >= 5 && h < 12 ? "Bom dia" : h >= 12 && h < 18 ? "Boa tarde" : "Boa noite");
  }, []);
  return greeting;
}

export function ExecutiveDashboard() {
  const [days, setDays] = useState(30);
  const [data, setData] = useState<Payload | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");
  const run = useRef(0);
  const [refreshVersion, setRefreshVersion] = useState(0);
  const [pulse, setPulse] = useState<Pulse | null>(null);
  const [draft, setDraft] = useState<DraftSummary | null>(null);
  const connected = data?.connected === true;
  useEffect(() => {
    if (!connected) { setDraft(null); return; }
    let alive = true;
    void fetch("/api/listing-drafts", { cache: "no-store" })
      .then((r) => r.ok ? r.json() : null)
      .then((b: { drafts?: DraftSummary[] } | null) => {
        if (alive) setDraft(Array.isArray(b?.drafts) ? b.drafts.find((d) => draftStates.has(d.status)) ?? null : null);
      })
      .catch(() => { if (alive) setDraft(null); });
    return () => { alive = false; };
  }, [connected, refreshVersion]);
  useEffect(() => {
    let alive = true;
    fetch(`/api/home/pulse?days=${days}`, { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((b) => alive && b?.current && setPulse(b as Pulse))
      .catch(() => null);
    return () => {
      alive = false;
    };
  }, [days, refreshVersion]);
  const load = useCallback(async () => {
    const current = ++run.current;
    setLoading(true);
    setError("");
    try {
      const response = await fetch(`/api/decisions?days=${days}`, {
        cache: "no-store",
      });
      const payload = await response.json();
      if (!response.ok)
        throw new Error(
          payload.error ?? "Não foi possível carregar sua operação.",
        );
      if (current === run.current) setData(payload);
      return true;
    } catch (caught) {
      if (current === run.current)
        setError(caught instanceof Error ? caught.message : "Não foi possível carregar os dados da loja.");
      return false;
    } finally {
      if (current === run.current) setLoading(false);
    }
  }, [days]);
  useEffect(() => {
    void load();
    return () => {
      run.current++;
    };
  }, [load]);
  async function refresh() {
    setRefreshing(true);
    setError("");
    try {
      const [orders, listings] = await Promise.allSettled(
        ["/api/ml/sales?days=90&refresh=1", "/api/ml/products?refresh=1"].map(
          async (url) => {
            const response = await fetch(url, { cache: "no-store" });
            if (!response.ok) throw new Error("Sincronização incompleta.");
            return response.json();
          },
        ),
      );
      const loaded = await load();
      setRefreshVersion(v => v + 1);
      const notices: string[] = [];
      if (orders.status === "rejected") notices.push("Vendas não atualizadas.");
      else if (orders.value.sync?.truncated) notices.push("Parte do histórico de vendas ainda não foi atualizada.");
      if (listings.status === "rejected" || listings.value.catalogSync?.state === "FAILED")
        notices.push("Anúncios não atualizados. O último catálogo salvo foi mantido.");
      else if (listings.value.catalogSync?.state === "PARTIAL")
        notices.push("A atualização dos anúncios ficou parcial. Confira a cobertura em Anúncios.");
      else if (listings.value.catalogSync?.state === "RUNNING")
        notices.push("A atualização dos anúncios ainda está em andamento.");
      if (notices.length || loaded) setError(notices.join(" "));
    } finally {
      setRefreshing(false);
    }
  }
  const visible = data;
  const periodReady = visible?.days === days;
  const decisions = visible?.decisions ?? [];
  const inventoryCapital = decisions.reduce((sum, d) => sum + (d.inventoryCapital ?? 0), 0);
  const summary = periodReady ? visible?.summary : null;
  const coverage = summary?.profitCoveragePercent;
  const reportComplete = periodReady && visible?.reportComplete === true;
  const comparison = pulse?.days === days && pulse.comparisonCovered && reportComplete ? pulse : null;
  const salesKnown = Boolean(summary && (summary.orders > 0 || reportComplete));
  const profitKnown = Boolean(summary && summary.profitReadyCount > 0);
  const profitPartial = coverage !== 100 || !reportComplete;
  const greeting = useGreeting();
  const storeName = visible?.nickname || visible?.workspaceName || "sua loja";
  return (
    <section className="overview-dashboard home-v2 home-focus" aria-busy={loading || refreshing}>
      <header className="home-hero home-focus-hero">
        <div className="home-hero-copy">
          <p className="vr-eyebrow">{visible?.connected ? "MINHA LOJA NO MERCADO LIVRE" : "VIDALYS RADAR"}</p>
          <h1>{greeting}, {storeName}.</h1>
          <p>{visible?.connected ? "Veja o que fazer primeiro e quanto sobrou das vendas." : "Acompanhe o que vende, quanto sobra e o que fazer na sua loja."}</p>
        </div>
        {visible?.connected && <nav className="home-focus-links" aria-label="Atalhos de vendedor">
          <Link className="clean-secondary" href="/anuncios">Meus anúncios</Link>
          <Link className="clean-primary" href="/assistente-anuncios">Criar anúncio <span aria-hidden="true">+</span></Link>
        </nav>}
      </header>

      {error && (
        <div className="error" role="alert">
          {error} <button onClick={() => void (visible?.connected ? refresh() : load())} disabled={refreshing}>Tentar novamente</button>
        </div>
      )}
      {loading && !visible && <div className="radar-skeleton" role="status"><span /><span /><span /><p>Carregando sua loja…</p></div>}
      {visible && !visible.connected && (
        <section className="radar-welcome clean-panel">
          <h2>Comece pela sua conta</h2>
          <p>Conecte o Mercado Livre para acompanhar os anúncios, as vendas e as prioridades da loja.</p>
          <Link className="clean-primary" href="/integracoes">Conectar Mercado Livre</Link>
        </section>
      )}
      {visible?.connected && (
        <>
          {draft && <Link className="home-resume-draft" href={"/assistente-anuncios?rascunho=" + encodeURIComponent(draft.id)}>
            <span>{draft.status === "PUBLISHING" ? "Consultar envio pendente" : "Retomar rascunho"}</span>
            <strong>{draft.name}</strong><span aria-hidden="true"><Arrow /></span>
          </Link>}

          <div className="home-focus-grid">
            <PilotBriefing key={refreshVersion} historyComplete={visible.historyComplete} />

            <section className="clean-panel home-focus-score" aria-labelledby="focus-score-title">
              <div className="home-focus-score-head">
                <div><p className="vr-eyebrow">RESUMO DA LOJA</p><h2 id="focus-score-title">Quanto entrou e quanto sobrou</h2></div>
                <div className="vr-segmented" role="group" aria-label="Período dos indicadores">
                  {[7, 30, 90].map((d) => (
                    <button key={d} type="button" aria-pressed={days === d} disabled={refreshing} onClick={() => setDays(d)}>{d} dias</button>
                  ))}
                </div>
              </div>
              {!periodReady ? <p className="home-note" role="status">Carregando os {days} dias selecionados…</p> : !reportComplete && <p className="home-note">Histórico parcial. Os valores mostram apenas pedidos já importados.</p>}
              <div className="home-focus-money">
                <article>
                  <span>Valor das vendas</span>
                  <strong>{salesKnown && summary ? money.format(summary.grossRevenue) : "Não conferido"}</strong>
                  {salesKnown && summary && <small>{summary.orders} {summary.orders === 1 ? "pedido" : "pedidos"}</small>}
                  <Delta d={comparison ? delta(comparison.current.revenue, comparison.previous.revenue) : null} days={days} />
                </article>
                <article>
                  <span>{profitKnown && profitPartial ? "Lucro parcial" : "Lucro"}</span>
                  <strong className={summary && profitKnown && summary.realizedProfit < 0 ? "home-focus-loss" : undefined}>
                    {profitKnown && summary ? money.format(summary.realizedProfit) : reportComplete && summary?.orders === 0 ? "Sem pedidos" : "A apurar"}
                  </strong>
                  <small>{profitKnown && summary ? `Antes de Ads · ${summary.profitReadyCount} de ${summary.orders} pedidos` : "Faltam pedidos ou custos confirmados"}</small>
                </article>
              </div>
              {!visible.configured &&
                <p className="home-note">Não use o lucro para decidir preço ou publicidade sem antes <Link href="/configuracoes">informar seu imposto</Link>.</p>}
              {visible.configured && (summary?.awaitingCostCount ?? 0) > 0 &&
                <p className="home-note"><Link href="/vendas?filtro=sem-custo">Complete os custos que faltam</Link> para ver o lucro desses pedidos.</p>}
              <div className="home-focus-score-links">
                <Link href="/vendas">Ver lucro por venda <Arrow /></Link>
                <button className="clean-secondary" onClick={() => void refresh()} disabled={refreshing || loading}>{refreshing ? "Atualizando…" : "Atualizar dados"}</button>
              </div>
              <details className="home-focus-source">
                <summary>Ver como calculamos</summary>
                <p>Vendas são o valor dos pedidos considerados no relatório. O lucro desconta taxas, frete, impostos e custos de compra e operação quando estão confirmados. Ads não está incluído aqui.</p>
                <p>Quanto sobrou de cada R$ 100 vendidos, nos pedidos com lucro calculado: <strong>{percent(summary?.realizedMarginPercent ?? null)}</strong>.</p>
                <p>Última leitura de pedidos: {visible.lastSyncedAt ? freshness.format(new Date(visible.lastSyncedAt)) + " (Brasília)" : "não concluída"}.</p>
                <p>Última atualização completa dos anúncios: {visible.productsSyncedAt ? freshness.format(new Date(visible.productsSyncedAt)) + " (Brasília)" : "não concluída"}.</p>
              </details>
            </section>
          </div>

          <HomeDrawer label="Saúde da loja e estoque" description="Reputação, devoluções, MEI e dinheiro em estoque">
            <div className="home-stock-summary">
              <p><strong>Dinheiro em estoque: </strong>{decisions.some(d => d.inventoryCapital != null) ? money.format(inventoryCapital) : "A apurar"}</p>
              <small>Inclui {decisions.filter(d => d.inventoryCapital != null).length} de {decisions.length} produtos, conforme os últimos dados registrados.</small>
            </div>
            <HomeSignals key={"signals-" + refreshVersion} />
          </HomeDrawer>
          <HomeDrawer label="Mais ferramentas" description="Assistente, atividade da loja e configurações">
            <RadarAssistant />
            <div className="home-tools-grid"><LiveFeed /><SetupChecklist key={refreshVersion} /></div>
          </HomeDrawer>
        </>
      )}
    </section>
  );
}

function HomeDrawer({ label, description, children }: { label: string; description: string; children: React.ReactNode }) {
  const [opened, setOpened] = useState(false);
  return (
    <details className="clean-panel home-focus-drawer" onToggle={(event) => { if (event.currentTarget.open) setOpened(true); }}>
      <summary><span><strong>{label}</strong><small>{description}</small></span></summary>
      {opened && <div className="home-focus-drawer-content">{children}</div>}
    </details>
  );
}

function Arrow() {
  return <svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><path d="M3 8h9m-4-4 4 4-4 4" /></svg>;
}

function Delta({ d, days }: { d: { text: string; tone: string } | null; days: number }) {
  if (!d) return null;
  return (
    <span className={"home-delta is-" + d.tone} title={`Comparado com os ${days} dias anteriores`}>
      {d.text} <i>vs. {days} dias antes</i>
    </span>
  );
}
