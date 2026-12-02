// Resumo diário da loja por e-mail. Puro: recebe os números e monta assunto, HTML e texto.

export type DigestData = {
  storeName: string;
  /** Dia do resumo (ontem), AAAA-MM-DD em Brasília. */
  day: string;
  yesterday: { orders: number; revenue: number; profit: number | null };
  /** Média diária dos 7 dias anteriores a ontem, para comparar. */
  weekAvgRevenue: number;
  questions: { total: number; oldest: Array<{ text: string; title: string; hours: number }> };
  lowStock: Array<{ title: string; stock: number; days: number }>;
  actions: Array<{ headline: string; title: string; stakeLabel: string }>;
  stuckCapital: number;
  mei: { usedPercent: number; remaining: number } | null;
  appUrl: string;
};

const money = (v: number) => v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const hoursLabel = (h: number) => (h < 1 ? "agora há pouco" : `há ${h} h`);
const dayLabel = (iso: string) => new Date(iso + "T12:00:00Z").toLocaleDateString("pt-BR", { weekday: "long", day: "2-digit", month: "2-digit", timeZone: "UTC" });

export function digestSubject(d: DigestData) {
  const parts = [`${d.yesterday.orders} venda${d.yesterday.orders === 1 ? "" : "s"} ontem (${money(d.yesterday.revenue)})`];
  if (d.questions.total) parts.push(`${d.questions.total} pergunta${d.questions.total === 1 ? "" : "s"} sem resposta`);
  if (d.lowStock.length) parts.push(`${d.lowStock.length} produto${d.lowStock.length === 1 ? "" : "s"} acabando`);
  return `Radar: ${parts.join(" · ")}`;
}

function trend(d: DigestData) {
  if (d.weekAvgRevenue <= 0) return "";
  const diff = ((d.yesterday.revenue - d.weekAvgRevenue) / d.weekAvgRevenue) * 100;
  if (Math.abs(diff) < 10) return "Dentro da sua média da semana.";
  return diff > 0 ? `${Math.round(diff)}% acima da média da semana.` : `${Math.round(-diff)}% abaixo da média da semana.`;
}

export function digestText(d: DigestData) {
  const lines = [
    `Bom dia, ${d.storeName}. Resumo de ${dayLabel(d.day)}:`,
    "",
    `VENDAS: ${d.yesterday.orders} pedido(s), ${money(d.yesterday.revenue)}${d.yesterday.profit != null ? `, lucro ${money(d.yesterday.profit)}` : ""}. ${trend(d)}`,
  ];
  if (d.questions.total) {
    lines.push("", `PERGUNTAS SEM RESPOSTA: ${d.questions.total}`);
    for (const q of d.questions.oldest) lines.push(`- "${q.text}" (${q.title}, ${hoursLabel(q.hours)})`);
  }
  if (d.lowStock.length) {
    lines.push("", "ESTOQUE ACABANDO:");
    for (const s of d.lowStock) lines.push(`- ${s.title}: ${s.stock} un., dura ~${s.days} dia(s)`);
  }
  if (d.actions.length) {
    lines.push("", "O QUE FAZER HOJE:");
    d.actions.forEach((a, i) => lines.push(`${i + 1}. ${a.headline} (${a.title}) — ${a.stakeLabel}`));
  }
  if (d.stuckCapital > 0) lines.push("", `Dinheiro parado em estoque: ${money(d.stuckCapital)}.`);
  if (d.mei) lines.push(`MEI: ${Math.round(d.mei.usedPercent)}% do teto do ano; faltam ${money(d.mei.remaining)}.`);
  lines.push("", `Abrir o Radar: ${d.appUrl}`, "", "Para parar de receber, desligue em Configurações > Resumo diário.");
  return lines.join("\n");
}

export function digestHtml(d: DigestData) {
  const card = (title: string, body: string) =>
    `<tr><td style="padding:0 0 14px"><table width="100%" cellpadding="0" cellspacing="0" style="background:#ffffff;border:1px solid #e3e8f0;border-radius:12px"><tr><td style="padding:16px 18px"><p style="margin:0 0 8px;font-size:11px;font-weight:800;letter-spacing:.08em;color:#1263ff;text-transform:uppercase">${title}</p>${body}</td></tr></table></td></tr>`;
  const li = (s: string) => `<li style="margin:0 0 6px">${s}</li>`;
  const sales = `<p style="margin:0;font-size:26px;font-weight:800;color:#0f1b2d">${money(d.yesterday.revenue)}</p><p style="margin:4px 0 0;font-size:13px;color:#5c6b7f">${d.yesterday.orders} pedido(s)${d.yesterday.profit != null ? ` · lucro ${money(d.yesterday.profit)}` : ""}. ${esc(trend(d))}</p>`;
  const rows: string[] = [card("Vendas de ontem", sales)];
  if (d.questions.total)
    rows.push(
      card(
        `${d.questions.total} pergunta(s) sem resposta`,
        `<ul style="margin:0;padding-left:18px;font-size:13px;color:#334155">${d.questions.oldest.map((q) => li(`“${esc(q.text)}” <span style="color:#75849a">${esc(q.title)} · ${hoursLabel(q.hours)}</span>`)).join("")}</ul><p style="margin:8px 0 0;font-size:12px;color:#75849a">Quem responde primeiro vende mais. Dá para responder no Início do Radar.</p>`,
      ),
    );
  if (d.lowStock.length)
    rows.push(card("Estoque acabando", `<ul style="margin:0;padding-left:18px;font-size:13px;color:#334155">${d.lowStock.map((s) => li(`${esc(s.title)}: <b>${s.stock} un.</b>, dura ~${s.days} dia(s)`)).join("")}</ul>`));
  if (d.actions.length)
    rows.push(
      card(
        "O que fazer hoje",
        `<ol style="margin:0;padding-left:18px;font-size:13px;color:#334155">${d.actions.map((a) => li(`<b>${esc(a.headline)}</b><br><span style="color:#75849a">${esc(a.title)} · ${esc(a.stakeLabel)}</span>`)).join("")}</ol>`,
      ),
    );
  const extra = [
    d.stuckCapital > 0 ? `Dinheiro parado em estoque: <b>${money(d.stuckCapital)}</b>.` : "",
    d.mei ? `MEI: <b>${Math.round(d.mei.usedPercent)}%</b> do teto do ano; faltam ${money(d.mei.remaining)}.` : "",
  ].filter(Boolean);
  if (extra.length) rows.push(card("Para ficar de olho", `<p style="margin:0;font-size:13px;color:#334155;line-height:1.6">${extra.join("<br>")}</p>`));
  return `<!doctype html><html lang="pt-BR"><body style="margin:0;background:#f3f5f9;font-family:Manrope,Segoe UI,Arial,sans-serif">
<table width="100%" cellpadding="0" cellspacing="0" style="background:#f3f5f9"><tr><td align="center" style="padding:24px 12px">
<table width="100%" cellpadding="0" cellspacing="0" style="max-width:560px">
<tr><td style="padding:0 0 16px"><p style="margin:0;font-size:18px;font-weight:800;color:#0b1120">vidalys <span style="color:#1263ff">radar</span></p><p style="margin:6px 0 0;font-size:20px;font-weight:800;color:#0f1b2d">Bom dia, ${esc(d.storeName)}.</p><p style="margin:4px 0 0;font-size:13px;color:#5c6b7f">Resumo de ${esc(dayLabel(d.day))}.</p></td></tr>
${rows.join("\n")}
<tr><td align="center" style="padding:6px 0 18px"><a href="${esc(d.appUrl)}" style="display:inline-block;padding:12px 22px;border-radius:10px;background:#1263ff;color:#ffffff;font-weight:800;font-size:14px;text-decoration:none">Abrir o Radar</a></td></tr>
<tr><td align="center" style="font-size:11px;color:#75849a">Para parar de receber, desligue em Configurações › Resumo diário.</td></tr>
</table></td></tr></table></body></html>`;
}
