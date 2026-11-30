import { SectionTabs } from "@/components/section-tabs";
import { AppNavigation } from "@/components/app-navigation";
import { HunterPanel } from "@/components/sourcing/hunter-panel";
import { OpportunityRadar } from "@/components/opportunity-radar";

export default function OpportunitiesPage() {
  return (
    <main className="shell">
      <AppNavigation />
      <section className="content routed-content">
        <SectionTabs section="mercado" current="/oportunidades" />
        <OpportunityRadar discovery={<HunterPanel />} />
      </section>
    </main>
  );
}
