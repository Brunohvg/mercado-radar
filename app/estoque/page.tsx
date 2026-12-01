import { SectionTabs } from "@/components/section-tabs";
import { AppNavigation } from "@/components/app-navigation";
import { StockMoneyDashboard } from "@/components/stock-money";

export default function StockMoneyPage() {
  return (
    <main className="shell">
      <AppNavigation />
      <section className="content routed-content">
        <SectionTabs section="compras" current="/estoque" />
        <StockMoneyDashboard />
      </section>
    </main>
  );
}
