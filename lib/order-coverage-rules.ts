const DAY = 86_400_000;

export type SyncWindow = { finishedAt: Date; days: number; truncated: boolean };

/**
 * Decide se o histórico de pedidos cobre os últimos `days` dias.
 *
 * Antes cada tela olhava só a última sincronização: um "Atualizar dados" de 7 dias
 * (padrão da tela Anúncios) apagava a cobertura de 30 dias feita minutos antes e
 * Publicidade, Reposição e Início passavam a mostrar "histórico incompleto".
 * Aqui as janelas das sincronizações recentes são unidas: a mais nova garante o
 * frescor e as anteriores, se encostarem nela, completam o período.
 */
export function coverageFromWindows(
  windows: SyncWindow[],
  input: { days: number; maxAgeMs: number; deepMaxAgeMs?: number; now?: number },
) {
  const now = input.now ?? Date.now();
  const deepMaxAge = Math.max(input.maxAgeMs, input.deepMaxAgeMs ?? 7 * DAY);
  const sorted = [...windows].sort(
    (a, b) => b.finishedAt.getTime() - a.finishedAt.getTime(),
  );
  const latest = sorted[0];
  if (!latest || now - latest.finishedAt.getTime() > input.maxAgeMs)
    return { complete: false, syncedAt: latest?.finishedAt ?? null };
  const target = now - input.days * DAY;
  let coveredFrom = Number.POSITIVE_INFINITY;
  for (const run of sorted) {
    const end = run.finishedAt.getTime();
    if (now - end > deepMaxAge) break;
    if (run.truncated || !(run.days > 0)) {
      // Uma janela parcial não cobre nada; só interrompe se for a primeira.
      if (coveredFrom === Number.POSITIVE_INFINITY) break;
      continue;
    }
    // A janela precisa encostar no trecho já coberto para não deixar buraco.
    if (coveredFrom !== Number.POSITIVE_INFINITY && end < coveredFrom) break;
    coveredFrom = Math.min(coveredFrom, end - run.days * DAY);
    if (coveredFrom <= target)
      return { complete: true, syncedAt: latest.finishedAt };
  }
  return { complete: false, syncedAt: latest.finishedAt };
}
