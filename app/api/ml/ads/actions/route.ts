import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import {
  getProductAdsAdGroups,
  getProductAdsAdvertisers,
  getProductAdsCampaigns,
  MlApiError,
  updateProductAdsAdGroup,
  updateProductAdsCampaign,
} from "@/lib/mercado-livre";
import { adsWriteError, budgetGuard } from "@/lib/ads-actions-rules";
import { logPilotAction, pilotSession } from "@/lib/pilot/actions";

export const dynamic = "force-dynamic";

const item = z.string().regex(/^MLB\d{5,}$/);
const schema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("PAUSE"), mlItemId: item, confirm: z.literal(true) }),
  z.object({ action: z.literal("ACTIVATE"), mlItemId: item, confirm: z.literal(true) }),
  z.object({ action: z.literal("ADD_TO_CAMPAIGN"), mlItemId: item, campaignId: z.string().regex(/^\d{1,20}$/), confirm: z.literal(true) }),
  z.object({
    action: z.literal("SET_BUDGET"),
    campaignId: z.string().regex(/^\d{1,20}$/),
    budget: z.number().positive(),
    /** Orçamento que o vendedor viu na tela; se mudou no Mercado Ads, não aplica. */
    expectedBudget: z.number().nullable(),
    confirm: z.literal(true),
  }),
]);

const KIND = { PAUSE: "ADS_PAUSE", ACTIVATE: "ADS_ACTIVATE", ADD_TO_CAMPAIGN: "ADS_ADD_TO_CAMPAIGN", SET_BUDGET: "ADS_SET_BUDGET" } as const;

function window7() {
  const now = new Date();
  return { dateFrom: new Date(now.getTime() - 7 * 86400000).toISOString().slice(0, 10), dateTo: now.toISOString().slice(0, 10) };
}

function failure(e: unknown) {
  return e instanceof MlApiError ? adsWriteError(e.status, e.message) : adsWriteError(null, e instanceof Error ? e.message : "erro desconhecido");
}

// ESCRITA no Mercado Ads. Só com confirm=true, vinda de um clique do vendedor, e sempre registrada.
export async function POST(request: Request) {
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Confirme a mudança antes de aplicar." }, { status: 400 });
  let s;
  try {
    s = await pilotSession();
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Sessão inválida." }, { status: 401 });
  }
  const input = parsed.data;
  const token = s.ml.accessToken;

  let advertiser;
  try {
    advertiser = (await getProductAdsAdvertisers({ accessToken: token })).find((a) => a.siteId === "MLB");
  } catch (e) {
    return NextResponse.json({ error: failure(e) }, { status: 502 });
  }
  if (!advertiser) return NextResponse.json({ error: "Esta conta não tem Mercado Ads ativo." }, { status: 409 });
  const { siteId, advertiserId } = advertiser;
  const { dateFrom, dateTo } = window7();

  const base = { workspaceId: s.workspaceId, userId: s.user.id, sellerId: s.sellerId, kind: KIND[input.action] };

  if (input.action === "SET_BUDGET") {
    const campaigns = await getProductAdsCampaigns({ accessToken: token, siteId, advertiserId, dateFrom, dateTo }).catch(() => null);
    const campaign = campaigns?.results?.find((c) => String(c.id) === input.campaignId);
    if (!campaign) return NextResponse.json({ error: "Campanha não encontrada nesta conta." }, { status: 404 });
    const current = campaign.budget == null && campaign.daily_budget == null ? null : Number(campaign.budget ?? campaign.daily_budget);
    if (input.expectedBudget != null && current != null && Math.abs(current - input.expectedBudget) >= 0.005)
      return NextResponse.json({ error: "O orçamento mudou no Mercado Ads desde que você abriu a tela. Atualize antes de mudar." }, { status: 409 });
    const blocked = budgetGuard({ current, proposed: input.budget });
    if (blocked) return NextResponse.json({ error: blocked }, { status: 422 });
    const log = { ...base, mlItemId: "-", targetId: input.campaignId, before: { budget: current }, after: { budget: input.budget } };
    try {
      await updateProductAdsCampaign({ accessToken: token, siteId, campaignId: input.campaignId, body: { budget: input.budget } });
    } catch (e) {
      await logPilotAction({ ...log, status: "FAILED", error: e instanceof Error ? e.message : String(e) });
      return NextResponse.json({ error: failure(e) }, { status: 502 });
    }
    await logPilotAction({ ...log, status: "DONE" });
    return NextResponse.json({ ok: true, campaignId: input.campaignId, before: current, after: input.budget });
  }

  // Ações por produto: o anúncio precisa ser deste vendedor.
  const owned = await prisma.mercadoLivreProduct.findFirst({ where: { mlItemId: input.mlItemId, sellerUserId: s.sellerId }, select: { mlItemId: true } });
  if (!owned) return NextResponse.json({ error: "Anúncio não encontrado nesta conta." }, { status: 404 });
  let rows;
  try {
    rows = (await getProductAdsAdGroups({ accessToken: token, siteId, advertiserId, dateFrom, dateTo, itemId: input.mlItemId })).results ?? [];
  } catch (e) {
    return NextResponse.json({ error: failure(e) }, { status: 502 });
  }
  const groups = rows.filter((r) => String(r.ad_group_external_id ?? "") === input.mlItemId && r.id != null);
  if (!groups.length && rows.some((r) => r.id != null))
    return NextResponse.json({ error: "No Mercado Ads este produto está junto com as variações dele. Mexer daqui mudaria todas; ajuste pelo Mercado Ads." }, { status: 409 });
  if (!groups.length)
    return NextResponse.json({ error: "Este produto ainda não aparece no Mercado Ads. Coloque-o numa campanha pelo Mercado Ads uma primeira vez." }, { status: 404 });
  if (groups.length > 1)
    return NextResponse.json({ error: "Este produto está em mais de um grupo no Mercado Ads. Ajuste por lá para não mexer no grupo errado." }, { status: 409 });
  const group = groups[0];
  const adGroupId = String(group.id);
  const before = { status: String(group.status ?? "").toLowerCase(), campaignId: group.campaign_id == null ? null : String(group.campaign_id) };

  const body =
    input.action === "PAUSE"
      ? { status: "paused" as const }
      : input.action === "ACTIVATE"
        ? { status: "active" as const }
        : { status: "active" as const, campaign_id: Number(input.campaignId) };
  if (input.action === "PAUSE" && before.status === "paused") return NextResponse.json({ ok: true, unchanged: true, before });
  const log = { ...base, mlItemId: input.mlItemId, targetId: adGroupId, before, after: body };
  try {
    await updateProductAdsAdGroup({ accessToken: token, siteId, adGroupId, body });
  } catch (e) {
    await logPilotAction({ ...log, status: "FAILED", error: e instanceof Error ? e.message : String(e) });
    return NextResponse.json({ error: failure(e) }, { status: 502 });
  }
  await logPilotAction({ ...log, status: "DONE" });
  return NextResponse.json({ ok: true, mlItemId: input.mlItemId, before, after: body });
}
