"use client";

import { useEffect, useState } from "react";
import { orderMessage, type PurchaseOrder } from "@/lib/purchase-order";

type Payload = {
  orders: PurchaseOrder[];
  historyComplete: boolean;
  days: number;
  settings: { leadTimeDays: number; safetyDays: number; coverageDays: number };
  error?: string;
};

const money = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });

export function PurchaseOrders() {
  const [data, setData] = useState<Payload | null>(null);
  const [error, setError] = useState("");
  const [focusedItem, setFocusedItem] = useState("");

  useEffect(() => {
    setFocusedItem(new URLSearchParams(window.location.search).get("item") ?? "");
    let active = true;
    fetch("/api/purchase-order", { cache: "no-store" })
      .then(async (r) => {
        const body = (await r.json().catch(() => ({}))) as Payload;
        if (!r.ok || !Array.isArray(body.orders)) throw new Error(body.error || "Não foi possível montar o pedido.");
        if (active) setData(body);
      })
      .catch((e) => { if (active) setError(e instanceof Error ? e.message : "Falha ao carregar."); });
    return () => { active = false; };
  }, []);

  return (
    <section className="po-page">
      <header className="page-header clean-page-header">
        <div>
          <p className="page-kicker">Comprar</p>
          <h1>Reposição de estoque</h1>
          <p>Revise as quantidades por fornecedor antes de preparar o pedido.</p>
        </div>
      </header>

      {error && <div className="error">{error}</div>}
      {!data && !error && <div className="clean-loading">Calculando o que repor...</div>}

      {data && (
        <>
          {!data.historyComplete && <p className="po-warn" role="status">Histórico de vendas incompleto. <a href="/vendas">Ver vendas e sincronizar</a></p>}
          <details className="work-details"><summary>Critérios de reposição</summary>
            <p>Prazo padrão de entrega de {data.settings.leadTimeDays} dias, com {data.settings.safetyDays} dias de segurança. O cálculo usa {data.days} dias de vendas e sugere cobertura para {data.settings.coverageDays} dias. O prazo cadastrado no fornecedor tem preferência.</p>
            <a href="/configuracoes">Ajustar prazos</a>
          </details>
          {!data.orders.length ? (
            <div className="clean-panel module-empty">
              <strong>{data.historyComplete ? "Nada para repor agora" : "Aguardando histórico completo"}</strong>
              <span>{data.historyComplete ? "O estoque dos produtos com vendas cobre o prazo de reposição." : "Sincronize as vendas para confirmar a necessidade de compra."}</span>
            </div>
          ) : (
            <div className="po-list">
              {data.orders.map((order) => <OrderCard key={order.name} order={order} focusedItem={focusedItem} startOpen={data.orders.length <= 2} />)}
            </div>
          )}
        </>
      )}
    </section>
  );
}

function OrderCard({ order, focusedItem, startOpen }: { order: PurchaseOrder; focusedItem: string; startOpen?: boolean }) {
  const [qty, setQty] = useState<Record<string, string>>(Object.fromEntries(order.lines.map((l) => [l.mlItemId, String(l.quantity)])));
  const [copyError, setCopyError] = useState(false);
  const [copied, setCopied] = useState(false);
  const lines = order.lines
    .map((l) => ({ ...l, quantity: Math.max(0, Math.floor(Number(qty[l.mlItemId]) || 0)) }))
    .filter((l) => l.quantity > 0);
  const total = lines.reduce((s, l) => s + (l.unitCost ?? 0) * l.quantity, 0);
  const missingCost = lines.some((l) => l.unitCost == null);
  const phone = order.contact?.phone?.replace(/\D/g, "");
  const valueGap = order.minimumValue == null ? null : order.minimumValue - total;
  const unitsGap = order.minimumUnits == null ? null : order.minimumUnits - lines.reduce((s, l) => s + l.quantity, 0);

  const minimumPending = (valueGap ?? 0) > 0 || (unitsGap ?? 0) > 0;
  const missingSupplier = order.name === "Sem fornecedor";
  const pending = !lines.length ? "Selecione as unidades do pedido"
    : missingSupplier ? "Vincule um fornecedor ao produto"
    : !lines.every(line => line.purchaseEligible) ? "Revise a margem e o histórico dos produtos"
    : minimumPending ? "Pedido abaixo do mínimo do fornecedor" : "";
  const canContactSupplier = !pending;
  const message = canContactSupplier ? orderMessage(order, lines) : "";
  const whatsapp = phone && /^\d{10,11}$/.test(phone) ? "55" + phone : phone;

  async function copy() {
    if (!canContactSupplier) return;
    setCopyError(false);
    try {
      await navigator.clipboard.writeText(message);
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    } catch { setCopyError(true); }
  }

  return (
    <details open={startOpen || order.lines.some(line => line.mlItemId === focusedItem) || undefined} className={`clean-panel po-card${order.urgent ? " po-card--urgent" : ""}`}>
      <summary className="po-card-head">
        <div>
          <strong className="po-supplier-name">{order.name}</strong>
          <span className="po-readiness">{pending || "Pronto para preparar"} · {lines.length} {lines.length === 1 ? "produto" : "produtos"}</span>
          <small>
            {order.registered
              ? [order.contact?.name, order.contact?.phone, order.leadTimeDays != null ? `entrega em ${order.leadTimeDays} dia(s)` : null].filter(Boolean).join(" · ") || "Cadastro sem contato"
              : order.name === "Sem fornecedor"
                ? "Produtos sem fornecedor vinculado"
                : "Fornecedor não cadastrado"}
          </small>
        </div>
        <div className="po-total">
          <span>{missingCost ? "Estimativa parcial" : "Compra estimada"}</span>
          <strong>{money.format(total)}</strong>
          <small>{lines.reduce((s, l) => s + l.quantity, 0)} un.</small>
        </div>
      </summary>

      <div className="po-table-wrap">
        <table className="po-table is-labeled">
          <thead>
            <tr>
              <th>Produto</th>
              <th className="num">Estoque</th>
              <th className="num">Cobertura</th>
              <th className="num">Qtd. sugerida</th>
              <th className="num">Custo un.</th>
              <th className="num">Subtotal</th>
            </tr>
          </thead>
          <tbody>
            {order.lines.map((l) => {
              const q = Math.max(0, Math.floor(Number(qty[l.mlItemId]) || 0));
              return (
                <tr key={l.mlItemId} className={l.mlItemId === focusedItem ? "po-focused" : undefined}>
                  <td data-label="Produto">
                    <strong title={l.title}>{l.title}</strong>
                    <small>vende {l.dailyUnits.toLocaleString("pt-BR")} por dia</small>
                    <small className={l.purchaseEligible ? "po-eligible" : "po-ineligible"}>
                      {l.purchaseEligible ? "Elegível para reposição" : l.eligibilityReason}
                    </small>
                  </td>
                  <td className="num" data-label="Estoque">{l.stock}</td>
                  <td className={`num ${l.urgent ? "danger-value" : ""}`} data-label="Cobertura">{l.stockDays} dia(s)</td>
                  <td className="num" data-label="Qtd. sugerida">
                    <input
                      inputMode="numeric"
                      aria-label={`Quantidade de ${l.title}`}
                      value={qty[l.mlItemId] ?? ""}
                      onChange={(e) => setQty((v) => ({ ...v, [l.mlItemId]: e.target.value.replace(/\D/g, "") }))}
                    />
                  </td>
                  <td className="num" data-label="Custo un.">{l.unitCost == null ? <a href={`/produtos?item=${l.mlItemId}`}>informar</a> : money.format(l.unitCost)}</td>
                  <td className="num" data-label="Subtotal">{l.unitCost == null ? "—" : money.format(l.unitCost * q)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {minimumPending && (
        <p className="po-warn">
          {(valueGap ?? 0) > 0 && `Faltam ${money.format(valueGap!)} para o pedido mínimo deste fornecedor. `}
          {(unitsGap ?? 0) > 0 && `Faltam ${unitsGap} un. para o mínimo de unidades.`}
        </p>
      )}

      <div className="po-actions">
        <button type="button" className="vr-btn vr-btn--small" disabled={!canContactSupplier} title={pending || undefined} onClick={() => void copy()}>
          {copied ? "Mensagem copiada" : "Copiar mensagem"}
        </button>
        {canContactSupplier && whatsapp && /^55\d{10,11}$/.test(whatsapp) && (
          <a className="vr-btn vr-btn--ghost vr-btn--small" href={`https://wa.me/${whatsapp}?text=${encodeURIComponent(message)}`} target="_blank" rel="noreferrer">
            Abrir no WhatsApp
          </a>
        )}
        {canContactSupplier && order.contact?.email && (
          <a className="vr-btn vr-btn--ghost vr-btn--small" href={`mailto:${order.contact.email}?subject=${encodeURIComponent("Pedido de compra")}&body=${encodeURIComponent(message)}`}>
            Abrir e-mail
          </a>
        )}
        {missingSupplier && lines.length > 0 && <a href={`/produtos?item=${encodeURIComponent(lines[0].mlItemId)}`}>Vincular fornecedor</a>}
        {!order.registered && !missingSupplier && <a href="/fornecedores">Cadastrar fornecedor</a>}
      </div>
      {copyError && <p role="status">Seu navegador bloqueou a cópia. Selecione o texto em “Ver mensagem”.</p>}
      <details className="po-preview">
        <summary>Ver mensagem</summary>
        {canContactSupplier ? <pre>{message}</pre> : <p>{pending}.</p>}
      </details>
    </details>
  );
}
