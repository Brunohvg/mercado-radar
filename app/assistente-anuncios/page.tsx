import { AppNavigation } from "@/components/app-navigation";
import { ListingDraftAssistant } from "@/components/listing-draft-assistant";
import { ListingWizard } from "@/components/listing-wizard";

import { loadListingReference } from "@/lib/listing-reference";

import { sourcingUser, loadOpportunityView, SourcingError } from "@/lib/sourcing/service";

type Params = {
  estudo?: string;
  cotacao?: string;
  produto?: string | string[];
  referencia?: string | string[];
  origem?: string | string[];
  modo?: string | string[];
  base?: string | string[];
  rascunho?: string | string[];
};

function single(value: string | string[] | undefined) {
  return typeof value === "string" ? value.slice(0, 180) : "";
}

export default async function ListingAssistantPage({
  searchParams,
}: {
  searchParams: Promise<Params>;
}) {
  const params = await searchParams;
  // The extension hands off public context only. Studies, catalog and competitor analysis retain the complete flow.
  const fromExtension = params.origem === "extensao";
  const referenceId = single(params.referencia);
  const extensionReference = fromExtension && /^MLBU?\d{5,15}$/.test(referenceId) ? referenceId : "";
  const advanced = params.modo === "completo" || Boolean(params.estudo || params.cotacao || (!fromExtension && (params.origem || params.referencia)));
  if (!advanced) {
    return (
      <main className="shell">
        <AppNavigation />
        <section className="content routed-content">
          <a className="inline-link-button" href="/assistente-anuncios/catalogo">Encontrar ficha no catálogo do Mercado Livre →</a>
          <ListingWizard publishingEnabled={process.env.RADAR_ENABLE_PUBLISHING === "true"} initialName={single(params.produto)} initialBase={single(params.base)} initialExtensionReference={extensionReference} fromExtension={fromExtension} />
        </section>
      </main>
    );
  }
  const draftId = /^c[a-z0-9]{20,30}$/.test(single(params.rascunho)) ? single(params.rascunho) : "";
  const market = params.origem === "concorrencia";
  const reference = market ? await loadListingReference(single(params.referencia)).catch(() => null) : null;
  let quotation: { name: string; supplier: string; packageCost: number } | undefined;
  if (typeof params.estudo === "string" && typeof params.cotacao === "string") {
    const user = await sourcingUser();
    const study = await loadOpportunityView(user.workspaceId, single(params.estudo)).catch(error => {
      if (error instanceof SourcingError && error.status === 404) return null;
      throw error;
    });
    const quote = study?.quotes.find(q => q.id === params.cotacao);
    if (quote?.viability.status === "CALCULADO" && !quote.viability.purchasePending.length && study?.sale.saleUnits) {
      quotation = { name: study.opportunity.title, supplier: quote.viability.supplierName,
        packageCost: Math.round(quote.viability.landedUnitCost * study.sale.saleUnits * 100) / 100 };
    }
  }
  return (
    <main className="shell">
      <AppNavigation />
      <section className="content routed-content">
        <a className="inline-link-button" href="/anuncios">Voltar para anúncios</a>
        <a className="inline-link-button" href="/assistente-anuncios/catalogo">Encontrar ficha no catálogo do Mercado Livre →</a>
        {params.cotacao && !quotation && <p role="status">A cotação precisa ser revisada. Informe o custo antes de preparar a publicação.</p>}
        <ListingDraftAssistant
          key={[params.estudo, params.cotacao, single(params.referencia), draftId].join("/")}
          initialDraftId={draftId}
          quotation={quotation}
          publishingEnabled={process.env.RADAR_ENABLE_PUBLISHING === "true"}
          marketReference={market ? reference : undefined}
          initialName={quotation?.name || reference?.title || single(params.produto)}
          initialReference={single(params.referencia)}
          fromExtension={params.origem === "extensao"}
        />
      </section>
    </main>
  );
}
