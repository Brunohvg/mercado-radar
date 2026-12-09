import { AppNavigation } from "@/components/app-navigation";
import { CatalogReviewPicker } from "@/components/catalog-review-picker";
import "./catalog-review.css";

export default async function CatalogReviewPage({ searchParams }: { searchParams: Promise<{ produto?: string }> }) {
  const params = await searchParams;
  return (
    <main className="shell">
      <AppNavigation />
      <section className="content routed-content">
        <CatalogReviewPicker initialQuery={typeof params.produto === "string" ? params.produto.slice(0, 180) : ""} />
      </section>
    </main>
  );
}
