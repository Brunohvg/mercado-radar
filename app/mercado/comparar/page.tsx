import type { Metadata } from "next";
import { SectionTabs } from "@/components/section-tabs";
import { AppNavigation } from "@/components/app-navigation";
import { OpportunityRadar } from "@/components/opportunity-radar";

export const metadata: Metadata = { title: "Comparar preços" };

export default function CompareOffersPage() {
  return (
    <main className="shell">
      <AppNavigation />
      <section className="content routed-content">
        <SectionTabs section="mercado" current="/mercado/comparar" />
        <OpportunityRadar />
      </section>
    </main>
  );
}
