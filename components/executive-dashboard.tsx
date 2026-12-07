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
type Pulse = { days: number; current: PulseSum; previous: PulseSum; yesterday: PulseSum; today: PulseSum };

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
      const results = await Promise.all(
        ["/api/ml/sales?days=90&refresh=1", "/api/ml/products?refresh=1"].map(
          async (url) => {
            const response = await fetch(url, { cache: "no-store" });
            const body = await response.json();
            if (!response.ok)
              throw new Error(body.error ?? "Falha ao atualizar dados.");
            return body;
          },
        ),
      );
      await load();
      setRefreshVersion(v => v + 1);
      const cut = results.find((r) => r.sync?.truncated);
      if (cut)
        setError(
          `Sua loja tem mais pedidos do que o Radar lê de uma vez: importei os últimos ${cut.sync.coveredDays ?? "poucos"} dias. Os números de períodos maiores ficam incompletos.`,
        );
    } catch (caught) {
      setError(
        caught instanceof Error ? caught.message : "Falha ao atualizar.",
      );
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
  const greeting = useGreeting();
  const storeName = visible?.workspaceName || visible?.nickname || "sua loja";
  return (
    <section className="overview-dashboard home-v2" aria-busy={loading || refreshing}>
      <header className="home-hero">
        <div className="home-hero-copy">
          <p className="vr-eyebrow">Vidalys Radar <span>•</span> {visible?.nickname || storeName}</p>
          <h1>{greeting}, {storeName}.</h1>
          <p>
            {visible?.connected && pulse
              ? `Ontem você vendeu ${money.format(pulse.yesterday.revenue)} em ${pulse.yesterday.orders} pedido${pulse.yesterday.orders === 1 ? "" : "s"}` +
                (pulse.today.orders ? `; hoje já são ${pulse.today.orders}.` : ".") +
                " Logo abaixo está o que fazer primeiro."
              : visible?.connected
                ? "Lendo suas vendas…"
                : "O Radar lê suas vendas, estoque e anúncios e diz o que fazer, em linguagem simples."}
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

      <section className="home-decision-links" aria-label="Atalhos para decidir">
        <Link href="/onde-comprar">
          <span>01 · Compra</span><strong>Descobrir onde comprar</strong>
          <small>Compare fornecedor, lote e custo entregue.</small>
        </Link>
        <Link href="/analisar">
          <span>02 · Margem</span><strong>Calcular quanto sobra</strong>
          <small>Confira tarifas, frete e custo antes de vender.</small>
        </Link>
        <Link href="/melhorar-anuncio">
          <span>03 · Venda</span><strong>Melhorar meus anúncios</strong>
          <small>Veja o que corrigir antes de investir em Ads.</small>
        </Link>
      </section>

      {error && (
        <div className="error" role="alert">
          {error} <button onClick={() => void load()}>Tentar novamente</button>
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
          <section className="clean-kpi-grid home-kpis" aria-label="Indicadores do período">
            <article className="clean-kpi-card">
              <i className="vr-chip vr-chip--blue" aria-hidden="true">R$</i>
              <span>Vendas</span>
              <strong>{money.format(summary?.grossRevenue ?? 0)}</strong>
              <Delta d={pulse?.days === days ? delta(pulse.current.revenue, pulse.previous.revenue) : null} days={days} />
              <small>
                {summary?.orders ?? 0} pedidos · {summary?.units ?? 0} unidades
              </small>
            </article>
            <article className={"clean-kpi-card " + (summary && summary.realizedProfit < 0 ? "radar-loss" : "accent")}>
              <i className="vr-chip vr-chip--cyan" aria-hidden="true">↗</i>
              <span>Lucro</span>
              <strong>
                {summary?.profitReadyCount ? money.format(summary.realizedProfit) : "A apurar"}
              </strong>
              <Delta d={pulse?.days === days ? delta(pulse.current.profit, pulse.previous.profit) : null} days={days} />
              <small>
                antes de anúncios · {summary?.profitReadyCount ?? 0} pedidos com custo
              </small>
            </article>
            <article className="clean-kpi-card">
              <i className="vr-chip vr-chip--green" aria-hidden="true">%</i>
              <span>Margem</span>
              <strong>{percent(summary?.realizedMarginPercent ?? null)}</strong>
              <small>
                {coverage == null ? "sem vendas no período" : <>de cada R$ 100 vendidos · <Link href="/vendas">ver vendas</Link></>}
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
              Seu imposto ainda não foi informado, então o lucro considera 0% de imposto.{" "}
              <Link href="/configuracoes">Informar agora</Link>
            </p>
          )}

          <section className="home-today" aria-label="O que fazer hoje">
            <div className="home-grid">
              <PilotBriefing key={refreshVersion} />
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
                ? `Vendas atualizadas em ${new Date(visible.lastSyncedAt).toLocaleString("pt-BR")}`
                : "Vendas ainda não sincronizadas"}
            </span>
          </footer>
        </>
      )}
    </section>
  );
}

function Delta({ d, days }: { d: { text: string; tone: string } | null; days: number }) {
  if (!d) return null;
  return (
    <span className={"home-delta is-" + d.tone} title={`Comparado com os ${days} dias anteriores`}>
      {d.text} <i>vs. {days} dias antes</i>
    </span>
  );
}
