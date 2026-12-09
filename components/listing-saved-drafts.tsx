"use client";

import { useEffect, useId, useState } from "react";
import { listingReturnHref } from "@/lib/catalog-navigation";

type Summary = { id: string; name: string; status: string; updatedAt?: string };
function updatedLabel(value?: string) {
  const date = value ? new Date(value) : null;
  return date && Number.isFinite(date.getTime()) ? date.toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" }) : "";
}

export function ListingSavedDrafts({ currentId, hasWork }: { currentId?: string; hasWork: boolean }) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [rows, setRows] = useState<Summary[] | null>(null);
  const [error, setError] = useState(false);
  const [retry, setRetry] = useState(0);
  const [pending, setPending] = useState<Summary | null>(null);
  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    fetch("/api/listing-drafts", { signal: controller.signal, cache: "no-store" })
      .then(async (response) => {
        if (!response.ok) throw new Error("Lista indisponível.");
        const result = await response.json();
        if (!Array.isArray(result.drafts)) throw new Error("Lista indisponível.");
        if (!controller.signal.aborted) setRows(result.drafts.filter((row: Summary | null) =>
          row && typeof row.name === "string" && /^c[a-z0-9]{20,30}$/.test(row.id) && row.status !== "PUBLISHED"));
      })
      .catch(() => { if (!controller.signal.aborted) setError(true); });
    return () => controller.abort();
  }, [open, retry]);

  return <section className="wiz-saved-drafts" aria-label="Rascunhos salvos do anúncio">
    <button className="vr-btn vr-btn--ghost" type="button" aria-controls={id} aria-expanded={open}
      onClick={() => { setOpen(!open); setError(false); setRows(null); setPending(null); }}>
      {open ? "Fechar rascunhos" : "Retomar rascunho salvo"}
    </button>
    <div id={id} hidden={!open} className="clean-panel wiz-saved-panel">
      {open && <>
        <h2>Rascunhos recentes</h2>
        {error ? <><p role="alert">Não consegui abrir a lista de rascunhos.</p>
          <button type="button" className="vr-btn vr-btn--ghost" onClick={() => { setError(false); setRetry(v => v + 1); }}>Tentar de novo</button></>
          : rows === null ? <p role="status">Buscando seus rascunhos…</p>
          : rows.length === 0 ? <p>Você ainda não tem rascunhos para retomar.</p>
          : <ul>{rows.map((draft) => <li key={draft.id}>
              <div><strong>{draft.name}</strong><small>{draft.status === "PUBLISHING" ? "Envio pendente de confirmação" : updatedLabel(draft.updatedAt) || "Rascunho salvo"}</small></div>
              {draft.id === currentId ? <span>Aberto agora</span> : hasWork
                ? <button className="vr-btn vr-btn--ghost" type="button" onClick={() => setPending(draft)}>Abrir</button>
                : <a className="vr-btn vr-btn--ghost" href={listingReturnHref({ rascunho: draft.id })}>Abrir</a>}
            </li>)}</ul>}
        {pending && <div className="wiz-saved-confirm" role="group" aria-label="Trocar de rascunho">
          <p role="status">Abrir “{pending.name}” pode descartar alterações não salvas deste anúncio.</p>
          <a className="vr-btn vr-btn--ghost" href={listingReturnHref({ rascunho: pending.id })}>Abrir outro rascunho</a>
          <button type="button" className="vr-btn vr-btn--ghost" onClick={() => setPending(null)}>Continuar aqui</button>
        </div>}
      </>}
    </div>
  </section>;
}
