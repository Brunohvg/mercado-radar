import { SectionTabs } from "@/components/section-tabs";
import { AppNavigation } from "@/components/app-navigation";
import { AdvertisingDashboard } from "@/components/advertising-dashboard";

export default async function AdvertisingPage({ searchParams }: { searchParams: Promise<{ produto?: string | string[] }> }) {
  const q = (await searchParams).produto;
  const itemId = typeof q === "string" && /^MLB\d{6,20}$/i.test(q) ? q.toUpperCase() : undefined;
  return (
    <main className="shell">
      <AppNavigation />
      <section className="content routed-content">
        <SectionTabs section="anuncios" current="/publicidade" />
        <AdvertisingDashboard initialItem={itemId} />
      </section>
    </main>
  );
}
