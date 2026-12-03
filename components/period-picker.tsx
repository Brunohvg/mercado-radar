"use client";

import { useEffect, useState } from "react";

export type PeriodValue = { key: string; de?: string; ate?: string };

const PRESETS: Array<{ key: string; label: string }> = [
  { key: "hoje", label: "Hoje" },
  { key: "ontem", label: "Ontem" },
  { key: "7", label: "7 dias" },
  { key: "30", label: "30 dias" },
  { key: "90", label: "90 dias" },
  { key: "mes", label: "Este mês" },
  { key: "mes-passado", label: "Mês passado" },
];

const todayBr = () =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());

/** Querystring para as APIs que usam lib/period.ts. */
export function periodParams(v: PeriodValue) {
  return v.key === "personalizado" && v.de ? `periodo=personalizado&de=${v.de}&ate=${v.ate || v.de}` : `periodo=${v.key}`;
}

export function samePeriod(a: PeriodValue, b: PeriodValue) {
  return periodParams(a) === periodParams(b);
}

/** Lê o período da URL (?periodo=, ?de=, ?ate=) para o link poder ser compartilhado. */
export function periodFromUrl(fallback = "30"): PeriodValue {
  if (typeof window === "undefined") return { key: fallback };
  const q = new URLSearchParams(window.location.search);
  const key = q.get("periodo");
  if (key === "personalizado" && q.get("de")) return { key, de: q.get("de")!, ate: q.get("ate") ?? q.get("de")! };
  return PRESETS.some((p) => p.key === key) ? { key: key! } : { key: fallback };
}

export function writePeriodToUrl(v: PeriodValue) {
  try {
    const url = new URL(window.location.href);
    ["periodo", "de", "ate"].forEach((k) => url.searchParams.delete(k));
    new URLSearchParams(periodParams(v)).forEach((value, k) => url.searchParams.set(k, value));
    window.history.replaceState(null, "", url.toString());
  } catch {}
}

/** Escolha de período: atalhos de calendário e um intervalo livre de datas (horário de Brasília). */
export function PeriodPicker({ value, onChange, disabled }: { value: PeriodValue; onChange: (v: PeriodValue) => void; disabled?: boolean }) {
  const [custom, setCustom] = useState(value.key === "personalizado");
  const [de, setDe] = useState(value.de ?? "");
  const [ate, setAte] = useState(value.ate ?? "");
  useEffect(() => {
    // Mudança de período vinda de fora (URL, voltar do navegador) também abre ou fecha as datas.
    setCustom(value.key === "personalizado");
    if (value.key === "personalizado") {
      setDe(value.de ?? "");
      setAte(value.ate ?? "");
    }
  }, [value]);
  const max = todayBr();
  const valid = Boolean(de) && de <= max && (!ate || (ate >= de && ate <= max));
  return (
    <div className="period-picker">
      <div className="period-switch period-switch--wide" role="group" aria-label="Período">
        {PRESETS.map((p) => (
          <button
            key={p.key}
            type="button"
            disabled={disabled}
            className={value.key === p.key && !custom ? "active" : ""}
            aria-pressed={value.key === p.key && !custom}
            onClick={() => {
              setCustom(false);
              onChange({ key: p.key });
            }}
          >
            {p.label}
          </button>
        ))}
        <button
          type="button"
          disabled={disabled}
          className={custom ? "active" : ""}
          aria-pressed={custom}
          aria-expanded={custom}
          onClick={() => setCustom((c) => !c)}
        >
          Escolher datas
        </button>
      </div>
      {custom && (
        <form
          className="period-custom"
          onSubmit={(e) => {
            e.preventDefault();
            if (valid) onChange({ key: "personalizado", de, ate: ate || de });
          }}
        >
          <label>
            De
            <input type="date" value={de} max={max} onChange={(e) => setDe(e.target.value)} required />
          </label>
          <label>
            Até
            <input type="date" value={ate} min={de || undefined} max={max} onChange={(e) => setAte(e.target.value)} />
          </label>
          <button type="submit" className="vr-btn vr-btn--small" disabled={!valid || disabled}>
            Aplicar
          </button>
        </form>
      )}
    </div>
  );
}
