import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { sourcingUser, sourcingError, SourcingError, noStore } from "@/lib/sourcing/service";
import { extractIdentity, isValidGtin, searchTermsFor, type ProductIdentity } from "@/lib/sourcing/identity";
import { searchSuppliers } from "@/lib/sourcing/search";
import { searchWithConfiguredSources } from "@/lib/sourcing/provider-search";
import type { ListingInsights } from "@/lib/marketplaces/types";
import type { Prisma } from "@/generated/prisma/client";

export const dynamic = "force-dynamic";
type Params = { params: Promise<{ id: string }> };

export async function POST(_request: Request, { params }: Params) {
  try {
    const user = await sourcingUser();
    const { id } = await params;
    const opportunity = await prisma.sourcingOpportunity.findFirst({
      where: { id, workspaceId: user.workspaceId },
    });
    if (!opportunity)
      throw new SourcingError("Oportunidade não encontrada nesta conta.", 404, "NOT_FOUND");
    const stored = opportunity.identity as ProductIdentity | null;
    const identity: ProductIdentity = {
      ...(stored ?? extractIdentity({ title: opportunity.title })),
      title: opportunity.title,
      brand: opportunity.brand,
      model: opportunity.model,
      gtin: opportunity.gtin,
      gtinValid: opportunity.gtin ? isValidGtin(opportunity.gtin) : null,
      packQuantity: opportunity.packQuantity,
      searchTerms: searchTermsFor(opportunity),
    };
    if (opportunity.mlItemId && /^Anúncio MLBU?\d+$/i.test(identity.title)) {
      const fallback = await searchSuppliers(identity, null);
      return NextResponse.json({
        search: { ...fallback, status: "INDISPONIVEL", message: "Informe o nome do produto em Custos da venda para buscar fornecedores." },
      }, noStore);
    }
    const quotes = await prisma.sourcingQuote.findMany({
      where: { workspaceId: user.workspaceId, supplier: {workspaceId: user.workspaceId},
        exactMatch: true, source: { in: ["COTACAO_RECEBIDA", "PRECO_PUBLICADO"] },
        opportunity: { workspaceId: user.workspaceId, OR: [
          { title: { equals: opportunity.title, mode: "insensitive" } },
          ...(identity.gtinValid && identity.gtin ? [{gtin: identity.gtin}] : []),
          ...(opportunity.mlItemId ? [{mlItemId: opportunity.mlItemId}] : []),
        ] },
      },
      orderBy: {quotedAt:"desc"}, take: 12,
      select: {id:true, supplier:{select:{name:true}}, opportunityId:true, quotedAt:true, unitPrice:true, validUntil:true},
    });
    const previousQuotes = quotes.map(q => ({ id:q.id, name:q.supplier.name, unitPrice:Number(q.unitPrice), at:q.quotedAt, study:q.opportunityId, validUntil:q.validUntil }));
    const insights = opportunity.marketInsights as ListingInsights | null;
    const outcome = await searchWithConfiguredSources(user, identity, insights?.category?.data?.path);
    const search = { ...outcome, previousQuotes };
    if (outcome.status === "OK" || !opportunity.searchSnapshot) await prisma.sourcingOpportunity.updateMany({
      where: {
        id: opportunity.id,
        workspaceId: user.workspaceId,
        title: opportunity.title,
        brand: opportunity.brand,
        model: opportunity.model,
        gtin: opportunity.gtin,
        packQuantity: opportunity.packQuantity,
      },
      data: { searchSnapshot: JSON.parse(JSON.stringify(search)) as Prisma.InputJsonValue },
    });
    return NextResponse.json({ search }, noStore);
  } catch (error) {
    return sourcingError(error, "opportunities/search");
  }
}
