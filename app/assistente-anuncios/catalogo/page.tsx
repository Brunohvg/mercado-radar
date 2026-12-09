import { AppNavigation } from "@/components/app-navigation";
import { CatalogReviewPicker } from "@/components/catalog-review-picker";
import { catalogSearchSeed, listingReturnHref } from "@/lib/catalog-navigation";
import "./catalog-review.css";

export default async function CatalogReviewPage({ searchParams }: { searchParams: Promise<Parameters<typeof listingReturnHref>[0]> }) {
  const params = await searchParams ?? {};
  return (
    <main className="shell">
      <AppNavigation />
      <section className="content routed-content">
        <CatalogReviewPicker initialQuery={catalogSearchSeed(params)} returnHref={listingReturnHref(params)} />
      </section>
    </main>
  );
}
