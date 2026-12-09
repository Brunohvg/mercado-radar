import { NextResponse } from "next/server";
import { adsDate, readAdsDays } from "@/lib/ads-daily";
import { getMlSession, getProductAdsAdvertisers, getProductAdsCampaigns } from "@/lib/mercado-livre";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store" };

export async function GET(request: Request) {
  const days = new URL(request.url).searchParams.get("days") === "7" ? 7 : 30;
  try {
    const session = await getMlSession();
    const advertisers = await getProductAdsAdvertisers({ accessToken: session.accessToken });
    const advertiser = advertisers.find((row) => row.siteId === "MLB");
    if (!advertiser) return NextResponse.json({ days, points: [], status: "unavailable" }, { headers });
    const now = new Date();
    const dateFrom = adsDate(1 - days, now);
    const dateTo = adsDate(0, now);
    const result = await getProductAdsCampaigns({
      accessToken: session.accessToken, siteId: advertiser.siteId, advertiserId: advertiser.advertiserId,
      dateFrom, dateTo, limit: 50, daily: true,
    });
    const rows = Array.isArray(result.results) ? result.results : [];
    const points = readAdsDays(rows, dateFrom, dateTo);
    const partial = points.length !== days || (result.paging?.total ?? rows.length) > rows.length;
    return NextResponse.json({ days, dateFrom, dateTo, points, status: partial ? "partial" : "complete" }, { headers });
  } catch {
    return NextResponse.json({ days, points: [], status: "unavailable" }, { status: 502, headers });
  }
}
