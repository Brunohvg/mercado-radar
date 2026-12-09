import { NextResponse } from "next/server";
import { requireUser } from "@/lib/workspace-auth";
import { getCatalogProductDetails, getMlSession, searchCatalogProducts } from "@/lib/mercado-livre";
import { catalogFicha, catalogProductIdPattern, catalogSearchCards } from "@/lib/ml-catalog-review";

export const dynamic = "force-dynamic";
const reply = (data: object, status = 200) =>
  NextResponse.json(data, { status, headers: { "cache-control": "no-store" } });

// Read-only selection. Never call /items or assert the seller can publish a catalog offer.
export async function GET(request: Request) {
  let user;
  try { user = await requireUser(); }
  catch { return reply({ error: "Sessão expirada. Entre novamente no Radar." }, 401); }

  const query = new URL(request.url).searchParams;
  const id = (query.get("id") ?? "").trim().toUpperCase();
  const term = (query.get("q") ?? "").trim();
  if (Boolean(id) === Boolean(term) || (id && !catalogProductIdPattern.test(id)) ||
      (term && (term.length < 3 || term.length > 180))) {
    return reply({ error: "Informe o ID MLB da ficha ou ao menos três caracteres do nome ou código de barras." }, 400);
  }

  let session;
  try { session = await getMlSession(); }
  catch { return reply({ error: "Não consegui consultar a conta conectada. Confira a conexão em Configurações." }, 502); }
  if (session.account.workspaceId !== user.workspaceId) {
    return reply({ error: "A conta do Mercado Livre não pertence a este espaço." }, 403);
  }

  try {
    if (id) {
      const data = await getCatalogProductDetails({ accessToken: session.accessToken, productId: id });
      const ficha = catalogFicha(data, id);
      if (!ficha) return reply({ error: "O Mercado Livre não confirmou esta ficha pelo ID informado." }, 502);
      return reply({
        source: "MERCADO_LIVRE_CATALOG", consultedAt: new Date().toISOString(), ficha,
        preflight: {
          match: ficha.productReviewReady ? "REVIEW_REQUIRED" : "PRODUCT_BLOCKED",
          writeScopeRecorded: session.account.scopes?.split(/\s+/).includes("write") ?? false,
          accountEligibility: "NOT_VALIDATED", publicationEnabled: false,
        },
      });
    }

    const barcodeDigits = term.replace(/[ .-]/g, "");
    const barcode = /^(?:\d{8}|\d{12,14})$/.test(barcodeDigits) ? barcodeDigits : null;
    const products = await searchCatalogProducts({
      accessToken: session.accessToken, ...(barcode ? { productIdentifier: barcode } : { query: term }), limit: 15,
    });
    return reply({ source: "MERCADO_LIVRE_CATALOG", cards: catalogSearchCards(products), searchMode: barcode ? "BARCODE" : "NAME" });
  } catch (error) {
    const status = (error as { status?: number } | null)?.status;
    if (status === 404 && id) return reply({ error: "Essa ficha não foi localizada no catálogo do Mercado Livre." }, 404);
    if (status === 401 || status === 403) return reply({ error: "O Mercado Livre não autorizou a consulta ao catálogo nesta conexão." }, 403);
    return reply({ error: "O Mercado Livre não confirmou a consulta ao catálogo. Tente novamente em instantes." }, 502);
  }
}
