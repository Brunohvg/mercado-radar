import { NextResponse } from "next/server";
import { adsDate, advertiserListsCampaign, readAdsDays } from "@/lib/ads-daily";
import { getMlSession, getProductAdsAdvertisers, getProductAdsCampaignDaily, getProductAdsCampaigns } from "@/lib/mercado-livre";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store" };

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const days = params.get("days") === "7" ? 7 : 30;
  const campaignId = params.get("campanha");
  if (campaignId !== null && !/^\d{1,20}$/.test(campaignId)) {
    return NextResponse.json({ days, points: [], status: "unavailable" }, { status: 400, headers });
  }
  try {
    const session = await getMlSession();
    const advertisers = await getProductAdsAdvertisers({ accessToken: session.accessToken });
    const advertiser = advertisers.find((row) => row.siteId === "MLB");
    if (!advertiser) return NextResponse.json({ days, points: [], status: "unavailable" }, { headers });
    const now = new Date();
    const dateFrom = adsDate(1 - days, now);
    const dateTo = adsDate(0, now);
    const lookup = {
      accessToken: session.accessToken, siteId: advertiser.siteId, advertiserId: advertiser.advertiserId,
      dateFrom, dateTo, limit: 50,
    };
    const result = await getProductAdsCampaigns({ ...lookup, daily: campaignId === null });
    let rows: unknown[] = Array.isArray(result.results) ? result.results : [];
    if (campaignId !== null) {
      // Do not ask Mercado Livre for a campaign by ID before confirming it belongs to this advertiser.
      if (!advertiserListsCampaign(rows, campaignId)) {
        return NextResponse.json({ days, points: [], status: "unavailable" }, { status: 404, headers });
      }
      const daily = await getProductAdsCampaignDaily({ ...lookup, campaignId });
      if (!Array.isArray(daily)) throw new Error("Série da campanha não confirmada.");
      rows = daily;
    }
    const points = readAdsDays(rows, dateFrom, dateTo);
    const partial = points.length !== days || (campaignId === null && (result.paging?.total ?? rows.length) > rows.length);
    return NextResponse.json({ days, dateFrom, dateTo, points, status: partial ? "partial" : "complete" }, { headers });
  } catch {
    return NextResponse.json({ days, points: [], status: "unavailable" }, { status: 502, headers });
  }
}
