import { evaluateAccountHealth } from "@/lib/account-health";

const PROFILE = "https://api.mercadolibre.com/users/";

/** Lê só a reputação da própria conta, com a sessão OAuth atual. */
export async function getConnectedSellerReputation(input: { accessToken: string; sellerId: string }) {
  if (!/^\d+$/.test(input.sellerId)) throw new Error("Conta vendedora não confirmada.");
  const url = new URL(PROFILE + input.sellerId);
  url.searchParams.set("attributes", "id,seller_reputation");
  const response = await fetch(url, {
    headers: { Authorization: "Bearer " + input.accessToken },
    cache: "no-store",
    signal: AbortSignal.timeout(9000),
  });
  if (!response.ok) throw new Error("Mercado Livre não devolveu a reputação.");
  const profile: unknown = await response.json();
  if (!profile || typeof profile !== "object" || !("id" in profile) || String(profile.id) !== input.sellerId) {
    throw new Error("A reputação recebida não pertence à conta conectada.");
  }
  return evaluateAccountHealth("seller_reputation" in profile ? profile.seller_reputation : null);
}
