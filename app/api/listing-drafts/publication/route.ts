import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireUser } from "@/lib/workspace-auth";
import { getMlSession, getListingPriceQuote, getShippingQuote } from "@/lib/mercado-livre";
import { getWorkspaceSettings } from "@/lib/workspace-settings";
import { getPublicOrigin } from "@/lib/public-url";
import { loadSellerShippingProfile } from "@/lib/ml-seller-shipping";
import { analyzeProfitability } from "@/lib/profitability";
import { buildPublicationBody, type PublicationModel } from "@/lib/ml-publication-model";
import { loadSellerPublicationCapabilities } from "@/lib/ml-publication-capabilities";
import { normalizeSellerPackage, sellerPackageAttributes } from "@/lib/ml-physical-measures";
import { isMe1Conflict, isPublicationRequiredAttribute, parsePublicationShippingModes,
  type PublicationShippingVariant, type ShippingCause } from "@/lib/ml-publication-shipping";

export const dynamic = "force-dynamic";
const IMAGE_ROOT = process.env.RADAR_UPLOAD_DIR || "/app/uploads";
const schema = z.object({
  id: z.string().cuid(),
  action: z.enum(["validate", "publish"]),
  confirmed: z.boolean().optional(),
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
  sku: z.string().optional(), attributes: z.record(z.string(), z.string()).default({}),
  imageUrls: z.array(z.string()).min(1).max(12),
  stock: z.number().int().positive(), costPerUnit: z.number().positive(),
  kitQuantity: z.number().int().min(1), discountPercent: z.number().min(0).max(95),
  operatingCost: z.number().nonnegative(), suggestedPrice: z.number().positive(),
  profit: z.number().positive(), listingType: z.enum(["CLASSIC", "PREMIUM"]),
  logisticType: z.enum(["drop_off", "cross_docking", "xd_drop_off", "fulfillment", "self_service"]),
  freeShipping: z.boolean(), weightGrams: z.number().int().positive(),
  heightCm: z.number().positive(), widthCm: z.number().positive(), lengthCm: z.number().positive(),
});
type Listing = z.infer<typeof itemData>;
type Picture = { id: string } | { source: string };
type Validation = { hash: string; pictures: Picture[]; checkedAt: string; shippingVariant: PublicationShippingVariant };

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
function safeCauses(payload: unknown): ShippingCause[] {
  const p = payload as { cause?: Array<{ code?: string; message?: string; type?: string }>; error?: string; message?: string } | null;
  const causes = Array.isArray(p?.cause) ? p.cause : [];
  if (!causes.length) {
    if (typeof p?.message !== "string") return [];
    return [{ code: String(p.error ?? "").slice(0, 90), message: p.message.slice(0, 300) }];
  }
  return causes.slice(0, 12).filter(x => x && typeof x === "object").map(x => ({
    code: String(x.code ?? "").slice(0, 90),
    message: String(x.message ?? "").slice(0, 300),
    ...(x.type === "error" || x.type === "warning" ? { type: x.type } : {}),
  }));
}
async function previewPublicationShipping(
  data: Listing, token: string, sellerId: string,
  prepared: { body: ReturnType<typeof buildPublicationBody>; shippingDomain: string | null },
) {
  try {
    const response = await fetch("https://api.mercadolibre.com/users/" + encodeURIComponent(sellerId) + "/shipping_modes", {
      method: "POST",
      headers: { Authorization: "Bearer " + token, "Content-Type": "application/json",
        "x-multichannel": "true", "X-Format-New": "true" },
      body: JSON.stringify({
        site_id: "MLB", seller_id: Number(sellerId), title: data.title,
        item_price: data.suggestedPrice, item_currency: "BRL", category_id: data.categoryId,
        catalog: {
          ...(prepared.shippingDomain ? { domain_id: prepared.shippingDomain } : {}),
          attributes: prepared.body.attributes,
        },
        sale_terms: [], listing_type_id: prepared.body.listing_type_id, buying_mode: "buy_it_now",
        condition: "new", channels: [{ id: "marketplace" }], new_format: true, verbose: true,
      }),
      cache: "no-store", signal: AbortSignal.timeout(10000),
    });
    if (!response.ok) return parsePublicationShippingModes(null, data.logisticType, prepared.body.shipping.free_shipping);
    return parsePublicationShippingModes(await response.json(), data.logisticType, prepared.body.shipping.free_shipping);
  } catch {
    return parsePublicationShippingModes(null, data.logisticType, prepared.body.shipping.free_shipping);
  }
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
  const required = (attrs.payload as Array<{ id?: string; name?: string; tags?: { required?: boolean; new_required?: boolean } }>)
    .filter(a => isPublicationRequiredAttribute(data.categoryId, a));
  const parcel = normalizeSellerPackage(data);
  // Only the confirmed shipping parcel is authoritative. Ignore stale
  // measures copied from another listing in editable category attributes.
  const attributes: Record<string, string> = { ...data.attributes, ...sellerPackageAttributes(parcel) };
  if (data.brand && !attributes.BRAND) attributes.BRAND = data.brand;
  // Block obviously incorrect values (e.g. R$ 29,90 entered as Marca).
  const brand = attributes.BRAND?.trim();
  if (brand && (/^(?:r\\$\\s*)?\\d+[\\d.,]*$/i.test(brand) ||
      /^(?:confirmedBrand|nao informado|não informado|sem marca)$/i.test(brand))) {
    throw new Error("Marca inválida: informe o fabricante real, não preço nem placeholder da IA.");
  }
  if (data.barcode && !attributes.GTIN && !attributes.EAN) attributes.GTIN = data.barcode;
  const missing = required.filter(a => a.id && !attributes[a.id]?.trim());
  if (missing.length) throw new Error("Ficha técnica incompleta: " + missing.slice(0, 8).map(a => a.name || a.id).join(", "));
  const shippingProfile = await loadSellerShippingProfile(token, sellerId);
  if (!shippingProfile.choices.some(x => x.type === data.logisticType)) {
    throw new Error(
      "A modalidade logística informada não foi confirmada nos dados deste vendedor. " +
      shippingProfile.notice,
    );
  }
  const effectiveFreeShipping = data.suggestedPrice >= 79 ? true : data.freeShipping;
  const settings = await getWorkspaceSettings(workspaceId);
  if (settings.taxPercent == null) throw new Error("Configure o imposto em Metas e configurações.");
  const [fee, shipping] = await Promise.all([
    getListingPriceQuote({
      accessToken: token, price: data.suggestedPrice, categoryId: data.categoryId,
      listingType: data.listingType, logisticType: data.logisticType, shippingMode: "me2",
    }),
    getShippingQuote({
      accessToken: token, userId: sellerId, price: data.suggestedPrice,
      listingType: data.listingType, ...parcel,
      logisticType: data.logisticType, shippingMode: "me2", freeShipping: effectiveFreeShipping,
    }),
  ]);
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
  if (Math.abs(real.profit - data.profit) > 0.5) {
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
  return { body, real, shippingDomain: category?.domain_id ?? settingsOfCategory.catalog_domain ?? null };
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
  if (row.mlItemId || row.status === "PUBLISHING" || row.status === "PUBLISHED") {
    return responseError("O anúncio já foi enviado ou está em processamento. Confira antes de tentar novamente.", 409);
  }
  const data = itemData.safeParse(row.content);
  if (!data.success) return responseError("O rascunho está incompleto. Salve os campos, foto, preço e ficha técnica.", 422);
  const session = await getMlSession();
  if (session.account.workspaceId !== user.workspaceId) return responseError("Conta Mercado Livre incompatível.", 403);
  const sellerId = session.account.mercadoLivreUserId;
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
      let validation = await mlJson("https://api.mercadolibre.com/items/validate", session.accessToken, "POST", built.body);
      let shippingVariant: PublicationShippingVariant = "explicit_me2";
      if (!validation.response.ok) {
        const causes = safeCauses(validation.payload);
        if ([400, 422].includes(validation.response.status) && causes.some(isMe1Conflict)) {
          const preview = await previewPublicationShipping(data.data, session.accessToken, sellerId, built);
          // No retry for additional blocking/unknown causes, and never choose
          // ME1, change who pays, or override the warehouse selected by the seller.
          if (preview.sameDefault && causes.every(c => isMe1Conflict(c) || c.type === "warning")) {
            const { mode: _mode, ...shipping } = built.body.shipping;
            validation = await mlJson("https://api.mercadolibre.com/items/validate", session.accessToken,
              "POST", { ...built.body, shipping });
            shippingVariant = "verified_default";
          }
          if (!validation.response.ok) {
            const reason = !preview.available
              ? "O Mercado Livre não confirmou as opções de envio para este produto. Nenhuma logística foi alterada."
              : !preview.me2Types.includes(data.data.logisticType)
                ? "A modalidade escolhida não está disponível para este produto nesta conta. O rascunho foi mantido."
                : "O Mercado Livre indicou essa modalidade na consulta, mas a validação do anúncio ainda a recusou. O rascunho foi mantido.";
            return responseError("O Mercado Livre não autorizou o envio deste anúncio.", 422,
              [{ code: "RADAR_SHIPPING_NOT_VALIDATED", message: reason }, ...safeCauses(validation.payload)]);
          }
        } else {
          return responseError("O Mercado Livre pediu ajustes antes de publicar.", 422, causes);
        }
      }
      const result: Validation = { hash, pictures: built.body.pictures, checkedAt: new Date().toISOString(), shippingVariant };
      const updated = await prisma.listingDraft.updateMany({
        where: { id: row.id, workspaceId: user.workspaceId, updatedAt: row.updatedAt, status: { in: ["DRAFT", "REVIEW", "VALIDATED"] } },
        data: { validation: result, validatedAt: new Date(), status: "VALIDATED" },
      });
      if (!updated.count) return responseError("O rascunho mudou durante a validação. Revise novamente.", 409);
      return NextResponse.json({
        valid: true,
        message: "O Mercado Livre aceitou a pré-validação. Você pode criar o anúncio pausado quando habilitar a publicação.",
        reviewedPrice: data.data.suggestedPrice,
        reviewedProfit: built.real.profit,
        publicationModel: model,
      });
    }

    if (row.status !== "VALIDATED") return responseError("Valide este rascunho no Mercado Livre antes de publicar.", 409);
    const last = row.validation as Validation | null;
    if (!last || last.hash !== hash || !last.checkedAt ||
        Date.now() - Date.parse(last.checkedAt) > 20 * 60 * 1000 ||
        !Array.isArray(last.pictures) || !["explicit_me2", "verified_default"].includes(last.shippingVariant)) {
      return responseError("Validação desatualizada. Faça a pré-validação novamente.", 409);
    }
    const prepared = await prepare(data.data, session.accessToken, sellerId, user.workspaceId,
      last.pictures, model, last.shippingVariant);
    if (last.shippingVariant === "verified_default" &&
        !(await previewPublicationShipping(data.data, session.accessToken, sellerId, prepared)).sameDefault) {
      return responseError("A modalidade de envio mudou. Confira o anúncio novamente antes de publicar.", 422);
    }
    const updated = await prisma.listingDraft.updateMany({
      where: { id: row.id, workspaceId: user.workspaceId, status: "VALIDATED", updatedAt: row.updatedAt },
      data: { status: "PUBLISHING" },
    });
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
    let paused = product.status === "paused";
    if (!paused) {
      try {
        const pauseResult = await mlJson("https://api.mercadolibre.com/items/" + product.id,
          session.accessToken, "PUT", { status: "paused" });
        paused = pauseResult.response.ok;
      } catch { paused = false; }
    }
    // Description API failure does not retry the item POST, avoiding duplicates.
    let descriptionAdded = false;
    try {
      const desc = await mlJson("https://api.mercadolibre.com/items/" + product.id + "/description",
        session.accessToken, "POST", { plain_text: data.data.description });
      descriptionAdded = desc.response.ok;
    } catch { /* Leave item paused; user can fix description in seller center. */ }
    const shippingVerified = last.shippingVariant === "explicit_me2" ||
      (product.shipping?.mode === "me2" && product.shipping?.logistic_type === data.data.logisticType &&
        product.shipping?.free_shipping === prepared.body.shipping.free_shipping);
    const publicationResult = {
      paused,
      descriptionAdded,
      shippingVerified,
      permalink: product.permalink ?? null,
      message: !paused
        ? "Anúncio criado. A pausa não foi confirmada. Confira o status no Mercado Livre."
        : !shippingVerified
          ? "Anúncio criado pausado. Confira no Mercado Livre se a modalidade e quem paga o frete ficaram corretos antes de ativar."
          : descriptionAdded
            ? "Anúncio criado pausado. Revise antes de ativar."
            : "Anúncio criado pausado. A descrição ficou pendente no Mercado Livre.",
    };
    await prisma.listingDraft.updateMany({
      where: { id: row.id, workspaceId: user.workspaceId, status: "PUBLISHED", mlItemId: product.id },
      data: { validation: { ...last, publicationResult } },
    }).catch((error: unknown) => console.error("[listing-publish] outcome not saved", error));
    return NextResponse.json({ published: true, mlItemId: product.id, ...publicationResult });
  } catch (error) {
    console.error("[listing-publish] error", error instanceof Error ? error.message : "unknown");
    return responseError(error instanceof Error ? error.message : "Não foi possível validar o anúncio.", 502);
  }
}
