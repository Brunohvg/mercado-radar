import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { AppNavigation } from "@/components/app-navigation";
import { OpportunityPurchaseCeiling } from "@/components/opportunity-purchase-ceiling";
import { OPPORTUNITY_DAYS } from "@/lib/store-opportunities";
import { loadStoreOpportunities } from "@/lib/store-opportunities-load";
import { getUserSession } from "@/lib/workspace-auth";

export const metadata: Metadata = { title: "Oportunidades da sua loja" };
export const dynamic = "force-dynamic";

export default async function OpportunitiesPage({ searchParams }: { searchParams: Promise<{ q?: string | string[] }> }) {
  const query = (await searchParams).q;
  // Deep links already emitted by installed extensions remain valid.
  if (typeof query === "string" && query.trim()) redirect("/mercado/comparar?q=" + encodeURIComponent(query.trim().slice(0,180)));
  const user = await getUserSession();
  if (!user) redirect("/login");
  const loaded = await loadStoreOpportunities(user.workspaceId)
    .then(data => ({ data, failed: false } as const))
    .catch(() => ({ data:null, failed:true } as const));
  const data = loaded.data;
  return (
    <main className="shell">
      <AppNavigation />
      <section className="content routed-content store-ideas-page">
        <header className="page-header clean-page-header">
          <div><p className="vr-eyebrow">Oportunidades</p><h1>O que vale testar na sua loja?</h1>
            <p>Ideias que partem dos seus pedidos pagos, não dos anúncios que você visitou.</p></div>
          <Link href="/mercado/comparar" className="store-idea-support">Comparar preços já observados</Link>
        </header>
        {loaded.failed ? <section className="clean-panel"><h2>Não consegui ler suas vendas agora</h2><p>Atualize a página para tentar novamente.</p></section>
          : !data ? <section className="clean-panel"><h2>Conecte sua loja</h2><p>Com seus pedidos pagos, o Radar consegue mostrar de onde veio cada ideia.</p><Link href="/integracoes">Conectar Mercado Livre</Link></section>
          : <>
            <section className="clean-panel store-ideas-evidence" aria-label="De onde vieram as ideias">
              <div><strong>{data.orderCount} {data.orderCount === 1 ? "pedido pago" : "pedidos pagos"} encontrados nos últimos {OPPORTUNITY_DAYS} dias</strong>
                <p>{data.coverage.complete ? "Histórico sincronizado para esse período." : "A cobertura de 30 dias ainda não está confirmada. Use os números como uma amostra."}</p></div>
              <Link href="/vendas">Ver vendas da loja</Link>
            </section>
            {!data.ideas.length ? <section className="clean-panel"><h2>Ainda não há vendas suficientes para sugerir um teste</h2>
              <p>O Radar procura anúncios ativos, com estoque e pelo menos dois pedidos pagos. Se não encontrar um teste diferente do que você já vende, prefere não sugerir uma compra.</p></section>
              : <ol className="store-ideas-list">
                {data.ideas.map(idea => <li key={idea.sourceId} className="clean-panel store-idea">
                  <span className="store-idea-chip">Hipótese para testar</span>
                  <h2>{idea.title}</h2>
                  <p><strong>Por que apareceu:</strong> {idea.sourceTitle} vendeu {idea.soldUnits} {idea.soldUnits === 1 ? "unidade" : "unidades"} em {idea.orderCount} pedidos pagos.</p>
                  <p><strong>Primeiro passo:</strong> {idea.next}</p>
                  <p className="store-idea-note">As vendas são do anúncio atual. Ainda não confirmam demanda para o kit.</p>
                  <div className="vr-actions"><Link className="clean-primary" href={"/onde-comprar?q=" + encodeURIComponent(idea.search)}>
                    {idea.kind === "EYELET" ? "Buscar a matriz separadamente" : idea.kind === "FLORAL" ? "Buscar a fita floral separadamente" : "Pesquisar fornecedores"}
                  </Link></div>
                  <OpportunityPurchaseCeiling settings={data.settings} baseCost={idea.baseCost} hasComplement={idea.kind !== "REPEAT"} />
                </li>)}
              </ol>}
          </>}
      </section>
    </main>
  );
}
