import { redirect } from "next/navigation";

export default async function RetiredComparisonPage({ searchParams }: { searchParams: Promise<{ q?: string | string[] }> }) {
  const q = (await searchParams).q;
  const query = typeof q === "string" ? q.trim().slice(0, 120) : "";
  redirect(query ? "/mercado?q=" + encodeURIComponent(query) : "/mercado");
}
