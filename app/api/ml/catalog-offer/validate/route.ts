import { NextResponse } from "next/server";
import { z } from "zod";
import { requireUser } from "@/lib/workspace-auth";
import { getPublicOrigin } from "@/lib/public-url";
import { getCatalogProductDetails, getMlSession } from "@/lib/mercado-livre";
import { compareNativeCatalogOffer } from "@/lib/ml-catalog-offer";
import { loadSellerPublicationCapabilities } from "@/lib/ml-publication-capabilities";
import { loadSellerShippingProfile } from "@/lib/ml-seller-shipping";
import { quoteMarketplaceListing } from "@/lib/ml-listing-cost-quote";
import { normalizeSellerPackage, sellerPackageAttributes } from "@/lib/ml-physical-measures";
import { readMarketplaceShippingModes } from "@/lib/ml-listing-shipping-policy";
import { allowsCategoryLogistic, marketplaceMe2Matches } from "@/lib/ml-native-publication";
import { buildPublicationBody } from "@/lib/ml-publication-model";
import { getWorkspaceSettings } from "@/lib/workspace-settings";
import { analyzeProfitability } from "@/lib/profitability";
import { catalogProductIdPattern } from "@/lib/ml-catalog-review";

export const dynamic = "force-dynamic";
const sellerOffer = z.object({
  catalogProductId: z.string().regex(catalogProductIdPattern),
  categoryId: z.string().regex(catalogProductIdPattern),
  sku: z.string().trim().min(1).max(100),
  reviewedExactMatch: z.literal(true),
  packageMeasurementsConfirmed: z.literal(true),
  confirmedAttributes: z.record(z.string().regex(/^[A-Z0-9_-]{1,100}$/), z.string().trim().min(1).max(240))
    .refine(value => Object.keys(value).length <= 50),
  unitsPerOffer: z.number().int().min(1).max(1000),
  availableQuantity: z.number().int().min(1).max(1_000_000),
  price: z.number().positive().max(1_000_000).refine(v => Math.abs(v * 100 - Math.round(v * 100)) < 0.0001),
  costPerUnit: z.number().positive().max(1_000_000),
  operatingCost: z.number().nonnegative().max(100_000),
  listingType: z.enum(["CLASSIC", "PREMIUM"]),
  logisticType: z.enum(["drop_off", "xd_drop_off", "cross_docking"]),
  freeShipping: z.boolean(),
  weightGrams: z.number().int().positive().max(100_000),
  heightCm: z.number().positive().max(300),
  lengthCm: z.number().positive().max(300),
  widthCm: z.number().positive().max(300),
}).strict();

const api = "https://api.mercadolibre.com";
const respond = (data: object, status = 200) =>
  NextResponse.json(data, { status, headers: { "cache-control": "no-store" } });
const unavailable = (message: string, status = 422) => respond({
  valid: false, catalogPublicationEnabled: false, error: message,
}, status);

async function callMl(path: string, token: string, body?: object) {
  return fetch(api + path, {
    method: body ? "POST" : "GET",
    headers: { Authorization: "Bearer " + token, ...(body ? { "Content-Type": "application/json" } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
    cache: "no-store", signal: AbortSignal.timeout(12000),
  });
}

function safeCauses(raw: unknown) {
  const causes = (raw as { cause?: unknown } | null)?.cause;
  if (!Array.isArray(causes)) return [];
  return causes.slice(0, 10).flatMap((cause: { code?: unknown; message?: unknown; type?: unknown; cause_id?: unknown } | null) =>
    cause && typeof cause.message === "string" ? [{
      code: typeof cause.code === "string" ? cause.code.slice(0, 90) : "",
      message: cause.message.slice(0, 270),
      type: cause.type === "warning" ? "warning" : "error",
      causeId: typeof cause.cause_id === "number" ? cause.cause_id : null,
    }] : []);
}

/** This POST performs only the official no-write /items/validate preflight.
 * Direct catalog creation and activation require a separate pilot and are never exposed here.
 */
export async function POST(request: Request) {
  const origin = request.headers.get("origin");
  if (origin && origin !== new URL(getPublicOrigin(request)).origin) return unavailable("Origem da requisição não permitida.", 403);
  let user;
  try { user = await requireUser(); }
  catch { return unavailable("Sessão expirada.", 401); }
  if (process.env.RADAR_ENABLE_CATALOG_PREFLIGHT !== "true")
    return unavailable("A pré-validação de ofertas em catálogo ainda está desativada.", 403);
  const saved = sellerOffer.safeParse(await request.json().catch(() => null));
  if (!saved.success) return unavailable("Confirme a ficha exata, o estoque, os custos, o preço e a embalagem antes de consultar.", 400);
  const input = saved.data;
  try {
    const { accessToken: token, account } = await getMlSession();
    if (account.workspaceId !== user.workspaceId) return unavailable("Conta Mercado Livre incompatível.", 403);
    const sellerId = account.mercadoLivreUserId;
    const [capabilities, product, categoryResponse, shippingPreferences, sellerShipping, settings] = await Promise.all([
      loadSellerPublicationCapabilities(token, sellerId, account.scopes),
      getCatalogProductDetails({ accessToken: token, productId: input.catalogProductId }),
      callMl("/categories/" + encodeURIComponent(input.categoryId), token),
      callMl("/categories/" + encodeURIComponent(input.categoryId) + "/shipping_preferences", token),
      loadSellerShippingProfile(token, sellerId),
      getWorkspaceSettings(user.workspaceId),
    ]);
    if (!capabilities.grantVerified) return unavailable("A conta conectada não confirmou permissão de publicação.", 403);
    if (!categoryResponse.ok || !shippingPreferences.ok) return unavailable("O Mercado Livre não confirmou a categoria e o envio desta oferta.");
    const category = await categoryResponse.json() as {
      id?: string; domain_id?: string; children_categories?: unknown;
      settings?: { catalog_domain?: string; status?: string; listing_allowed?: boolean; max_title_length?: number };
    };
    if (category.id !== input.categoryId || category.settings?.status !== "enabled" ||
        category.settings.listing_allowed !== true ||
        !Array.isArray(category.children_categories) || category.children_categories.length !== 0)
      return unavailable("A categoria informada não foi confirmada para a oferta.");
    const match = compareNativeCatalogOffer(product, {
      catalogProductId: input.catalogProductId, categoryId: input.categoryId,
      categoryDomain: category.domain_id ?? category.settings.catalog_domain ?? null,
      confirmedAttributes: input.confirmedAttributes, unitsPerOffer: input.unitsPerOffer,
    });
    if (!match.ok) return respond({
      valid: false, catalogPublicationEnabled: false, code: match.issue, fields: match.fields,
      error: "A ficha do catálogo não confirma exatamente a identidade ou a quantidade informada para seu produto.",
    }, 422);
    if (match.ficha.name.length > (category.settings.max_title_length ?? 120))
      return unavailable("O título oficial desta ficha ultrapassa o limite da categoria do anúncio.");
    if (sellerShipping.source !== "SHIPPING_PREFERENCES" || sellerShipping.preferenceHttpStatus !== 200 ||
        !sellerShipping.verified || !sellerShipping.choices.some(choice => choice.type === input.logisticType) ||
        !allowsCategoryLogistic(await shippingPreferences.json(), input.categoryId, input.logisticType))
      return unavailable("A categoria ou a conta não confirmou essa modalidade ME2.");
    if (settings.taxPercent == null) return unavailable("Configure seu imposto para revisar a margem antes da pré-validação.");

    const parcel = normalizeSellerPackage(input);
    const attributes = {
      ...Object.fromEntries(match.identityAttributes.map(x => [x.id, x.value_name])),
      ...sellerPackageAttributes(parcel), SELLER_SKU: input.sku,
    };
    const shipping = await readMarketplaceShippingModes({
      token, sellerId, title: match.ficha.name, price: input.price, categoryId: input.categoryId,
      domainId: match.ficha.domainId, listingType: input.listingType, attributes,
    });
    if (!marketplaceMe2Matches(shipping, input.logisticType, input.freeShipping))
      return unavailable("O Mercado Livre não confirmou a mesma modalidade e condição de frete nesta oferta.");
    const quote = await quoteMarketplaceListing({
      accessToken: token, categoryId: input.categoryId, userId: sellerId, price: input.price,
      listingType: input.listingType, ...parcel, logisticType: input.logisticType, shippingMode: "me2", freeShipping: input.freeShipping,
    });
    const analysis = analyzeProfitability({
      productName: match.ficha.name, supplierPrice: input.costPerUnit, discountPercent: 0,
      kitQuantity: input.unitsPerOffer, salePrice: input.price, listingType: input.listingType,
      commissionPercent: quote.fee.commissionPercent, fixedFee: quote.fee.fixedFee, quotedSaleFeeAmount: quote.fee.saleFeeAmount,
      shippingCost: quote.shipping.shippingCost, taxPercent: Number(settings.taxPercent), operatingCost: input.operatingCost,
      targetMarginPercent: Number(settings.targetMarginPercent), targetRoiPercent: Number(settings.targetRoiPercent),
    });
    if (!(analysis.profit > 0)) return unavailable("O preço não cobre os custos cotados. Revise antes de consultar a publicação.");

    const itemPayload = buildPublicationBody({
      model: capabilities.model, channel: "CATALOG", title: match.ficha.name, categoryId: input.categoryId,
      price: input.price, stock: input.availableQuantity, listingType: input.listingType, freeShipping: input.freeShipping,
      pictures: [], attributes: Object.entries(attributes).map(([id, value_name]) => ({ id, value_name })),
      catalogProductId: input.catalogProductId, catalogExactMatchConfirmed: true,
    });
    const validation = await callMl("/items/validate", token, { site_id: "MLB", ...itemPayload });
    if (validation.status !== 204) return respond({
      valid: false, catalogPublicationEnabled: false, upstreamValidationStatus: validation.status,
      error: "O Mercado Livre não aprovou a pré-validação dessa oferta de catálogo. Nenhum anúncio foi criado.",
      causes: safeCauses(await validation.json().catch(() => null)),
    }, validation.status >= 500 ? 502 : 422);
    return respond({
      valid: true, preflight: "CATALOG_VALIDATED_READ_ONLY", catalogPublicationEnabled: false,
      catalogProductId: input.catalogProductId, sku: input.sku, reviewedAvailableQuantity: input.availableQuantity,
      reviewedPrice: input.price, reviewedProfit: analysis.profit, publicationModel: capabilities.model,
      upstreamValidationStatus: 204,
      message: "O Mercado Livre aceitou a pré-validação desta oferta. Nenhum anúncio foi criado.",
    });
  } catch {
    return unavailable("Não foi possível confirmar a oferta no Mercado Livre. Nenhum anúncio foi criado.", 502);
  }
}
