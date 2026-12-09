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
    } catch (caught) {
      if (current === run.current)
        setError(
          caught instanceof Error ? caught.message : "Falha de conexão.",
        );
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
      await load();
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
      setError(notices.join(" "));
    } finally {
      setRefreshing(false);
    }
  }
  const visible = data?.days === days ? data : null;
  const decisions = visible?.decisions ?? [];
  const inventoryCapital = decisions.reduce(
    (sum, d) => sum + (d.inventoryCapital ?? 0),
    0,
  );
  const summary = visible?.summary;
  const coverage = summary?.profitCoveragePercent;
  const reportComplete = visible?.reportComplete === true;
  const comparison = pulse?.days === days && pulse.comparisonCovered && reportComplete ? pulse : null;
  const daily = pulse?.days === days && pulse.dailyCovered ? pulse : null;
  const greeting = useGreeting();
  const storeName = visible?.nickname || visible?.workspaceName || "sua loja";
  return (
    <section className="overview-dashboard home-v2" aria-busy={loading || refreshing}>
      <header className="home-hero">
        <div className="home-hero-copy">
          <p className="vr-eyebrow">{visible?.connected ? "Minha loja · Mercado Livre" : "Vidalys Radar"}</p>
          <h1>{greeting}, {storeName}.</h1>
          <p>
            {visible?.connected && daily
              ? `Nos dados importados, ontem você vendeu ${money.format(daily.yesterday.revenue)} em ${daily.yesterday.orders} pedido${daily.yesterday.orders === 1 ? "" : "s"}.`
              : visible?.connected
                ? "Crie anúncios, revise suas ofertas e acompanhe o que sobra de cada venda."
                : "Acompanhe os anúncios, o estoque e o lucro da sua loja."}
          </p>
        </div>
        <div className="home-hero-actions">
          <div className="vr-segmented" role="group" aria-label="Período dos indicadores">
            {[7, 30, 90].map((d) => (
              <button key={d} type="button" aria-pressed={days === d} disabled={refreshing} onClick={() => setDays(d)}>
                {d} dias
              </button>
            ))}
          </div>
          <button
            className="clean-secondary"
            onClick={() => void refresh()}
            disabled={refreshing || loading || !visible?.connected}
          >
            {refreshing ? "Atualizando…" : "Atualizar dados"}
          </button>
        </div>
      </header>

      {error && (
        <div className="error" role="alert">
          {error} <button onClick={() => void (visible?.connected ? refresh() : load())} disabled={refreshing}>Tentar novamente</button>
        </div>
      )}
      {loading && !visible && (
        <div className="radar-skeleton" role="status">
          <span /> <span /> <span />
          <p>Preparando as decisões da sua operação…</p>
        </div>
      )}
      {visible && !visible.connected && (
        <section className="radar-welcome clean-panel">
          <h2>Conecte o Mercado Livre</h2>
          <p>
            Conecte sua conta e o Radar mostra quanto sobra em cada produto e o que fazer primeiro.
          </p>
          <div className="radar-start-steps">
            <span>01 · Conectar Mercado Livre</span>
            <span>02 · Informar custos e imposto</span>
            <span>03 · Seguir as ações do dia</span>
          </div>
          <Link className="clean-primary" href="/integracoes">
            Conectar minha conta
          </Link>
        </section>
      )}
      {visible?.connected && (
        <>
          <nav className="home-seller-actions" aria-label="Atalhos de vendedor">
            <Link className="home-seller-action is-primary" href="/assistente-anuncios">
              <strong>Criar anúncio <span aria-hidden="true">+</span></strong>
              <small>Monte a oferta, cote o frete e revise antes de publicar.</small>
            </Link>
            <Link className="home-seller-action" href="/anuncios">
              <strong>Meus anúncios <Arrow /></strong>
              <small>Confira estoque, preço e status no Mercado Livre.</small>
            </Link>
            <Link className="home-seller-action" href="/vendas">
              <strong>Ver lucro por venda <Arrow /></strong>
              <small>Compare o valor vendido com as cobranças e seus custos.</small>
            </Link>
            {draft && <Link className="home-resume-draft" href={"/assistente-anuncios?rascunho=" + encodeURIComponent(draft.id)}>
              <span>{draft.status === "PUBLISHING" ? "Consultar envio pendente" : "Retomar rascunho"}</span>
              <strong>{draft.name}</strong>
              <span aria-hidden="true"><Arrow /></span>
            </Link>}
          </nav>
          {!reportComplete && <p className="home-note">Histórico incompleto para os {days} dias selecionados. Os totais consideram somente os pedidos já importados.</p>}
          <section className="clean-kpi-grid home-kpis" aria-label="Indicadores do período">
            <article className="clean-kpi-card">
              <i className="vr-chip vr-chip--blue" aria-hidden="true">R$</i>
              <span>Vendas</span>
              <strong>{summary && (summary.orders > 0 || reportComplete) ? money.format(summary.grossRevenue) : "Não conferido"}</strong>
              <Delta d={comparison ? delta(comparison.current.revenue, comparison.previous.revenue) : null} days={days} />
              <small>
                {summary && (summary.orders > 0 || reportComplete)
                  ? `${summary.orders} pedidos · ${summary.units} unidades`
                  : "Aguardando histórico do Mercado Livre"}
              </small>
            </article>
            <article className={"clean-kpi-card " + (summary && summary.realizedProfit < 0 ? "radar-loss" : "accent")}>
              <i className="vr-chip vr-chip--cyan" aria-hidden="true">↗</i>
              <span>{coverage === 100 && reportComplete ? "Lucro" : "Lucro apurado"}</span>
              <strong>
                {summary?.profitReadyCount ? money.format(summary.realizedProfit) : "A apurar"}
              </strong>
              <Delta d={comparison && comparison.current.profitOrders === comparison.current.orders && comparison.previous.profitOrders === comparison.previous.orders ? delta(comparison.current.profit, comparison.previous.profit) : null} days={days} />
              <small>
                antes de anúncios · {summary?.profitReadyCount ?? 0} pedidos com custo
              </small>
            </article>
            <article className="clean-kpi-card">
              <i className="vr-chip vr-chip--green" aria-hidden="true">%</i>
              <span>Margem</span>
              <strong>{percent(summary?.realizedMarginPercent ?? null)}</strong>
              <small>
                {summary?.realizedMarginPercent == null
                  ? "Aguardando valores confirmados"
                  : <>sobre os pedidos com lucro apurado · <Link href="/vendas">ver vendas</Link></>}
              </small>
            </article>
            <article className="clean-kpi-card">
              <i className="vr-chip vr-chip--amber" aria-hidden="true">▣</i>
              <span>Dinheiro em estoque</span>
              <strong>
                {decisions.some((d) => d.inventoryCapital != null) ? money.format(inventoryCapital) : "A apurar"}
              </strong>
              <small>
                pelo custo de {decisions.filter((d) => d.inventoryCapital != null).length} de {decisions.length} produtos
              </small>
            </article>
          </section>

          {!visible.configured && (
            <p className="home-note">
              Seu imposto ainda não foi informado. Revise a configuração antes de usar o lucro para decidir preço ou Ads.{" "}
              <Link href="/configuracoes">Informar agora</Link>
            </p>
          )}

          <section className="home-today" aria-label="O que fazer hoje">
            <div className="home-grid">
              <PilotBriefing key={refreshVersion} historyComplete={visible.historyComplete} />
              <div className="home-side">
                <LiveFeed />
                <SetupChecklist key={refreshVersion} />
              </div>
            </div>
          </section>

          <HomeSignals key={"signals-" + refreshVersion} />

          <RadarAssistant />

          <footer className="radar-data-note">
            <span>
              {visible.lastSyncedAt
                ? `Última leitura de pedidos: ${freshness.format(new Date(visible.lastSyncedAt))} (Brasília)`
                : "Sem leitura concluída de pedidos"}
            </span>
            <span>{visible.productsSyncedAt
                ? `Última sincronização completa de anúncios: ${freshness.format(new Date(visible.productsSyncedAt))} (Brasília)`
                : "Sem sincronização completa de anúncios"}
            </span>
          </footer>
        </>
      )}
    </section>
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
