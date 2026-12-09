import { AppNavigation } from "@/components/app-navigation";
import { ListingDraftAssistant } from "@/components/listing-draft-assistant";
import { ListingWizard } from "@/components/listing-wizard";
import { needsAdvancedListingEditor } from "@/lib/listing-draft-editor";
import { requireUser } from "@/lib/workspace-auth";
import { prisma } from "@/lib/prisma";

import { loadListingReference } from "@/lib/listing-reference";
import { listingAssistantEntry, type ListingContext } from "@/lib/catalog-navigation";

import { sourcingUser, loadOpportunityView, SourcingError } from "@/lib/sourcing/service";

export default async function ListingAssistantPage({
  searchParams,
}: {
  searchParams: Promise<ListingContext>;
}) {
  const params = await searchParams;
  const { advanced, fromExtension, market, referenceId, studyId, quoteId, quoteContext, draftId, product, base } = listingAssistantEntry(params);
  let openAdvanced = advanced;
  if (!openAdvanced && draftId) {
    // Existing bookmarks know only the draft ID; select the right editor without making the seller retry.
    try {
      const user = await requireUser();
      const draft = await prisma.listingDraft.findFirst({
        where: { id: draftId, workspaceId: user.workspaceId }, select: { content: true },
      });
      openAdvanced = draft != null && needsAdvancedListingEditor(draft.content);
    } catch { /* The simple flow still shows its existing recovery message if the draft cannot be read. */ }
  }
  if (!openAdvanced) {
    return (
      <main className="shell">
        <AppNavigation />
        <section className="content routed-content">
          <ListingWizard publishingEnabled={process.env.RADAR_ENABLE_PUBLISHING === "true"} initialName={product} initialBase={base} initialExtensionReference={fromExtension ? referenceId : ""} fromExtension={fromExtension} />
        </section>
      </main>
    );
  }
  const reference = market ? await loadListingReference(referenceId).catch(() => null) : null;
  let quotation: { name: string; supplier: string; packageCost: number } | undefined;
  if (quoteContext && !fromExtension) {
    const user = await sourcingUser();
    const study = await loadOpportunityView(user.workspaceId, studyId).catch(error => {
      if (error instanceof SourcingError && error.status === 404) return null;
      throw error;
    });
    const quote = study?.quotes.find(q => q.id === quoteId);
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
        {quoteContext && !fromExtension && !quotation && <p role="status">A cotação precisa ser revisada. Informe o custo antes de preparar a publicação.</p>}
        <ListingDraftAssistant
          key={[studyId, quoteId, referenceId, draftId].join("/")}
          initialDraftId={draftId}
          catalogContext={params}
          quotation={quotation}
          publishingEnabled={process.env.RADAR_ENABLE_PUBLISHING === "true"}
          marketReference={market ? reference : undefined}
          initialName={quotation?.name || reference?.title || product}
          initialReference={referenceId}
          fromExtension={fromExtension}
        />
      </section>
    </main>
  );
}
