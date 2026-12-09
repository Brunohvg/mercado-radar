import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireUser } from "@/lib/workspace-auth";
import { getMlSession } from "@/lib/mercado-livre";
import { quoteMarketplaceListing } from "@/lib/ml-listing-cost-quote";
import { readMarketplaceShippingModes } from "@/lib/ml-listing-shipping-policy";
import { getWorkspaceSettings } from "@/lib/workspace-settings";
import { getPublicOrigin } from "@/lib/public-url";
import { loadSellerShippingProfile } from "@/lib/ml-seller-shipping";
import { analyzeProfitability } from "@/lib/profitability";
import { buildPublicationBody, type PublicationModel } from "@/lib/ml-publication-model";
import { loadSellerPublicationCapabilities } from "@/lib/ml-publication-capabilities";
import {
  allowsCategoryLogistic, checkNativeListing, isOnlyDocumentedMe1Warning,
  marketplaceAttributeValue, marketplaceMe2Matches, parseRequiredAttributeRows, readNativeListing, sameDescription, skuKey, trustedNativeListingPermalink,
  type NativeListingExpectation,
} from "@/lib/ml-native-publication";
import { normalizeSellerPackage, sellerPackageAttributes } from "@/lib/ml-physical-measures";
import { effectiveMarketplaceFreight, isMe1Conflict, isPublicationRequiredAttribute, marketplaceFreightPolicy, parsePublicationShippingModes,
  type PublicationShippingVariant, type ShippingCause } from "@/lib/ml-publication-shipping";

export const dynamic = "force-dynamic";
const IMAGE_ROOT = process.env.RADAR_UPLOAD_DIR || "/app/uploads";
const schema = z.object({
  id: z.string().cuid(),
  action: z.enum(["validate", "publish", "reconcile"]),
  confirmed: z.boolean().optional(),
  acceptMe2PreviewWarning: z.boolean().optional(),
});
const itemData = z.object({
  name: z.string().min(3), title: z.string().min(5), description: z.string().min(60),
  factsReviewed: z.boolean().default(false),
  packageMeasurementsConfirmed: z.boolean().default(false),
  missingFacts: z.array(z.string()).default([]),
  categoryId: z.string().regex(/^MLB\d{3,12}$/),
  catalogProductId: z.string().trim().max(50).nullable().optional(),
  publicationChannel: z.enum(["TRADITIONAL", "CATALOG"]).default("TRADITIONAL"),
  catalogExactMatchConfirmed: z.boolean().default(false),
  brand: z.string().optional(), barcode: z.string().nullable().optional(),
  sku: z.string().trim().max(100).optional(), attributes: z.record(z.string(), z.string()).default({}),
  imageUrls: z.array(z.string()).min(1).max(12),
  stock: z.number().int().positive(), costPerUnit: z.number().positive(),
  kitQuantity: z.number().int().min(1), discountPercent: z.number().min(0).max(95),
  operatingCost: z.number().nonnegative(), suggestedPrice: z.number().positive(),
  profit: z.number().positive(), listingType: z.enum(["CLASSIC", "PREMIUM"]),
  logisticType: z.enum(["drop_off", "cross_docking", "xd_drop_off", "fulfillment", "self_service"]),
  freeShipping: z.boolean(), weightGrams: z.number().int().positive(),
  heightCm: z.number().positive(), widthCm: z.number().positive(), lengthCm: z.number().positive(),
});
const reconcileData = itemData.pick({
  title: true, description: true, categoryId: true, suggestedPrice: true, stock: true,
  listingType: true, logisticType: true, freeShipping: true, sku: true,
});
type Listing = z.infer<typeof itemData>;
type Picture = { id: string } | { source: string };
type Preflight = "VALIDATED" | "ME2_WARNING_ONLY";
type Validation = { hash: string; pictures: Picture[]; checkedAt: string; shippingVariant: PublicationShippingVariant; preflight: Preflight; model: PublicationModel };
type FieldCause = ShippingCause & { field?: string };
class PublicationProblem extends Error {
  constructor(message: string, readonly causes: FieldCause[], readonly status = 422) { super(message); }
}
const api = "https://api.mercadolibre.com";
const reviewable = ["DRAFT", "REVIEW", "VALIDATED", "ME2_PREVIEW_READY"];
const checkItemUrl = (itemId: string) => api + "/items/" + encodeURIComponent(itemId) + "?include_internal_attributes=true";


function contentHash(data: Listing, sellerId: string) {
  return createHash("sha256").update(JSON.stringify(data) + "|" + sellerId).digest("hex");
}
function responseError(message: string, status = 422, causes?: unknown) {
  return NextResponse.json({ error: message, causes }, { status, headers: { "cache-control": "no-store" } });
}
async function mlJson(url: string, token: string, method = "GET", body?: unknown) {
  const response = await fetch(url, {
    method, headers: {
      Authorization: "Bearer " + token,
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    cache: "no-store", signal: AbortSignal.timeout(22000),
  });
  const payload: unknown = await response.json().catch(() => null);
  return { response, payload };
}
function safeCauses(payload: unknown): FieldCause[] {
  const p = payload as { cause?: Array<{ code?: string; message?: string; type?: string; cause_id?: number; references?: unknown }>; error?: string; message?: string } | null;
  const causes = Array.isArray(p?.cause) ? p.cause : [];
  if (!causes.length) {
    if (typeof p?.message !== "string") return [];
    return [{ code: String(p.error ?? "").slice(0, 90), message: p.message.slice(0, 300) }];
  }
  return causes.slice(0, 12).filter(x => x && typeof x === "object").flatMap(x => {
    const fields = String(x.message ?? "").match(/attributes? \[([A-Z0-9_,-]+(?:[, ]+[A-Z0-9_-]+)*)\]/i)?.[1]
      ?.split(/[, ]+/).filter(id => /^[A-Z0-9_-]{1,100}$/.test(id)) ?? [];
    const advice = fields.length ? fields : [undefined];
    return advice.map(field => ({
    code: String(x.code ?? "").slice(0, 90),
    message: String(x.message ?? "").slice(0, 300),
    ...(typeof x.cause_id === "number" ? { causeId: x.cause_id } : {}),
    ...(x.type === "error" || x.type === "warning" ? { type: x.type } : {}),
    ...(field ? { field: "attributes." + field } : isMe1Conflict({ code: "", message: String(x.message ?? "") }) ? { field: "shipping.logisticType" } : {}),
    }));
  });
}
// The listing cache is useful for navigation, not authoritative duplicate
// protection. Query both native indexes and confirm exact SKU and ownership.
async function refuseDuplicateSku(token: string, sellerId: string, sku: string) {
  const root = api + "/users/" + encodeURIComponent(sellerId) + "/items/search?";
  const results = await Promise.all(["seller_sku", "sku"].map(async key => {
    const query = new URLSearchParams({ [key]: sku, limit: "50" });
    const ret = await mlJson(root + query, token);
    const data = ret.payload as { seller_id?: string | number; paging?: { total?: number }; results?: unknown[] } | null;
    if (!ret.response.ok || String(data?.seller_id) !== sellerId || !Array.isArray(data?.results) ||
        data.results.length > 50 || (data.paging?.total ?? data.results.length) > data.results.length ||
        data.results.some(x => typeof x !== "string" || !/^MLB\d+$/.test(x))) {
      throw new PublicationProblem("Não foi possível verificar este SKU no Mercado Livre. Nenhum anúncio foi enviado.",
        [{ code: "RADAR_SKU_LOOKUP_UNCONFIRMED", message: "Confira seus anúncios antes de tentar novamente.", field: "sku" }], 502);
    }
    return data.results as string[];
  }));
  const ids = [...new Set(results.flat())];
  // A broad result from an upstream search must not trigger a flood of requests.
  if (ids.length > 12) throw new PublicationProblem("O Mercado Livre devolveu muitos resultados para este SKU. Use um código único.",
    [{ code: "RADAR_SKU_LOOKUP_AMBIGUOUS", message: "Escolha um SKU exclusivo para o novo anúncio.", field: "sku" }], 409);
  for (const id of ids) {
    const item = await mlJson(checkItemUrl(id), token);
    const data = item.payload as { seller_id?: string | number; id?: string; status?: string; seller_custom_field?: string } | null;
    if (!item.response.ok || data?.id !== id || String(data.seller_id) !== sellerId || !data.status) {
      throw new PublicationProblem("Não foi possível confirmar o resultado da busca de SKU no Mercado Livre.",
        [{ code: "RADAR_SKU_LOOKUP_UNCONFIRMED", message: "Confira seus anúncios antes de tentar novamente.", field: "sku" }], 502);
    }
    const exact = [data.seller_custom_field, marketplaceAttributeValue(data, "SELLER_SKU")]
      .some(value => typeof value === "string" && skuKey(value) === skuKey(sku));
    if (exact && data.status !== "closed") {
      throw new PublicationProblem("Já existe um anúncio com este SKU na conta vinculada.",
        [{ code: "RADAR_SKU_ALREADY_LISTED", message: "Anúncio existente: " + id + ".", field: "sku" }], 409);
    }
  }
}

function requireAttributes(rows: Array<{ id?: string; name?: string }>, attributes: Record<string, string>, message: string) {
  const missing = rows.filter(a => a.id && !attributes[a.id]?.trim());
  if (missing.length) throw new PublicationProblem(message,
    missing.slice(0, 12).map(a => ({
      code: "RADAR_REQUIRED_ATTRIBUTE", message: "Preencha " + (a.name || a.id) + ".", field: "attributes." + a.id,
    })));
}
async function pictureRefs(urls: string[], workspaceId: string, token: string): Promise<Picture[]> {
  const refs: Picture[] = [];
  for (const url of urls) {
    if (url.startsWith("https://")) {
      refs.push({ source: url });
      continue;
    }
    const id = /^\/api\/listing-drafts\/photos\/([a-f0-9-]+\.(?:jpg|png|webp))$/.exec(url)?.[1];
    if (!id || !/^[a-f0-9]{8}-[a-f0-9-]{27,}\.(?:jpg|png|webp)$/.test(id)) {
      throw new Error("A foto local não possui um identificador válido.");
    }
    const bytes = await readFile(path.join(IMAGE_ROOT, workspaceId, id));
    const type = id.endsWith(".png") ? "image/png" : id.endsWith(".webp") ? "image/webp" : "image/jpeg";
    const form = new FormData();
    form.append("file", new Blob([new Uint8Array(bytes)], { type }), id);
    const response = await fetch("https://api.mercadolibre.com/pictures/items/upload", {
      method: "POST",
      headers: { Authorization: "Bearer " + token },
      body: form,
      signal: AbortSignal.timeout(25000),
      cache: "no-store",
    });
    const result = await response.json().catch(() => null) as { id?: string } | null;
    if (!response.ok || !result?.id) {
      throw new Error("O Mercado Livre não aceitou uma das fotos. Confira formato e resolução.");
    }
    refs.push({ id: result.id });
  }
  return refs;
}
async function prepare(
  data: Listing, token: string, sellerId: string, workspaceId: string,
  existingPictures?: Picture[],
  model: PublicationModel = "LEGACY",
  shippingVariant: PublicationShippingVariant = "explicit_me2",
) {
  if (!data.packageMeasurementsConfirmed) {
    throw new Error("Confirme o peso e as dimensões medidos na embalagem real antes de validar ou publicar.");
  }
  const cat = await mlJson("https://api.mercadolibre.com/categories/" + data.categoryId, token);
  const category = cat.payload as {
    domain_id?: string;
    settings?: { catalog_domain?: string; listing_allowed?: boolean; status?: string; max_title_length?: number; max_pictures_per_item?: number };
  } | null;
  const settingsOfCategory = category?.settings;
  if (!cat.response.ok || !settingsOfCategory?.listing_allowed || settingsOfCategory.status !== "enabled") {
    throw new Error("A categoria não está habilitada para novas publicações.");
  }
  if (data.title.length > (settingsOfCategory.max_title_length || 120)) {
    throw new Error("O título excede o limite de " + settingsOfCategory.max_title_length + " caracteres da categoria.");
  }
  if (data.imageUrls.length > (settingsOfCategory.max_pictures_per_item || 12)) {
    throw new Error("A categoria permite menos fotos. Remova as excedentes.");
  }
  if (data.publicationChannel === "CATALOG" && (!data.catalogProductId || !data.catalogExactMatchConfirmed)) {
    throw new Error("Catálogo requer confirmação de correspondência exata com produto e embalagem.");
  }
  if (data.catalogProductId) {
    const catalogResult = await mlJson("https://api.mercadolibre.com/products/" + encodeURIComponent(data.catalogProductId), token);
    if (!catalogResult.response.ok || !catalogResult.payload) throw new Error("Não foi possível validar a referência de catálogo.");
    const catalog = catalogResult.payload as {
      status?: string; category_id?: string; children_ids?: string[];
      settings?: { listing_strategy?: string; exclusive?: boolean };
    };
    if (catalog.category_id && catalog.category_id !== data.categoryId)
      throw new Error("A categoria selecionada difere da categoria do produto de catálogo.");
    if (catalog.children_ids?.length)
      throw new Error("Referência de produto pai. Selecione a variação exata do catálogo.");
    if (data.publicationChannel === "CATALOG" && catalog.status !== "active")
      throw new Error("O produto de catálogo não está ativo.");
    if (data.publicationChannel === "TRADITIONAL" &&
      (catalog.settings?.exclusive === true || ["catalog_required", "catalog_only"].includes(catalog.settings?.listing_strategy ?? ""))) {
      throw new Error("Este produto exige catálogo. A publicação tradicional está bloqueada.");
    }
  }
  // Catalog association requires a separate account-level eligibility and
  // product matching flow. Fail closed instead of guessing catalog payloads.
  if (data.publicationChannel === "CATALOG") {
    throw new Error("Publicação em catálogo depende da elegibilidade oficial do vendedor e do produto. Fluxo ainda não habilitado.");
  }
    if (data.missingFacts.length && !data.factsReviewed) {
    throw new Error("Revise e confirme as pendências da IA antes da pré-validação.");
  }
  const attrs = await mlJson("https://api.mercadolibre.com/categories/" + data.categoryId + "/attributes", token);
  if (!attrs.response.ok || !Array.isArray(attrs.payload)) throw new Error("Não foi possível verificar os atributos exigidos.");
  const categoryAttributes = attrs.payload as Array<{ id?: string; name?: string; tags?: { required?: boolean; new_required?: boolean; conditional_required?: boolean } }>;
  const required = categoryAttributes.filter(a => isPublicationRequiredAttribute(data.categoryId, a));
  const parcel = normalizeSellerPackage(data);
  // Only the confirmed shipping parcel is authoritative. Ignore stale
  // measures copied from another listing in editable category attributes.
  const attributes: Record<string, string> = { ...data.attributes, ...sellerPackageAttributes(parcel) };
  if (data.brand && !attributes.BRAND) attributes.BRAND = data.brand;
  if (data.sku) attributes.SELLER_SKU = data.sku;
  else delete attributes.SELLER_SKU;
  // Block obviously incorrect values (e.g. R$ 29,90 entered as Marca).
  const brand = attributes.BRAND?.trim();
  if (brand && (/^(?:r\\$\\s*)?\\d+[\\d.,]*$/i.test(brand) ||
      /^(?:confirmedBrand|nao informado|não informado|sem marca)$/i.test(brand))) {
    throw new Error("Marca inválida: informe o fabricante real, não preço nem placeholder da IA.");
  }
  if (data.barcode && !attributes.GTIN && !attributes.EAN) attributes.GTIN = data.barcode;
  requireAttributes(required, attributes, "Complete os dados obrigatórios da ficha técnica.");
  // A pack can require number of units even when the generic category schema
  // labels it optional. Use only the pack quantity already entered by the seller.
  if (attributes.SALE_FORMAT?.trim().toLowerCase() === "pack" && !attributes.UNITS_PER_PACK && data.kitQuantity > 1) {
    attributes.UNITS_PER_PACK = String(data.kitQuantity);
  }
  const domainId = category?.domain_id ?? settingsOfCategory.catalog_domain;
  let confirmedDomain = false;
  const [shippingProfile, domainRules] = await Promise.all([
    loadSellerShippingProfile(token, sellerId),
    domainId && /^MLB-[A-Z0-9_-]{1,120}$/.test(domainId)
      ? mlJson(api + "/catalog_domains/" + encodeURIComponent(domainId) + "/shipping_attributes", token).catch(() => null)
      : Promise.resolve(null),
  ]);
  if (domainRules?.response.ok && (domainRules.payload as {domain_id?: string} | null)?.domain_id === domainId) {
    const rows = parseRequiredAttributeRows(domainRules.payload, "attributes");
    if (rows) {
      requireAttributes(rows.map(row => ({ ...row, name: categoryAttributes.find(a => a.id === row.id)?.name ?? row.name })),
        attributes, "Complete os dados que o Mercado Livre exige para esta logística.");
      confirmedDomain = true;
    }
  }
  if (!shippingProfile.choices.some(x => x.type === data.logisticType)) {
    throw new Error(
      "A modalidade logística informada não foi confirmada nos dados deste vendedor. " +
      shippingProfile.notice,
    );
  }
  const shippingPreview = await readMarketplaceShippingModes({
    token, sellerId, title: data.title, price: data.suggestedPrice, categoryId: data.categoryId,
    domainId,
    listingType: data.listingType, attributes,
  });
  const freightPolicy = marketplaceFreightPolicy(shippingPreview, data.logisticType);
  const effectiveFreeShipping = effectiveMarketplaceFreight(freightPolicy, data.freeShipping);
  if (effectiveFreeShipping !== data.freeShipping) {
    throw new Error("O Mercado Livre retornou outra condição de frete para este produto. Atualize a cotação e revise o repasse antes de validar.");
  }
  const settings = await getWorkspaceSettings(workspaceId);
  if (settings.taxPercent == null) throw new Error("Configure o imposto em Metas e configurações.");
  const { fee, shipping } = await quoteMarketplaceListing({
    accessToken: token, userId: sellerId, price: data.suggestedPrice, categoryId: data.categoryId,
    listingType: data.listingType, ...parcel, logisticType: data.logisticType,
    shippingMode: "me2", freeShipping: effectiveFreeShipping,
  });
  const real = analyzeProfitability({
    productName: data.name, supplierPrice: data.costPerUnit,
    discountPercent: data.discountPercent, kitQuantity: data.kitQuantity,
    salePrice: data.suggestedPrice, listingType: data.listingType,
    commissionPercent: fee.commissionPercent, fixedFee: fee.fixedFee,
    quotedSaleFeeAmount: fee.saleFeeAmount, shippingCost: shipping.shippingCost,
    taxPercent: Number(settings.taxPercent), operatingCost: data.operatingCost,
    targetMarginPercent: Number(settings.targetMarginPercent),
    targetRoiPercent: Number(settings.targetRoiPercent),
  });
  if (real.profit <= 0) throw new Error("O preço cotado não cobre os custos atualizados. Recalcule.");
  if (Math.round(real.profit * 100) !== Math.round(data.profit * 100)) {
    throw new Error("Tarifa ou frete mudou desde a simulação. Recalcule e salve o rascunho.");
  }

  const pictures = existingPictures ?? await pictureRefs(data.imageUrls, workspaceId, token);
  const body = buildPublicationBody({
    model,
    channel: "TRADITIONAL",
    title: data.title,
    categoryId: data.categoryId,
    price: data.suggestedPrice,
    stock: data.stock,
    listingType: data.listingType,
    pictures,
    attributes: Object.entries(attributes)
      .filter(([, value]) => value.trim())
      .map(([id, value_name]) => ({ id, value_name })),
    freeShipping: effectiveFreeShipping,
    shippingVariant,
    catalogProductId: null,
    catalogExactMatchConfirmed: false,
  });
  const conditionalAttributes = categoryAttributes.filter(a => a.tags?.conditional_required);
  let conditionalConfirmed = conditionalAttributes.length === 0;
  if (!conditionalConfirmed) {
    const check = await mlJson(api + "/categories/" + data.categoryId + "/attributes/conditional", token, "POST",
      { ...body, description: { plain_text: data.description } }).catch(() => null);
    const conditionallyRequired = check?.response.ok ? parseRequiredAttributeRows(check.payload, "required_attributes") : null;
    if (conditionallyRequired) {
      requireAttributes(conditionallyRequired.map(row => ({...row, name: categoryAttributes.find(a => a.id === row.id)?.name ?? row.name})),
        attributes, "A ficha técnica tem campos exigidos para esta combinação.");
      conditionalConfirmed = true;
    }
  }

  // A signed, current category check corroborates the exact shipping estimate
  // when considering the warning-only path; a prior listing alone cannot.
  const confirmWarningLogistic = async (): Promise<FieldCause | null> => {
    const shipField = "shipping.logisticType";
    if (!data.sku) return { code: "RADAR_SKU_REQUIRED_FOR_WARNING", message: "Informe um SKU único para evitar envio duplicado.", field: "sku" };
    if (!confirmedDomain) return { code: "RADAR_DOMAIN_SHIPPING_UNCONFIRMED", message: "A consulta de requisitos de envio do domínio não confirmou este produto.", field: shipField };
    if (!conditionalConfirmed) return { code: "RADAR_CONDITIONAL_ATTRIBUTES_UNCONFIRMED", message: "O Mercado Livre não confirmou os campos condicionais da ficha técnica." };
    if (shippingProfile.source !== "SHIPPING_PREFERENCES" || !shippingProfile.verified || shippingProfile.preferenceHttpStatus !== 200)
      return { code: "RADAR_SELLER_SHIPPING_UNCONFIRMED", message: "A modalidade precisa constar nas preferências oficiais do vendedor.", field: shipField };
    if (!marketplaceMe2Matches(shippingPreview, data.logisticType, effectiveFreeShipping))
      return { code: "RADAR_ME2_SCENARIO_UNCONFIRMED", message: "O Mercado Livre não confirmou simultaneamente a modalidade padrão, a retirada e quem paga o frete do cenário.", field: shipField };
    const preferences = await mlJson(api + "/categories/" + data.categoryId + "/shipping_preferences", token).catch(() => null);
    if (!preferences?.response.ok || !allowsCategoryLogistic(preferences.payload, data.categoryId, data.logisticType))
      return { code: "RADAR_CATEGORY_SHIPPING_UNCONFIRMED", message: "As preferências de envio da categoria não confirmaram a modalidade deste anúncio.", field: shipField };
    return null;
  };
  return { body, real, shippingPreview, confirmWarningLogistic };
}
type ReconciledDraft = {
  id: string; workspaceId: string; mlItemId: string | null; status: string;
  updatedAt: Date; content: unknown; validation: import("@/generated/prisma/client").Prisma.JsonValue;
};
async function reconcilePublishedDraft(row: ReconciledDraft, input: { token: string; sellerId: string }) {
  if (row.status !== "PUBLISHED" || !row.mlItemId || !/^MLB\d+$/.test(row.mlItemId)) {
    return responseError("Ainda não existe um anúncio confirmado para este rascunho. Não reenvie sem conferir.", 409);
  }
  const saved = reconcileData.safeParse(row.content);
  const validation = row.validation && typeof row.validation === "object" && !Array.isArray(row.validation) ? row.validation : {};
  const model = validation.model;
  if (!saved.success || (model !== "LEGACY" && model !== "USER_PRODUCTS")) {
    return responseError("O Radar não tem os dados de controle para conferir este anúncio sem mudar o rascunho.", 422);
  }
  const { data } = saved;
  const expected: NativeListingExpectation = {
    itemId: row.mlItemId, sellerId: input.sellerId, categoryId: data.categoryId, title: data.title, model,
    price: data.suggestedPrice, quantity: data.stock, listingType: data.listingType,
    logisticType: data.logisticType, freeShipping: data.freeShipping, ...(data.sku ? { sku: data.sku } : {}),
  };
  const item = await readNativeListing({ itemId: expected.itemId, accessToken: input.token });
  if (!item) return responseError("O Mercado Livre ainda não confirmou a consulta deste anúncio. Nenhum estado foi alterado.", 502);
  const checks = checkNativeListing(item, expected);
  if (!checks.owned) return responseError("O Mercado Livre não confirmou este anúncio na conta vinculada.", 404);
  const description = await readNativeListing({ itemId: expected.itemId, accessToken: input.token, description: true });
  const descriptionAdded = sameDescription(description, data.description);
  const verified = checks.detailsVerified && checks.shippingVerified && descriptionAdded;
  const publicationResult = {
    active: checks.active, paused: checks.paused, status: checks.status,
    detailsVerified: checks.detailsVerified, shippingVerified: checks.shippingVerified, descriptionAdded,
    differences: [...checks.differences, ...(!checks.shippingVerified ? ["shipping"] : []), ...(!descriptionAdded ? ["description"] : [])],
    warningFallback: validation.preflight === "ME2_WARNING_ONLY",
    permalink: trustedNativeListingPermalink(item),
    message: !verified
      ? "Anúncio encontrado no Mercado Livre. Alguns dados não coincidem com o rascunho ou não puderam ser confirmados."
      : checks.active ? "Anúncio ativo e conferido diretamente no Mercado Livre."
      : checks.paused ? "Anúncio conferido. Continua pausado no Mercado Livre."
      : "Dados conferidos, mas o Mercado Livre não confirmou o anúncio como ativo ou pausado.",
  };
  // No create, edit, activation, or description write here: only update our
  // local projection, and refuse to overwrite a concurrently saved outcome.
  const updated = await prisma.listingDraft.updateMany({
    where: { id: row.id, workspaceId: row.workspaceId, mlItemId: row.mlItemId, status: "PUBLISHED", updatedAt: row.updatedAt },
    data: { validation: { ...validation, publicationResult, productExpectation: expected } },
  });
  if (!updated.count) return responseError("A situação mudou durante a consulta. Consulte o anúncio novamente.", 409);
  return NextResponse.json({ reconciled: true, mlItemId: row.mlItemId, ...publicationResult }, {
    headers: { "cache-control": "no-store" },
  });
}

export async function POST(request: Request) {
  // Behind Coolify's reverse proxy, request.url may be an internal
  // 0.0.0.0:3000 address even when the browser is on the public HTTPS domain.
  // Compare to the configured/trusted public origin, not the internal server URL.
  const origin = request.headers.get("origin");
  const publicOrigin = new URL(getPublicOrigin(request)).origin;
  if (origin && origin !== publicOrigin) {
    return responseError("Origem da requisição não permitida.", 403);
  }
  let user;
  try { user = await requireUser(); }
  catch { return responseError("Sessão expirada.", 401); }
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return responseError("Informe uma ação e um rascunho válido.", 400);
  if (parsed.data.action === "publish" && process.env.RADAR_ENABLE_PUBLISHING !== "true") {
    return responseError("Publicação real desativada no Coolify. Habilite RADAR_ENABLE_PUBLISHING=true somente depois da homologação.", 403);
  }
  if (parsed.data.action === "publish" && parsed.data.confirmed !== true) {
    return responseError("Confirme explicitamente que deseja criar um anúncio pausado.", 400);
  }
  const row = await prisma.listingDraft.findFirst({
    where: { id: parsed.data.id, workspaceId: user.workspaceId },
  });
  if (!row) return responseError("Rascunho não encontrado.", 404);
  if (parsed.data.action !== "reconcile" && (row.mlItemId || row.status === "PUBLISHING" || row.status === "PUBLISHED")) {
    return responseError("O anúncio já foi enviado ou está em processamento. Confira antes de tentar novamente.", 409);
  }
  let session;
  try { session = await getMlSession(); }
  catch { return responseError("Não foi possível acessar a conta vinculada do Mercado Livre.", 502); }
  if (session.account.workspaceId !== user.workspaceId) return responseError("Conta Mercado Livre incompatível.", 403);
  const sellerId = session.account.mercadoLivreUserId;
  if (parsed.data.action === "reconcile") {
    try { return await reconcilePublishedDraft(row, { token: session.accessToken, sellerId }); }
    catch { return responseError("Não foi possível conferir o anúncio. Nenhum anúncio foi criado ou alterado.", 502); }
  }
  const data = itemData.safeParse(row.content);
  if (!data.success) return responseError("O rascunho está incompleto. Salve os campos, foto, preço e ficha técnica.", 422);
  if (!session.account.scopes?.split(/\s+/).includes("write")) {
    return responseError("A conta vendedora está conectada sem permissão de escrita. Habilite Publicação e sincronização com leitura/escrita no DevCenter e reconecte o vendedor.", 403);
  }
  // Same seller-specific capability check for the web app and extension.
  let model: PublicationModel;
  try {
    const capabilities = await loadSellerPublicationCapabilities(
      session.accessToken, sellerId, session.account.scopes,
    );
    if (!capabilities.grantVerified) {
      return responseError("Esta conta não autorizou escrita. Reconecte-a em Integrações.", 403);
    }
    model = capabilities.model;
  } catch {
    return responseError("Não foi possível verificar o modelo de publicação na conta do vendedor. Nenhum anúncio foi enviado.", 502);
  }
  const hash = contentHash(data.data, sellerId);
  try {
    if (parsed.data.action === "validate") {
      // A saved draft may remain DRAFT until the official preflight is complete.
      if (data.data.sku) {
        const duplicate = await prisma.mercadoLivreProduct.findFirst({
          where: { sellerUserId: sellerId, sku: data.data.sku, status: { in: ["active", "paused"] } },
        });
        if (duplicate) return responseError("Já existe um anúncio com este SKU na conta vinculada.", 409);
      }
      const built = await prepare(data.data, session.accessToken, sellerId, user.workspaceId, undefined, model);
      const upstream = await mlJson(api + "/items/validate", session.accessToken, "POST", built.body);
      let validation = upstream;
      let preflight: Preflight = "VALIDATED";
      let shippingVariant: PublicationShippingVariant = "explicit_me2";
      if (validation.response.status !== 204) {
        const causes = safeCauses(validation.payload);
        if ([400, 422].includes(validation.response.status) && causes.some(isMe1Conflict)) {
          const preview = parsePublicationShippingModes(built.shippingPreview, data.data.logisticType, built.body.shipping.free_shipping);
          // Use this read-only retry only if omitting mode cannot change route or freight.
          if (preview.sameDefault && isOnlyDocumentedMe1Warning(upstream.response.status, upstream.payload)) {
            const { mode: _mode, ...shipping } = built.body.shipping;
            validation = await mlJson(api + "/items/validate", session.accessToken, "POST", { ...built.body, shipping });
            if (validation.response.status === 204) shippingVariant = "verified_default";
          }
          if (validation.response.status !== 204) {
            const warningOnly = isOnlyDocumentedMe1Warning(upstream.response.status, upstream.payload) &&
                isOnlyDocumentedMe1Warning(validation.response.status, validation.payload);
            const evidenceIssue = warningOnly ? await built.confirmWarningLogistic() : null;
            if (warningOnly && !evidenceIssue) {
              // Do not mark the draft VALIDATED. The API's optional validator
              // failed; creation must be explicitly authorized and rechecked.
              preflight = "ME2_WARNING_ONLY";
            } else {
              const reason = !preview.available
                ? "A consulta oficial de envio não confirmou a modalidade selecionada."
                : !preview.me2Types.includes(data.data.logisticType)
                  ? "A modalidade escolhida não aparece para este cenário desta conta."
                  : "A consulta de envio indicou esta modalidade, mas a pré-validação retornou uma recusa que ainda impede a criação.";
              return responseError("O Mercado Livre não autorizou o envio deste anúncio.", 422,
                [{ code: "RADAR_SHIPPING_NOT_VALIDATED", message: reason + " Resposta oficial: HTTP " + validation.response.status + ".", field: "shipping.logisticType" },
                  ...(evidenceIssue ? [evidenceIssue] : []), ...safeCauses(validation.payload)]);
            }
          }
        } else {
          return responseError("O Mercado Livre não aprovou a pré-validação. Nenhum anúncio foi enviado.", 422, causes);
        }
      }
      const warning = preflight === "ME2_WARNING_ONLY";
      const result: Validation = { hash, pictures: built.body.pictures, checkedAt: new Date().toISOString(), shippingVariant, preflight, model };
      const updated = await prisma.listingDraft.updateMany({
        where: { id: row.id, workspaceId: user.workspaceId, updatedAt: row.updatedAt, status: { in: reviewable } },
        data: { validation: result, validatedAt: warning ? null : new Date(), status: warning ? "ME2_PREVIEW_READY" : "VALIDATED" },
      });
      if (!updated.count) return responseError("O rascunho mudou durante a validação. Revise novamente.", 409);
      return NextResponse.json({
        valid: !warning, preflight,
        message: warning
          ? "A consulta de logística confirmou ME2 e o frete deste anúncio. O validador não aprovou (HTTP 400), mas retornou apenas a sugestão 4053 sobre ME1. Se você confirmar, pode tentar criar pausado; o Radar vai conferir o anúncio antes de permitir a ativação."
          : "O Mercado Livre aceitou a pré-validação. Você pode criar o anúncio pausado.",
        ...(warning ? { upstreamValidationStatus: 400 as const } : {}),
        reviewedPrice: data.data.suggestedPrice,
        reviewedProfit: built.real.profit,
        publicationModel: model,
      }, { headers: { "cache-control": "no-store" } });
    }

    const warningFallback = row.status === "ME2_PREVIEW_READY";
    if (row.status !== "VALIDATED" && !warningFallback) return responseError("Faça a pré-validação antes de criar o anúncio.", 409);
    if (warningFallback && parsed.data.acceptMe2PreviewWarning !== true) {
      return responseError("Confirme separadamente a tentativa de criação pausada sem aprovação do validador.", 400);
    }
    const last = row.validation as Validation | null;
    const validatedAt = last ? Date.parse(last.checkedAt) : NaN;
    if (!last || last.hash !== hash || last.model !== model ||
        !Number.isFinite(validatedAt) || Date.now() - validatedAt > 20 * 60 * 1000 ||
        !Array.isArray(last.pictures) || !["explicit_me2", "verified_default"].includes(last.shippingVariant) ||
        (warningFallback
          ? last.preflight !== "ME2_WARNING_ONLY" || last.shippingVariant !== "explicit_me2"
          : last.preflight !== "VALIDATED")) {
      return responseError("Validação desatualizada. Faça a pré-validação novamente.", 409);
    }
    const prepared = await prepare(data.data, session.accessToken, sellerId, user.workspaceId,
      last.pictures, model, last.shippingVariant);
    if (last.shippingVariant === "verified_default" &&
        !parsePublicationShippingModes(prepared.shippingPreview, data.data.logisticType, prepared.body.shipping.free_shipping).sameDefault) {
      return responseError("A modalidade de envio mudou. Confira o anúncio novamente antes de publicar.", 422);
    }
    if (warningFallback) {
      const evidenceIssue = await prepared.confirmWarningLogistic();
      if (evidenceIssue) return responseError("A condição de envio não pôde ser comprovada novamente. Nenhum anúncio foi criado.", 422, [evidenceIssue]);
      const recheck = await mlJson(api + "/items/validate", session.accessToken, "POST", prepared.body);
      if (recheck.response.status !== 204 && !isOnlyDocumentedMe1Warning(recheck.response.status, recheck.payload)) {
        return responseError("O Mercado Livre devolveu uma nova rejeição. Nenhum anúncio foi criado.", 422, safeCauses(recheck.payload));
      }
    }
    const sku = data.data.sku;
    if (sku) await refuseDuplicateSku(session.accessToken, sellerId, sku);
    const updated = await prisma.$transaction(async tx => {
      if (sku && await tx.listingDraft.findFirst({
        where: { id: { not: row.id }, workspaceId: user.workspaceId,
          sku: { equals: sku, mode: "insensitive" }, status: "PUBLISHING" },
        select: { id: true },
      })) throw new PublicationProblem("Outro rascunho com este SKU já está sendo enviado. Verifique seu status.", [], 409);
      return tx.listingDraft.updateMany({
        where: { id: row.id, workspaceId: user.workspaceId, status: row.status, updatedAt: row.updatedAt },
        data: { status: "PUBLISHING" },
      });
    }, { isolationLevel: "Serializable" });
    if (!updated.count) return responseError("O rascunho mudou ou já está sendo enviado. Consulte o estado atual.", 409);
    // No automatic retry after reaching the external API: a timeout may have created an item.
    let response;
    try {
      response = await mlJson("https://api.mercadolibre.com/items", session.accessToken, "POST", prepared.body);
    } catch (error) {
      console.error("[listing-publish] indeterminate external result", error instanceof Error ? error.message : "unknown");
      return NextResponse.json({
        error: "O envio ainda não pôde ser confirmado.",
        publicationUncertain: true,
      }, { status: 502 });
    }
    if (!response.response.ok) {
      if (response.response.status >= 500 || response.response.status === 408) {
        return NextResponse.json({
          error: "O Mercado Livre não confirmou o envio.",
          publicationUncertain: true,
        }, { status: 502 });
      }
      await prisma.listingDraft.updateMany({
        where: { id: row.id, workspaceId: user.workspaceId, status: "PUBLISHING" },
        data: { status: "REVIEW", validation: {}, validatedAt: null },
      });
      return responseError("O Mercado Livre recusou a publicação. Corrija os dados e valide novamente.", 422, safeCauses(response.payload));
    }
    const product = response.payload as {
      id?: string; permalink?: string; status?: string;
      shipping?: { mode?: string; logistic_type?: string; free_shipping?: boolean };
    } | null;
    if (!product?.id || !/^MLB\d+$/.test(product.id)) {
      return NextResponse.json({
        error: "O envio ainda não pôde ser confirmado.",
        publicationUncertain: true,
      }, { status: 502 });
    }
    // Preserve the created ID before any later action, so a retry cannot duplicate it.
    await prisma.listingDraft.updateMany({
      where: { id: row.id, workspaceId: user.workspaceId, status: "PUBLISHING" },
      data: { status: "PUBLISHED", mlItemId: product.id, publishedAt: new Date() },
    });
    const expected = {
      itemId: product.id, sellerId, categoryId: data.data.categoryId, title: data.data.title, model,
      price: data.data.suggestedPrice, quantity: data.data.stock, listingType: data.data.listingType,
      logisticType: data.data.logisticType, freeShipping: prepared.body.shipping.free_shipping, ...(sku ? { sku } : {}),
    };
    const readCreated = () => readNativeListing({ itemId: expected.itemId, accessToken: session.accessToken });
    let observed = await readCreated();
    let checks = checkNativeListing(observed, expected);
    if (checks.owned && !checks.paused) {
      // Protect against the marketplace ignoring status on create. A 2xx from
      // PUT is not proof of being paused; re-read the authoritative item.
      await mlJson(api + "/items/" + product.id, session.accessToken, "PUT", { status: "paused" }).catch(() => null);
      observed = await readCreated();
      checks = checkNativeListing(observed, expected);
    }
    const { paused, shippingVerified, detailsVerified } = checks;
    const descriptionUrl = api + "/items/" + product.id + "/description";
    let descriptionAdded = false;
    if (checks.owned && paused && detailsVerified) {
      await mlJson(descriptionUrl, session.accessToken, "POST", { plain_text: data.data.description }).catch(() => null);
      const desc = await readNativeListing({ itemId: product.id, accessToken: session.accessToken, description: true });
      descriptionAdded = sameDescription(desc, data.data.description);
    }
    const publicationResult = {
      paused, active: checks.active, status: checks.status, descriptionAdded, shippingVerified, detailsVerified, warningFallback,
      differences: [...checks.differences, ...(!shippingVerified ? ["shipping"] : []), ...(!descriptionAdded ? ["description"] : [])],
      permalink: trustedNativeListingPermalink(observed),
      message: !paused
        ? "O Mercado Livre criou o anúncio, mas o Radar não confirmou a pausa. Não reenvie; confira o anúncio."
        : !detailsVerified || !shippingVerified
          ? "Anúncio criado pausado. O Mercado Livre ainda não confirmou os dados da oferta ou do envio; a ativação ficou bloqueada."
          : descriptionAdded
            ? "Anúncio criado e conferido no Mercado Livre. Ele permanece pausado até você ativar."
            : "Anúncio criado pausado. A descrição ficou pendente no Mercado Livre.",
    };
    await prisma.listingDraft.updateMany({
      where: { id: row.id, workspaceId: user.workspaceId, status: "PUBLISHED", mlItemId: product.id },
      data: { validation: { ...last, publicationResult, productExpectation: expected } },
    }).catch((error: unknown) => console.error("[listing-publish] outcome not saved", error));
    return NextResponse.json({ published: true, mlItemId: product.id, ...publicationResult });
  } catch (error) {
    if (error instanceof PublicationProblem) return responseError(error.message, error.status, error.causes);
    if ((error as { code?: string } | null)?.code === "P2034") return responseError("O rascunho ou SKU está sendo usado em outro envio. Consulte o status antes de tentar novamente.", 409);
    console.error("[listing-publish] error", error instanceof Error ? error.message : "unknown");
    return responseError(error instanceof Error ? error.message : "Não foi possível validar o anúncio.", 502);
  }
}
