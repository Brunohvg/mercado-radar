/** Regras puras das ações de publicidade. Nada aqui chama o Mercado Livre. */

/** Teto de orçamento diário que o Radar aceita aplicar num clique. */
export const ADS_MAX_DAILY_BUDGET = 1000;

/**
 * Confere um novo orçamento diário de campanha.
 * Aumento grande de uma vez é bloqueado: o Mercado Livre pode gastar até o dobro
 * do orçamento num dia, então o Radar sobe aos poucos (até 3x ou +R$ 100 por vez).
 */
export function budgetGuard(input: { current: number | null; proposed: number }) {
  const { current, proposed } = input;
  if (!Number.isFinite(proposed) || proposed < 1) return "O orçamento diário precisa ser de pelo menos R$ 1,00.";
  if (proposed > ADS_MAX_DAILY_BUDGET) return "Por segurança, o Radar aplica no máximo R$ 1.000,00 por dia. Acima disso, ajuste no Mercado Ads.";
  if (current != null && current > 0 && proposed > Math.max(current * 3, current + 100))
    return "Aumento grande de uma vez. Suba aos poucos: no máximo " + fmt(Math.max(current * 3, current + 100)) + " por dia agora.";
  return null;
}

/** Orçamento sugerido para uma campanha ao somar o teste de um produto. */
export function budgetWithTest(current: number | null, testDaily: number) {
  const base = current != null && current > 0 ? current : 0;
  return Math.ceil((base + Math.max(0, testDaily)) * 100) / 100;
}

/** Mensagem simples para um erro do Mercado Livre numa escrita de publicidade. */
export function adsWriteError(status: number | null, message: string) {
  if (status === 401) return "A conexão com o Mercado Livre expirou. Reconecte a conta e tente de novo.";
  if (status === 403 || status === 404)
    return "O Mercado Livre não liberou a gestão de anúncios pagos por API nesta conta (" + (status ?? "") + "). Confira a permissão de Publicidade no DevCenter e se a conta tem Mercado Ads ativo.";
  if (status === 429) return "O Mercado Livre pediu uma pausa nas chamadas. Tente de novo em um minuto.";
  return "O Mercado Livre recusou a mudança: " + message;
}

function fmt(v: number) {
  return v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}
