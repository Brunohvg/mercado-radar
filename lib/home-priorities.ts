import type { PilotAction, PilotActionKind } from "./pilot/briefing";

const copy: Record<PilotActionKind, { title: string; reason: string; label: string; tone: string }> = {
  LOSS: { title: "Confira se a venda compensa", reason: "Os dados disponíveis apontam possível prejuízo. Confira os custos e as cobranças antes de mudar o preço.", label: "Revisar preço e custos", tone: "risk" },
  BELOW_FLOOR: { title: "Pode estar sobrando menos do que você quer", reason: "A estimativa ficou abaixo da sua meta. Reveja o custo de compra e o preço de venda.", label: "Revisar preço e custos", tone: "warn" },
  RESTOCK: { title: "Confira se é hora de repor", reason: "O estoque registrado pode acabar antes da próxima entrega. Confira o saldo no Mercado Livre antes de comprar.", label: "Conferir reposição", tone: "info" },
  ADD_COST: { title: "Informe quanto você pagou", reason: "Já houve vendas deste produto, mas sem o custo de compra o Radar não consegue calcular quanto sobrou.", label: "Cadastrar custo", tone: "warn" },
  QUESTION: { title: "Tem comprador esperando resposta", reason: "Há uma pergunta sem resposta no Mercado Livre.", label: "Ver e responder", tone: "info" },
  IDLE_STOCK: { title: "Revise um anúncio com poucas vendas", reason: "Não houve venda paga deste anúncio no período analisado. Confira a oferta antes de comprar mais.", label: "Revisar anúncio", tone: "muted" },
  BUYBOX: { title: "Confira sua oferta no catálogo", reason: "Sua oferta está fora do destaque. Compare preço, frete e lucro antes de tentar recuperá-lo.", label: "Conferir oferta", tone: "warn" },
  SALES_DROP: { title: "Entenda por que vendeu menos", reason: "O Radar encontrou menos pedidos que no período de referência. Confira o anúncio e o que mudou antes de agir.", label: "Investigar queda", tone: "risk" },
};

const listingKinds = new Set<PilotActionKind>(["LOSS", "BELOW_FLOOR", "BUYBOX"]);
const stockKinds = new Set<PilotActionKind>(["RESTOCK", "IDLE_STOCK"]);

export function homePriorities(actions: PilotAction[], historyComplete: boolean) {
  const seen = new Set<string>();
  const rows = actions.flatMap((action) => {
    const words = copy[action.kind];
    if (!words || (!historyComplete && stockKinds.has(action.kind))) return [];
    // Don't spend all of the first three spots on the same listing.
    const key = action.kind === "QUESTION" ? action.id : action.mlItemId || action.id;
    const repeated = seen.has(key);
    seen.add(key);
    return [{
      action, ...words, repeated,
      href: listingKinds.has(action.kind) ? "/anuncios?item=" + encodeURIComponent(action.mlItemId) : action.cta.href,
      inline: (action.kind === "QUESTION" && action.execute?.type === "ANSWER") || (action.kind === "ADD_COST" && action.execute?.type === "COST"),
      plainDetail: action.kind === "ADD_COST" || action.kind === "QUESTION",
    }];
  });
  return [...rows.filter(row => !row.repeated), ...rows.filter(row => row.repeated)];
}

export function canSayNoPriorities(input: {
  dashboardHistoryComplete: boolean; briefingHistoryComplete?: boolean; omitted: number; assumptions: string[];
}) {
  return input.dashboardHistoryComplete && input.briefingHistoryComplete === true &&
    input.omitted === 0 && input.assumptions.length === 0;
}
