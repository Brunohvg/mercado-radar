import { recalculateOrder } from "@/lib/recalculate-order";
import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { getMlSession } from "@/lib/mercado-livre";

const schema = z.object({
  mlItemId: z.string().min(3),
  supplier: z.string().trim().max(120).optional().nullable(),
  supplierPrice: z.number().positive(),
  discountPercent: z.number().min(0).max(100).optional(),
});

export async function PATCH(request: Request) {
  try {
    const parsed = schema.safeParse(await request.json());

    if (!parsed.success) {
      return NextResponse.json(
        { error: "Informe custo e desconto válidos." },
        { status: 400 },
      );
    }

    const session = await getMlSession();

    const product = await prisma.mercadoLivreProduct.findFirst({
      where: {
        mlItemId: parsed.data.mlItemId,
        sellerUserId: session.account.mercadoLivreUserId,
      },
    });

    if (!product) {
      return NextResponse.json(
        { error: "Produto não encontrado nesta conta." },
        { status: 404 },
      );
    }

    const discountPercent = parsed.data.discountPercent ?? Number(product.discountPercent);
    const netUnitCost =
      parsed.data.supplierPrice *
      (1 - discountPercent / 100);

    const saved = await prisma.mercadoLivreProduct.update({
      where: { id: product.id },
      data: {
        supplier: parsed.data.supplier === undefined ? undefined : parsed.data.supplier || null,
        supplierPrice: parsed.data.supplierPrice,
        discountPercent: parsed.data.discountPercent,
      },
    });

    // Vendas que usavam o custo do cadastro (sem custo ou com o custo antigo) passam a usar o novo.
    // Custo informado à parte numa venda específica fica como está.
    const previousNet =
      product.supplierPrice == null ? null : Number(product.supplierPrice) * (1 - Number(product.discountPercent) / 100);
    const candidates = await prisma.mercadoLivreOrderItem.findMany({
      where: { mlItemId: product.mlItemId, order: { sellerUserId: session.account.mercadoLivreUserId } },
      select: { id: true, orderId: true, unitCost: true },
    });
    const affectedItems = candidates.filter(
      (item) =>
        item.unitCost == null ||
        (previousNet != null && Math.abs(Number(item.unitCost) - previousNet) < 0.005 && Math.abs(Number(item.unitCost) - netUnitCost) >= 0.005),
    );

    if (affectedItems.length > 0) {
      await prisma.mercadoLivreOrderItem.updateMany({
        where: { id: { in: affectedItems.map((item) => item.id) } },
        data: { unitCost: netUnitCost },
      });

      const orderIds = [...new Set(affectedItems.map((item) => item.orderId))];
      for (const orderId of orderIds) {
        await recalculateOrder(orderId, session.account.workspaceId, session.account.mercadoLivreUserId);
      }
    }

    return NextResponse.json({
      ok: true,
      mlItemId: product.mlItemId,
      supplier: saved.supplier,
      supplierPrice: parsed.data.supplierPrice,
      discountPercent: Number(saved.discountPercent),
      netUnitCost,
      ordersRecalculated: new Set(
        affectedItems.map((item) => item.orderId),
      ).size,
    });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Falha ao salvar custo do produto.",
      },
      { status: 500 },
    );
  }
}
