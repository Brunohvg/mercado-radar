import { NextResponse } from "next/server";
import { z } from "zod";
import { getMlSession } from "@/lib/mercado-livre";
import { quoteMarketplaceListing } from "@/lib/ml-listing-cost-quote";
import { getWorkspaceSettings } from "@/lib/workspace-settings";
import { analyzeProfitability } from "@/lib/profitability";
import { normalizeSellerPackage, sellerPackageAttributes } from "@/lib/ml-physical-measures";
import { effectiveMarketplaceFreight, marketplaceFreightPolicy } from "@/lib/ml-publication-shipping";
import { readMarketplaceShippingModes } from "@/lib/ml-listing-shipping-policy";

export const dynamic = "force-dynamic";

const schema = z.object({
  price: z.number().positive().max(1_000_000),
  title: z.string().trim().min(2).max(180),
  cost: z.number().positive(),
  discountPercent: z.number().min(0).max(95).default(0),
  kitQuantity: z.number().int().min(1).max(1000).default(1),
  operatingCost: z.number().min(0).default(0),
  categoryId: z.string().regex(/^MLB\d{3,12}$/),
  listingType: z.enum(["CLASSIC", "PREMIUM"]),
  logisticType: z.enum(["drop_off", "cross_docking", "xd_drop_off", "fulfillment", "self_service"]),
  freeShipping: z.boolean(),
  attributes: z.record(z.string().max(100), z.string().max(500)).default({}),
  weightGrams: z.number().int().positive().max(100000),
  heightCm: z.number().positive().max(300),
  widthCm: z.number().positive().max(300),
  lengthCm: z.number().positive().max(300),
});

// Só leitura: lucro de um preço escolhido pelo vendedor, com a mesma conta que a publicação
// refaz antes de enviar (tarifa e frete reais da conta, imposto das configurações).
export async function POST(request: Request) {
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Preencha custo, categoria, medidas e preço." }, { status: 400 });
  const input = parsed.data;
  try {
    const session = await getMlSession();
    const settings = await getWorkspaceSettings(session.account.workspaceId);
    if (settings.taxPercent == null)
      return NextResponse.json({ error: "Informe seu imposto em Configurações para o Radar calcular o lucro.", needsTax: true }, { status: 422 });
    const parcel = normalizeSellerPackage(input);
    const sellerId = session.account.mercadoLivreUserId;
    const token = session.accessToken;
    const shippingPreview = await readMarketplaceShippingModes({
      token, sellerId, title: input.title, price: input.price, categoryId: input.categoryId, listingType: input.listingType,
      attributes: { ...input.attributes, ...sellerPackageAttributes(parcel) },
    });
    const freightPolicy = marketplaceFreightPolicy(shippingPreview, input.logisticType);
    const freeShipping = effectiveMarketplaceFreight(freightPolicy, input.freeShipping);
    const { fee, shipping, quotedAt } = await quoteMarketplaceListing({
      ...input, ...parcel, accessToken: token, userId: sellerId, shippingMode: "me2", freeShipping,
    });
    const analysis = analyzeProfitability({
      productName: input.title, supplierPrice: input.cost, discountPercent: input.discountPercent,
      kitQuantity: input.kitQuantity, salePrice: input.price, listingType: input.listingType,
      commissionPercent: fee.commissionPercent, fixedFee: fee.fixedFee, quotedSaleFeeAmount: fee.saleFeeAmount,
      shippingCost: shipping.shippingCost, taxPercent: Number(settings.taxPercent), operatingCost: input.operatingCost,
      targetMarginPercent: Number(settings.targetMarginPercent), targetRoiPercent: Number(settings.targetRoiPercent),
    });
    return NextResponse.json(
      {
        price: input.price,
        freeShipping,
        freightPolicy,
        saleFee: fee.saleFeeAmount,
        fixedFee: fee.fixedFee,
        marketplaceNet: Math.round((input.price - fee.saleFeeAmount - shipping.shippingCost) * 100) / 100,
        quotedAt,
        commissionPercent: Math.round(fee.commissionPercent * 100) / 100,
        shippingCost: shipping.shippingCost,
        taxAmount: analysis.taxAmount,
        productCost: Math.round(input.cost * (1 - input.discountPercent / 100) * input.kitQuantity * 100) / 100,
        operatingCost: input.operatingCost,
        profit: analysis.profit,
        marginPercent: analysis.marginPercent,
        targetMarginPercent: Number(settings.targetMarginPercent),
      },
      { headers: { "cache-control": "no-store" } },
    );
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Não consegui cotar tarifa e frete agora." }, { status: 502 });
  }
}
