// Períodos de data usados nas telas de vendas, sempre no horário de Brasília.
// "7/30/90" continuam sendo janelas móveis (agora menos N dias), como antes.
// "hoje", "ontem", "mes" e "mes-passado" seguem o calendário; "de/ate" é um intervalo livre.
// Puro: recebe `now` para poder ser testado.

const DAY = 86_400_000;
const BRT_OFFSET = "-03:00"; // Brasil sem horário de verão desde 2019.

export type PeriodKey = "hoje" | "ontem" | "7" | "30" | "90" | "mes" | "mes-passado" | "personalizado";

export type Period = {
  key: PeriodKey;
  from: Date;
  /** Fim exclusivo. */
  to: Date;
  /** Dias do início do período até agora: quanto histórico precisa estar importado. */
  syncDays: number;
  /** Tamanho do período em dias (para médias por dia). */
  lengthDays: number;
  label: string;
  /** Datas (YYYY-MM-DD, Brasília) do primeiro e do último dia, para os campos de data. */
  fromDate: string;
  toDate: string;
};

export function brDate(d: Date) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
}

const startOf = (ymd: string) => new Date(`${ymd}T00:00:00${BRT_OFFSET}`);
const isYmd = (v: string | null | undefined): v is string => !!v && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v + "T00:00:00Z"));
const fmt = (ymd: string) => ymd.split("-").reverse().join("/");
const addDays = (ymd: string, n: number) => brDate(new Date(startOf(ymd).getTime() + n * DAY + 12 * 3600_000));

/** Lê `periodo`, `de`, `ate` ou o antigo `days` de uma URL. */
export function resolvePeriod(params: URLSearchParams, now = new Date(), fallbackDays = 30): Period {
  const today = brDate(now);
  const todayStart = startOf(today);
  const end = new Date(now.getTime() + 60_000);
  const sync = (from: Date) => Math.min(365, Math.max(1, Math.ceil((now.getTime() - from.getTime()) / DAY)));
  const build = (key: PeriodKey, from: Date, to: Date, label: string): Period => ({
    key, from, to, syncDays: sync(from), lengthDays: Math.max(1, Math.round((Math.min(to.getTime(), now.getTime()) - from.getTime()) / DAY * 10) / 10), label,
    fromDate: brDate(from), toDate: brDate(new Date(Math.min(to.getTime(), now.getTime()) - 1)),
  });

  const periodo = params.get("periodo");
  const de = params.get("de");
  const ate = params.get("ate");
  if (periodo === "personalizado" || (isYmd(de) && !periodo)) {
    if (isYmd(de)) {
      let a = de;
      let b = isYmd(ate) ? ate : today;
      if (a > b) [a, b] = [b, a];
      if (b > today) b = today;
      if (a > today) a = today;
      // Limite de 365 dias (contando o primeiro e o último), igual ao histórico que o Radar importa.
      if ((startOf(b).getTime() - startOf(a).getTime()) / DAY > 364) a = addDays(b, -364);
      const to = b === today ? end : startOf(addDays(b, 1));
      return build("personalizado", startOf(a), to, a === b ? fmt(a) : `${fmt(a)} a ${fmt(b)}`);
    }
  }
  if (periodo === "hoje") return build("hoje", todayStart, end, "Hoje");
  if (periodo === "ontem") return build("ontem", new Date(todayStart.getTime() - DAY), todayStart, "Ontem");
  if (periodo === "mes") {
    const first = today.slice(0, 8) + "01";
    return build("mes", startOf(first), end, "Este mês");
  }
  if (periodo === "mes-passado") {
    const first = today.slice(0, 8) + "01";
    const prevFirst = addDays(first, -1).slice(0, 8) + "01";
    return build("mes-passado", startOf(prevFirst), startOf(first), "Mês passado");
  }
  const raw = Number(periodo ?? params.get("days") ?? fallbackDays);
  const days = Number.isFinite(raw) && raw >= 1 ? Math.min(365, Math.floor(raw)) : fallbackDays;
  const key: PeriodKey = days === 7 ? "7" : days === 90 ? "90" : days === 30 ? "30" : "personalizado";
  return build(key, new Date(now.getTime() - days * DAY), end, `Últimos ${days} dias`);
}

/** O período de mesmo tamanho imediatamente anterior (para comparar). */
export function previousPeriod(p: Period): { from: Date; to: Date } {
  if (p.key === "mes-passado") {
    // Mês fechado contra o mês fechado anterior, inteiro.
    const prevFirst = addDays(brDate(p.from), -1).slice(0, 8) + "01";
    return { from: startOf(prevFirst), to: p.from };
  }
  if (p.key === "mes") {
    const first = brDate(p.from);
    const prevFirst = addDays(first, -1).slice(0, 8) + "01";
    // Mês anterior até o mesmo dia/hora relativo, para "este mês" não comparar parcial com cheio.
    const span = p.to.getTime() - p.from.getTime();
    const from = startOf(prevFirst);
    return { from, to: new Date(Math.min(from.getTime() + span, p.from.getTime())) };
  }
  if (p.key === "hoje") {
    // Hoje até agora contra ontem até o mesmo horário (não contra o fim da noite de ontem).
    return { from: new Date(p.from.getTime() - DAY), to: new Date(p.to.getTime() - DAY) };
  }
  const span = p.to.getTime() - p.from.getTime();
  return { from: new Date(p.from.getTime() - span), to: p.from };
}

/** Parâmetros de URL para repassar o período a outra API. */
export function periodQuery(p: Pick<Period, "key" | "fromDate" | "toDate">) {
  if (p.key === "personalizado") return `periodo=personalizado&de=${p.fromDate}&ate=${p.toDate}`;
  return `periodo=${p.key}`;
}
