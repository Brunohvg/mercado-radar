import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { getItemFullDetails, getWorkspaceMlAccount, getMlSessionForAccount } from "@/lib/mercado-livre";
import { extractIdentity } from "@/lib/sourcing/identity";
import { searchWithConfiguredSources } from "@/lib/sourcing/provider-search";
import { searchSuppliers } from "@/lib/sourcing/search";
import { cacheSupplierPreview } from "@/lib/sourcing/preview-cache";
import { noStore, readJson, sourcingError, sourcingUser, SourcingError } from "@/lib/sourcing/service";

const schema = z.object({
  title: z.string().trim().min(2).max(200),
  mlItemId: z.string().regex(/^MLBU?\d{5,15}$/).nullish(),
  manual: z.boolean().default(false),
});

export async function POST(request: Request) {
  try {
    const user = await sourcingUser();
    const input = await readJson(request, schema);
    const mlItemId = input.mlItemId ?? null;
    let title = input.title;
    if (mlItemId && title === `Anúncio ${mlItemId}`) {
      const captured = await prisma.marketItem.findUnique({
        where: { workspaceId_id: { workspaceId:user.workspaceId, id:mlItemId } },
        select:{ title:true },
      });
      const account = captured ? null : await getWorkspaceMlAccount(user.workspaceId);
      const actual = !captured && account ? await prisma.mercadoLivreProduct.findFirst({
        where:{ sellerUserId:account.mercadoLivreUserId, mlItemId },
        select:{title:true},
      }) : null;
      const upstream = !captured && !actual && account && /^MLB\d+$/.test(mlItemId)
        ? await getMlSessionForAccount(account.id).then(({accessToken}) =>
          getItemFullDetails({accessToken, itemId:mlItemId})).catch(() => null) : null;
      const resolved = captured?.title ?? actual?.title ?? upstream?.title;
      if (!resolved || /^Anúncio MLBU?\d+$/i.test(resolved))
        throw new SourcingError("Não consegui confirmar o nome desse anúncio. Digite o nome, a marca ou o modelo para pesquisar.", 422, "TITLE_REQUIRED");
      title = resolved.slice(0,200);
    }
    const identity = extractIdentity({ title });
    const search = input.manual
      ? { ...(await searchSuppliers(identity, null)), message: "Pesquisa manual: abra as consultas já preenchidas para este produto." }
      : await searchWithConfiguredSources(user, identity);
    const previewId = cacheSupplierPreview({ workspaceId:user.workspaceId, title, mlItemId, search });
    return NextResponse.json({ title, search, previewId }, noStore);
  } catch (error) {
    return sourcingError(error, "suppliers/preview");
  }
}
