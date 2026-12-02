import { NextResponse } from "next/server";
import { z } from "zod";
import { getListingPriceQuote, getMlSession, getShippingQuote } from "@/lib/mercado-livre";
import { getWorkspaceSettings } from "@/lib/workspace-settings";
import { analyzeProfitability } from "@/lib/profitability";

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
    // Acima de R$ 79 o frete grátis é obrigatório no Mercado Livre: a publicação faz o mesmo.
    const freeShipping = input.price >= 79 ? true : input.freeShipping;
    const [fee, shipping] = await Promise.all([
      getListingPriceQuote({
        accessToken: session.accessToken, price: input.price, categoryId: input.categoryId,
        listingType: input.listingType, logisticType: input.logisticType, shippingMode: "me2",
      }),
      getShippingQuote({
        accessToken: session.accessToken, userId: session.account.mercadoLivreUserId, price: input.price,
        listingType: input.listingType, weightGrams: input.weightGrams, heightCm: input.heightCm,
        widthCm: input.widthCm, lengthCm: input.lengthCm, logisticType: input.logisticType,
        shippingMode: "me2", freeShipping,
      }),
    ]);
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
        saleFee: fee.saleFeeAmount,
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
