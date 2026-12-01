"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import type { Portfolio, PortfolioItem } from "@/lib/ads-portfolio";
import type { AdsMarginResult } from "@/lib/ads-margin";
import { budgetWithTest } from "@/lib/ads-actions-rules";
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
  metrics: { cost: number; totalAmount: number; acos: number };
};

type AdsPayload = {
  dataStatus?: "OK" | "PARTIAL" | "ERROR";
  enabled: boolean;
  days: number;
  error?: string;
  message?: string;
  summary?: {
    cost: number;
    total_amount: number;
    units_quantity: number;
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
  "Aumentar orçamento": { lane: "invest", verb: "Aumente o orçamento", tone: "good" },
  "Pausar e revisar": { lane: "fix", verb: "Pause o anúncio pago", tone: "risk" },
  "Revisar oferta": { lane: "fix", verb: "Ajuste o anúncio antes de pagar por visitas", tone: "warn" },
  Manter: { lane: "keep", verb: "Deixe como está", tone: "brand" },
  "Aguardar dados": { lane: "wait", verb: "Ainda sem decisão", tone: "muted" },
  "Sem aporte": { lane: "wait", verb: "Não invista agora", tone: "muted" },
};

const LANES: { key: Lane; title: string; empty: string }[] = [
  { key: "invest", title: "Vale investir", empty: "Nenhum produto pede mais investimento agora." },
  { key: "fix", title: "Pausar ou corrigir", empty: "Nenhum anúncio pago está dando prejuízo." },
  { key: "keep", title: "Está funcionando", empty: "Nenhum anúncio pago ativo com resultado medido." },
];

export function AdvertisingDashboard() {
  const [review, setReview] = useState<Portfolio | null>(null);
  const [ads, setAds] = useState<AdsPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [term, setTerm] = useState("");

  const load = useCallback(async (fresh = false) => {
    setLoading(true);
    setError("");
    try {
      const [r, a] = await Promise.all([
        fetch("/api/ml/ads/recommendations", { method: fresh ? "POST" : "GET", cache: "no-store" }),
        fetch("/api/ml/ads?days=30", { cache: "no-store" }),
      ]);
      const rb = await r.json().catch(() => null);
      if (!r.ok || !rb?.items) throw new Error(rb?.error || "Não foi possível analisar seus anúncios.");
      setReview(rb);
      setAds(a.ok ? await a.json().catch(() => null) : null);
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
  const byLane = (lane: Lane) => visible.filter((i) => ACTIONS[i.action].lane === lane);
  const invest = items.filter((i) => ACTIONS[i.action].lane === "invest");
  const fix = items.filter((i) => ACTIONS[i.action].lane === "fix");
  const testBudget = invest.reduce((s, i) => s + i.daily, 0);
  const needsSync = items.some((i) => i.action === "Aguardar dados" && i.reason.startsWith("Sincronize"));
  const summary = ads?.enabled && ads.dataStatus !== "ERROR" ? ads.summary : undefined;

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

  const headline = !review
    ? "Lendo seus anúncios e vendas dos últimos 30 dias…"
    : invest.length || fix.length
      ? [
          invest.length ? invest.length + " produto(s) dão lucro suficiente para anunciar" : "",
          fix.length ? fix.length + " anúncio(s) precisam de pausa ou ajuste" : "",
        ].filter(Boolean).join(" e ") + "."
      : "Nenhuma mudança urgente nos seus anúncios pagos.";

  return (
    <section className="ads-page pub-page">
      <header className="pub-hero">
        <div>
          <p className="vr-eyebrow">Publicidade</p>
          <h1>Onde colocar dinheiro em anúncio pago</h1>
          <p className="pub-lead">{headline}</p>
        </div>
        <button type="button" className="clean-secondary" disabled={loading || !!busy} onClick={() => void load(true)}>
          {loading ? "Analisando…" : "Reavaliar agora"}
        </button>
      </header>

      <section className="clean-kpi-grid pub-kpis" aria-label="Resumo de 30 dias">
        <article className="clean-kpi-card">
          <i className="vr-chip vr-chip--blue" aria-hidden="true">R$</i>
          <span>Gasto com anúncio</span>
          <strong>{summary ? money.format(summary.cost) : "—"}</strong>
          <small>{summary ? "nos últimos 30 dias" : ads && !ads.enabled ? "você ainda não usa anúncio pago" : "sem dados do Mercado Ads"}</small>
        </article>
        <article className="clean-kpi-card">
          <i className="vr-chip vr-chip--green" aria-hidden="true">↗</i>
          <span>Vendas pelo anúncio</span>
          <strong>{summary ? money.format(summary.total_amount) : "—"}</strong>
          <small>{summary ? integer.format(summary.units_quantity) + " unidade(s)" : "aparece quando houver anúncio ativo"}</small>
        </article>
        <article className={"clean-kpi-card " + (summary?.realizedProfitAfterAds != null && summary.realizedProfitAfterAds < 0 ? "radar-loss" : "accent")}>
          <i className="vr-chip vr-chip--cyan" aria-hidden="true">$</i>
          <span>Lucro depois do anúncio</span>
          <strong>{summary?.realizedProfitAfterAds != null ? money.format(summary.realizedProfitAfterAds) : "A apurar"}</strong>
          <small>
            {summary?.realizedProfitAfterAds != null
              ? "era " + money.format(summary.realizedProfitBeforeAds) + " antes do anúncio"
              : "precisa do custo dos produtos"}
          </small>
        </article>
        <article className="clean-kpi-card">
          <i className="vr-chip vr-chip--amber" aria-hidden="true">◎</i>
          <span>Sugestão para testar</span>
          <strong>{testBudget > 0 ? money.format(testBudget) : "—"}</strong>
          <small>{testBudget > 0 ? "por dia, somando os testes sugeridos" : "nenhum teste sugerido agora"}</small>
        </article>
      </section>

      <details className="pub-explain">
        <summary>Como o Radar decide?</summary>
        <p>
          Para cada produto, o Radar calcula quanto sobra de lucro em uma venda, já com taxa do Mercado Livre, frete,
          imposto e custo. O anúncio pago só vale se cada venda que ele traz custar menos do que isso.
        </p>
        <p>
          <strong>ACOS</strong> é quanto do preço vai para o anúncio. Exemplo: ACOS de 10% num produto de R$ 50 quer dizer
          R$ 5 de anúncio por venda. O Radar diz o ACOS máximo que mantém o produto no lucro.
        </p>
      </details>

      {error && <p role="alert" className="ads-note">{error}</p>}
      {summary && summary.profitCoveragePercent < 70 && summary.cost > 0 && (
        <p className="ads-note">
          Só {pct(summary.profitCoveragePercent)} dos pedidos têm custo informado. <a href="/vendas">Complete os custos</a> para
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

      {review && items.length > 6 && (
        <label className="pub-search">
          <span className="sr-only">Buscar produto</span>
          <input type="search" placeholder="Buscar produto pelo nome ou código MLB" value={term} onChange={(e) => setTerm(e.target.value)} />
        </label>
      )}
      {review && needle && !visible.length && <p className="pub-empty">Nenhum produto corresponde à busca.</p>}
      {review && !items.length && (
        <p className="pub-empty">Sincronize seus anúncios na integração com o Mercado Livre para receber recomendações.</p>
      )}

      {review && items.length > 0 && (
        <div className="pub-lanes">
          {LANES.map((lane) => {
            const list = byLane(lane.key);
            if (needle && !list.length) return null;
            // Variações do mesmo produto (cores, kits, anúncios repetidos) viram um cartão só.
            const families = groupListings(list.map((item) => ({ mlItemId: item.id, title: item.title, item })));
            const campaignList = (ads?.campaigns ?? []).filter((c) => c.id);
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
                      <ProductCard key={f.key} item={f.members[0].item.item} groups={groupsById.get(f.key) ?? []} campaigns={campaignList} onDone={() => load(true)} />
                    ) : (
                      <FamilyCard key={f.key} family={f} groupsById={groupsById} campaigns={campaignList} onDone={() => load(true)} />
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

      {!!ads?.campaigns?.length && (
        <details className="clean-panel ads-campaigns-details">
          <summary>Suas campanhas no Mercado Ads ({ads.campaigns.length})</summary>
          <div className="clean-table-wrap">
            <table className="clean-table ads-table">
              <thead>
                <tr><th>Campanha</th><th>Situação</th><th>Orçamento/dia</th><th>Gasto</th><th>Vendas</th><th>ACOS</th></tr>
              </thead>
              <tbody>
                {ads.campaigns.map((c, index) => (
                  <tr key={c.id ?? c.name + index}>
                    <td><strong>{c.name}</strong></td>
                    <td>{c.status.toLowerCase() === "active" ? "Ativa" : c.status.toLowerCase() === "paused" ? "Pausada" : c.status}</td>
                    <td>{c.budget == null ? "—" : money.format(c.budget)}</td>
                    <td>{money.format(c.metrics.cost)}</td>
                    <td>{money.format(c.metrics.totalAmount)}</td>
                    <td>{pct(c.metrics.acos)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      )}

      {ads?.dataStatus === "PARTIAL" && <p role="status" className="ads-note">O Mercado Livre devolveu dados parciais das campanhas. Reavalie antes de mudar orçamento.</p>}
      <p className="pilot-foot">
        Análise dos últimos 30 dias{review ? ", feita em " + new Date(review.checkedAt).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" }) : ""}.
        Pausar, colocar em campanha e mudar orçamento acontecem só quando você confirma, e ficam registrados. Criar campanha nova
        e ajustes finos continuam no{" "}
        <a href={ADS_MANAGER} target="_blank" rel="noreferrer">Mercado Ads</a>.
      </p>
    </section>
  );
}

type Act =
  | { action: "PAUSE" | "ACTIVATE"; mlItemId: string }
  | { action: "ADD_TO_CAMPAIGN"; mlItemId: string; campaignId: string }
  | { action: "SET_BUDGET"; campaignId: string; budget: number; expectedBudget: number | null };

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
function planFor(item: PortfolioItem, groups: AdGroup[], campaigns: Campaign[], chosen: string) {
  const sponsored = groups.length === 1 ? groups[0] : null;
  if (item.action === "Pausar e revisar" && sponsored)
    return { label: "Pausar anúncio pago", text: "O anúncio pago deste produto para de gastar agora. As vendas normais continuam e você pode reativar depois.", steps: [{ action: "PAUSE", mlItemId: item.id } as Act] };
  if (item.action === "Testar Ads") {
    const campaign = campaigns.find((c) => c.id === chosen);
    if (!campaign) return null;
    const budget = budgetWithTest(campaign.budget, item.daily);
    return {
      label: "Começar teste",
      text: "Coloca o produto na campanha “" + campaign.name + "” e sobe o orçamento dela de " + (campaign.budget == null ? "—" : money.format(campaign.budget)) + " para " + money.format(budget) + " por dia (" + money.format(item.daily) + " a mais). Depois, o Radar mostra aqui se as vendas pelo anúncio deram lucro.",
      steps: [
        { action: "ADD_TO_CAMPAIGN", mlItemId: item.id, campaignId: campaign.id! } as Act,
        { action: "SET_BUDGET", campaignId: campaign.id!, budget, expectedBudget: campaign.budget } as Act,
      ],
    };
  }
  if (item.action === "Aumentar orçamento" && sponsored?.campaignId) {
    const campaign = campaigns.find((c) => c.id === sponsored.campaignId);
    if (!campaign || campaign.budget == null) return null;
    const budget = Math.ceil(campaign.budget * 1.3 * 100) / 100;
    return {
      label: "Subir orçamento 30%",
      text: "Sobe o orçamento da campanha “" + campaign.name + "” de " + money.format(campaign.budget) + " para " + money.format(budget) + " por dia. Os outros produtos da campanha também recebem mais verba.",
      steps: [{ action: "SET_BUDGET", campaignId: campaign.id!, budget, expectedBudget: campaign.budget } as Act],
    };
  }
  return null;
}

type FamilyEntry = { mlItemId: string; title: string; item: PortfolioItem };

/** Um produto com vários anúncios: mostra o resumo e abre cada anúncio com a ação dele. */
function FamilyCard({ family, groupsById, campaigns, onDone }: { family: ListingGroup<FamilyEntry>; groupsById: Map<string, AdGroup[]>; campaigns: Campaign[]; onDone: () => void }) {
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
            <div><dt>Vendeu pelo anúncio</dt><dd>{money.format(sold)}<small>{integer.format(units)} un.</small></dd></div>
          </>
        )}
      </dl>
      <details className="pub-family-list">
        <summary>Ver os {items.length} anúncios</summary>
        <ul>
          {family.members.map((m) => (
            <ProductCard key={m.item.mlItemId} item={m.item.item} label={m.variant || undefined} groups={groupsById.get(m.item.mlItemId) ?? []} campaigns={campaigns} onDone={onDone} />
          ))}
        </ul>
      </details>
    </li>
  );
}

function ProductCard({ item, groups, campaigns, onDone, label }: { item: PortfolioItem; groups: AdGroup[]; campaigns: Campaign[]; onDone: () => void; label?: string }) {
  const active = campaigns.filter((c) => c.status.toLowerCase() === "active");
  const [chosen, setChosen] = useState((active[0] ?? campaigns[0])?.id ?? "");
  const [confirming, setConfirming] = useState(false);
  const [working, setWorking] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  const plan = planFor(item, groups, campaigns, chosen);
  async function apply() {
    if (!plan) return;
    setWorking(true);
    setResult(null);
    let done = 0;
    try {
      for (const step of plan.steps) {
        await sendAct(step);
        done++;
      }
      setResult({ ok: true, text: "Feito no Mercado Ads. A mudança aparece nos números em algumas horas." });
      setConfirming(false);
      onDone();
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Não foi possível aplicar.";
      setResult({ ok: false, text: done ? "A primeira parte foi aplicada, a segunda não: " + msg : msg });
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
            <div><dt>Vendeu pelo anúncio</dt><dd>{money.format(sold)}<small>{integer.format(units)} un.</small></dd></div>
            {after != null && (
              <div><dt>Lucro do produto no mês</dt><dd className={after < 0 ? "danger-value" : "good-value"}>{money.format(after)}</dd></div>
            )}
          </>
        )}
        {item.perUnit > 0 && item.action !== "Testar Ads" && (
          <div><dt>Pode custar por venda</dt><dd>até {money.format(item.perUnit)}</dd></div>
        )}
      </dl>
      <div className="pub-card-actions">
        {item.action === "Testar Ads" && campaigns.length > 1 && (
          <label className="pub-campaign">
            <span>Campanha</span>
            <select className="clean-select" value={chosen} onChange={(e) => { setChosen(e.target.value); setConfirming(false); }}>
              {campaigns.map((c) => <option key={c.id} value={c.id!}>{c.name}{c.budget != null ? " · " + money.format(c.budget) + "/dia" : ""}</option>)}
            </select>
          </label>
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
            {plan ? "Ou ajuste no Mercado Ads ↗" : item.action === "Testar Ads" ? "Criar campanha no Mercado Ads ↗" : "Ajustar no Mercado Ads ↗"}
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
