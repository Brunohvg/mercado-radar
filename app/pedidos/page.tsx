import { AppNavigation } from "@/components/app-navigation";
import { LiveOrders } from "@/components/live-orders";

export default function LiveOrdersPage() {
  return (
    <main className="shell">
      <AppNavigation />
      <section className="content routed-content">
        <LiveOrders />
      </section>
    </main>
  );
}
