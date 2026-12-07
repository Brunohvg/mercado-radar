import { AppNavigation } from "@/components/app-navigation";
import { SourcingHome } from "@/components/sourcing/sourcing-home";

import { prisma } from "@/lib/prisma";
import { sourcingUser } from "@/lib/sourcing/service";
import { redirect } from "next/navigation";

export default async function WhereToBuyPage({ searchParams }: { searchParams: Promise<{ referencia?: string; modo?: string; origem?: string; produto?: string }> }) {
  const params = await searchParams;
  const id = params.referencia;
  let reference: { id: string; title: string; price: number | null; observed: string | null; permalink: string | null } | null = null;
  if (typeof id === "string" && /^MLBU?\d{5,15}$/.test(id)) {
    const user = await sourcingUser();
    const existing = await prisma.sourcingOpportunity.findFirst({
      where: { workspaceId: user.workspaceId, mlItemId: id, status: { not: "DESCARTADA" } },
      orderBy: { updatedAt: "desc" }, select: { id: true },
    });
    if (existing) redirect("/onde-comprar/" + existing.id);
    const row = await prisma.marketItem.findUnique({
      where: { workspaceId_id: { workspaceId: user.workspaceId, id } },
      select: { title: true, lastPrice: true, lastSeenAt: true, permalink: true },
    });
    if (row) reference = { id, title: row.title, price: row.lastPrice == null ? null : Number(row.lastPrice), observed: row.lastSeenAt.toISOString(), permalink: row.permalink };
    else if (params.origem === "extensao") {
      const title = typeof params.produto === "string" ? params.produto.trim().slice(0, 180) : "";
      reference = { id, title: title || id, price: null, observed: null, permalink: null };
    }
  }
  return (
    <main className="shell">
      <AppNavigation />
      <section className="content routed-content">
        <SourcingHome reference={reference} focusCapital={params.modo === "capital"} />
      </section>
    </main>
  );
}
