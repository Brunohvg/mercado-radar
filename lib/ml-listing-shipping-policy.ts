const api = "https://api.mercadolibre.com";

type Scenario = {
  token: string; sellerId: string; title: string; price: number;
  categoryId: string; domainId?: string | null; listingType: "CLASSIC" | "PREMIUM";
  attributes: Record<string, string>;
};

/** Read-only simulation despite using POST. An unavailable lookup is not permissive policy. */
export async function readMarketplaceShippingModes(input: Scenario): Promise<unknown> {
  try {
    const auth = { Authorization: "Bearer " + input.token };
    let domainId = input.domainId;
    if (!domainId) {
      const response = await fetch(api + "/categories/" + encodeURIComponent(input.categoryId), {
        headers: auth, cache: "no-store", signal: AbortSignal.timeout(5000),
      });
      if (response.ok) {
        const category = await response.json();
        domainId = category?.domain_id ?? category?.settings?.catalog_domain;
      }
    }
    const response = await fetch(api + "/users/" + encodeURIComponent(input.sellerId) + "/shipping_modes", {
      method: "POST",
      headers: { ...auth, "Content-Type": "application/json", "x-multichannel": "true", "X-Format-New": "true" },
      cache: "no-store", signal: AbortSignal.timeout(8000),
      body: JSON.stringify({
        site_id: "MLB", seller_id: Number(input.sellerId), title: input.title,
        item_price: input.price, item_currency: "BRL", category_id: input.categoryId,
        catalog: {
          ...(domainId ? { domain_id: domainId } : {}),
          attributes: Object.entries(input.attributes).filter(([, value]) => value.trim())
            .map(([id, value_name]) => ({ id, value_name })),
        },
        sale_terms: [], listing_type_id: input.listingType === "PREMIUM" ? "gold_pro" : "gold_special",
        buying_mode: "buy_it_now", condition: "new", channels: [{ id: "marketplace" }],
        new_format: true, verbose: true,
      }),
    });
    return response.ok ? await response.json() : null;
  } catch {
    return null;
  }
}
