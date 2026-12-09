import { apiSold } from "@/lib/competitor-sales-velocity";
import { hasRefund, allocateCents } from "@/lib/sales-economics";
import { recalculateOrder } from "@/lib/recalculate-order";
import { prisma } from "@/lib/prisma";
import { recordOwnListings } from "@/lib/market-intel";
import { collectSellerCatalog, confirmedPrice, confirmedSellerListing, nonnegativeInt } from "@/lib/ml-catalog-sync-quality";
import {
  getItemsBulk,
  getItemsCurrentPrices,
  getItemsVisitTotals,
  getMlSession,
  getMlSessionForAccount,
  getOrderShipment,
  getShipmentCosts,
  getShipmentOrderIds,
  getSellerItemIds,
  getSellerOrders,
} from "@/lib/mercado-livre";

const toNumber = (value: unknown) => {
  const parsed = Number(value ?? 0);
  return Number.isFinite(parsed) ? parsed : 0;
};

function toDate(value: unknown) {
  if (typeof value !== "string" || !value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

/**
 * Só marca encerrado com status/substatus oficial do mesmo vendedor.
 * Ausência, restrição ou erro no multiget preserva o último estado conhecido.
 */
async function reconcileUnlisted(accessToken: string, sellerUserId: string, listedIds: string[]) {
  const stale = await prisma.mercadoLivreProduct.findMany({
    where: { sellerUserId, status: { not: "closed" }, mlItemId: { notIn: listedIds } },
    select: { mlItemId: true },
  });
  let removed = 0;
  let statusUnverified = 0;
  for (let i = 0; i < stale.length; i += 50) {
    const chunk = stale.slice(i, i + 50).map((s) => s.mlItemId);
    const details = await getItemsBulk({ accessToken, itemIds: chunk }).catch(() => []);
    const found = new Map(details.map((d) => [d.id, d]));
    for (const id of chunk) {
      const listing = confirmedSellerListing(found.get(id), sellerUserId);
      if (!listing) {
        statusUnverified += 1;
        continue;
      }
      await prisma.mercadoLivreProduct.update({
        where: { mlItemId: id, sellerUserId },
        data: {
          status: listing.status,
          availableQuantity: listing.stock ?? undefined,
          lastSyncedAt: new Date(),
        },
      });
      if (listing.status === "closed") removed += 1;
    }
  }
  return { removed, statusUnverified };
}

export async function syncMercadoLivreProducts(accountId?: string) {
  const session = accountId ? await getMlSessionForAccount(accountId) : await getMlSession();
  const sellerUserId = session.account.mercadoLivreUserId;
  const syncRun = await prisma.syncRun.create({
    data: {
      workspaceId: session.account.workspaceId,
      kind: "ML_PRODUCTS",
      status: "RUNNING",
      metadata: { sellerUserId },
    },
  });
  let itemsRead = 0;
  let itemsSaved = 0;
  let total: number | null = null;

  try {
    const { ids, total: expected, complete } = await collectSellerCatalog(async (offset) => {
      const page = await getSellerItemIds({ accessToken: session.accessToken, userId: sellerUserId, limit: 50, offset });
      if (page.seller_id != null && String(page.seller_id) !== sellerUserId) {
        throw new Error("O Mercado Livre não confirmou o vendedor desta página.");
      }
      return page;
    });

    itemsRead = ids.length;
    total = expected;
    let detailsUnavailable = 0;
    let stockUnavailable = 0;
    let pricesUnavailable = 0;
    let visitsUnavailable = 0;
    for (let index = 0; index < ids.length; index += 50) {
      const batchIds = ids.slice(index, index + 50);
      const [details, prices, visits] = await Promise.all([
        getItemsBulk({ accessToken: session.accessToken, itemIds: batchIds }),
        getItemsCurrentPrices({ accessToken: session.accessToken, itemIds: batchIds }),
        getItemsVisitTotals({ accessToken: session.accessToken, itemIds: batchIds }).catch(() => ({} as Record<string, number>)),
      ]);
      const byId = new Map(details.map((item) => [item.id, item]));
      const confirmed = batchIds.flatMap((id) => {
        const item = byId.get(id);
        const listing = confirmedSellerListing(item, sellerUserId);
        if (!item || !listing) return [];
        return [{ item, listing, price: confirmedPrice(prices[id]), visitsTotal: nonnegativeInt(visits[id]) }];
      });
      detailsUnavailable += batchIds.length - confirmed.length;

      for (const { item, listing, price, visitsTotal } of confirmed) {
        if (listing.status !== "closed") {
          if (listing.stock === null) stockUnavailable += 1;
          if (price === null) pricesUnavailable += 1;
          if (visitsTotal === null) visitsUnavailable += 1;
        }
        // On a brand new row, do not present an invented stock of zero.
        // Wait for a confirmed quantity; existing item keeps its prior stock.
        if (listing.stock === null) {
          const result = await prisma.mercadoLivreProduct.updateMany({
            where: { mlItemId: item.id, sellerUserId },
            data: {
              status: listing.status, currentPrice: price ?? undefined,
              visitsTotal: visitsTotal ?? undefined, soldQuantity: apiSold(item.raw) ?? undefined,
            },
          });
          itemsSaved += result.count;
          continue;
        }
        const data = {
          sellerUserId,
          title: item.title,
          sku: item.sellerSku,
          categoryId: item.categoryId,
          status: listing.status,
          listingTypeId: item.listingTypeId,
          catalogProductId: item.catalogProductId,
          userProductId: item.userProductId,
          listingCreatedAt: item.dateCreated ? new Date(item.dateCreated) : null,
          currentPrice: price ?? undefined,
          availableQuantity: listing.stock,
          soldQuantity: apiSold(item.raw) ?? undefined,
          visitsTotal: visitsTotal ?? undefined,
          permalink: item.permalink,
          thumbnail: item.thumbnail,
          freeShipping: item.freeShipping,
          raw: item.raw as object,
          lastSyncedAt: new Date(),
        };
        await prisma.mercadoLivreProduct.upsert({ where: { mlItemId: item.id }, update: data, create: { ...data, mlItemId: item.id } });
        itemsSaved += 1;
      }
      // Série oficial: indisponibilidade não vira zero nem preço confirmado.
      await recordOwnListings(
        session.account.workspaceId,
        confirmed.map(({ item, price, visitsTotal }) => ({
          id: item.id,
          title: item.title,
          price,
          soldQuantity: apiSold(item.raw),
          visitsTotal,
          dateCreated: item.dateCreated,
          permalink: item.permalink,
          thumbnail: item.thumbnail,
          categoryId: item.categoryId,
          catalogProductId: item.catalogProductId,
          sellerId: item.sellerId,
          freeShipping: item.freeShipping,
          fulfillment: item.logisticType === "fulfillment",
        })),
      ).catch((error) => console.warn("[market-intel] falha ao registrar leitura oficial", error));
    }

    const { removed, statusUnverified } = complete
      ? await reconcileUnlisted(session.accessToken, sellerUserId, ids)
      : { removed: 0, statusUnverified: 0 };
    const truncated = !complete;
    const partial = truncated || detailsUnavailable > 0 || stockUnavailable > 0 || pricesUnavailable > 0 || statusUnverified > 0;
    const metadata = {
      sellerUserId, total, truncated, removed, detailsUnavailable, stockUnavailable,
      pricesUnavailable, visitsUnavailable, statusUnverified,
    };
    await prisma.syncRun.update({
      where: { id: syncRun.id },
      data: { status: partial ? "PARTIAL" : "SUCCESS", finishedAt: new Date(), itemsRead, itemsSaved, metadata },
    });
    return { itemsRead, itemsSaved, total, truncated, removed, partial, detailsUnavailable, stockUnavailable, pricesUnavailable, visitsUnavailable, statusUnverified };
  } catch (error) {
    await prisma.syncRun.update({
      where: { id: syncRun.id },
      data: {
        status: "ERROR", finishedAt: new Date(), itemsRead, itemsSaved, metadata: { sellerUserId, total },
        error: error instanceof Error ? error.message : "Unknown sync error",
      },
    });
    throw error;
  }
}

const MAX_ORDERS_PER_SYNC = 5000;

export async function syncMercadoLivreOrders(days = 30, accountId?: string) {
  const session = accountId ? await getMlSessionForAccount(accountId) : await getMlSession();
  const sellerUserId = session.account.mercadoLivreUserId;
  const syncRun = await prisma.syncRun.create({
    data: {
      workspaceId: session.account.workspaceId,
      kind: "ML_ORDERS",
      status: "RUNNING",
      metadata: { days },
    },
  });

  try {
    const orders: Array<Record<string, any>> = [];
    let offset = 0;
    let total = 0;

    do {
      const page = await getSellerOrders({
        accessToken: session.accessToken,
        userId: sellerUserId,
        days,
        limit: 50,
        offset,
      });

      const results = page.results ?? [];
      orders.push(...results);
      total = Number(page.paging?.total ?? orders.length);
      offset += results.length;

      if (results.length === 0 || orders.length >= MAX_ORDERS_PER_SYNC) break;
    } while (offset < total);

    // Pedido que não mudou desde a última leitura e já tem frete apurado não precisa
    // de mais 3 consultas (envio, custo e itens do envio): reaproveita o que já foi lido.
    const known = new Map(
      (await prisma.mercadoLivreOrder.findMany({
        where: { sellerUserId, mlOrderId: { in: orders.map((o) => String(o.id ?? "")) } },
        select: { mlOrderId: true, shippingId: true, shippingCost: true, raw: true },
      })).map((o) => [o.mlOrderId, o]),
    );

    let saved = 0;
    const shipmentQuotes = new Map<string, Promise<{ cost: number | null; orderIds: string[] | null }>>();
    const sharedShipments = new Map<string, { cost: number; orderIds: string[] }>();

    for (const raw of orders) {
      const mlOrderId = String(raw.id ?? "");
      if (!mlOrderId) continue;

      const paymentRows = Array.isArray(raw.payments) ? raw.payments : [];
      const orderMarketplaceFee =
        raw.marketplace_fee == null ? null : toNumber(raw.marketplace_fee);
      const paymentMarketplaceFee = paymentRows.length && paymentRows.every((p: Record<string, any>) => p.marketplace_fee != null)
        ? paymentRows.reduce(
            (sum: number, payment: Record<string, any>) =>
              sum + toNumber(payment.marketplace_fee),
            0,
          )
        : null;
      const marketplaceFeeTotal =
        orderMarketplaceFee != null
          ? orderMarketplaceFee
          : paymentMarketplaceFee != null
            ? paymentMarketplaceFee
            : null;

      const dateCreated = toDate(raw.date_created) ?? new Date();
      const dateClosed = toDate(raw.date_closed);
      const totalAmount = toNumber(raw.total_amount);
      const paidAmount =
        paymentRows.reduce(
          (sum: number, payment: Record<string, any>) =>
            sum + toNumber(payment.total_paid_amount ?? payment.transaction_amount),
          0,
        ) || totalAmount;

      let resolvedShipmentId =
        raw.shipping?.id == null ? null : String(raw.shipping.id);

      const previous = known.get(mlOrderId);
      const previousUpdated = (previous?.raw as { last_updated?: unknown } | null)?.last_updated;
      const unchanged =
        previous != null &&
        previous.shippingCost != null &&
        raw.last_updated != null &&
        previousUpdated === raw.last_updated;

      const orderShipment = unchanged
        ? null
        : await getOrderShipment({
            accessToken: session.accessToken,
            orderId: mlOrderId,
          }).catch(() => null);
      if (unchanged) resolvedShipmentId = resolvedShipmentId ?? previous.shippingId;

      if (orderShipment) {
        resolvedShipmentId =
          resolvedShipmentId ?? orderShipment.shipmentId;
      }

      const order = await prisma.mercadoLivreOrder.upsert({
        where: { mlOrderId },
        update: {
          sellerUserId,
          refundDetected: hasRefund(raw),
          status: String(raw.status ?? "unknown"),
          dateCreated,
          dateClosed,
          currencyId: String(raw.currency_id ?? "BRL"),
          totalAmount,
          paidAmount,
          marketplaceFeeTotal,
          shippingId: resolvedShipmentId,
          buyerNickname:
            typeof raw.buyer?.nickname === "string" ? raw.buyer.nickname : null,
          raw,
          lastSyncedAt: new Date(),
        },
        create: {
          mlOrderId,
          sellerUserId,
          refundDetected: hasRefund(raw),
          status: String(raw.status ?? "unknown"),
          dateCreated,
          dateClosed,
          currencyId: String(raw.currency_id ?? "BRL"),
          totalAmount,
          paidAmount,
          marketplaceFeeTotal,
          shippingId: resolvedShipmentId,
          buyerNickname:
            typeof raw.buyer?.nickname === "string" ? raw.buyer.nickname : null,
          raw,
          lastSyncedAt: new Date(),
        },
      });

      const orderItems = Array.isArray(raw.order_items) ? raw.order_items : [];

      for (let itemIndex = 0; itemIndex < orderItems.length; itemIndex += 1) {
        const row = orderItems[itemIndex] as Record<string, any>;
        const item = (row.item ?? {}) as Record<string, any>;
        const mlItemId = String(item.id ?? "");
        if (!mlItemId) continue;

        const variationId =
          item.variation_id == null ? null : String(item.variation_id);
        const externalKey = [
          mlOrderId,
          mlItemId,
          variationId ?? "base",
          String(itemIndex),
        ].join(":");
        const sku =
          typeof item.seller_sku === "string"
            ? item.seller_sku
            : typeof item.seller_custom_field === "string"
              ? item.seller_custom_field
              : null;

        let unitCost: number | null = null;

        const mlProductCost = await prisma.mercadoLivreProduct.findUnique({
          where: { mlItemId },
          select: {
            supplierPrice: true,
            discountPercent: true,
          },
        });

        if (mlProductCost?.supplierPrice != null) {
          unitCost =
            Number(mlProductCost.supplierPrice) *
            (1 - Number(mlProductCost.discountPercent) / 100);
        } else if (sku) {
          const localProduct = await prisma.product.findUnique({
            where: { workspaceId_sku: { workspaceId: session.account.workspaceId, sku } },
            select: {
              supplierPrice: true,
              discountPercent: true,
            },
          });

          if (localProduct) {
            unitCost =
              Number(localProduct.supplierPrice) *
              (1 - Number(localProduct.discountPercent) / 100);
          }
        }

        await prisma.mercadoLivreOrderItem.upsert({
          where: { externalKey },
          update: {
            orderId: order.id,
            mlItemId,
            variationId,
            title: String(item.title ?? mlItemId),
            sku,
            quantity: Math.max(1, toNumber(row.quantity)),
            unitPrice: toNumber(row.unit_price),
            saleFee:
              row.sale_fee == null ? null : toNumber(row.sale_fee),
            listingTypeId:
              typeof row.listing_type_id === "string"
                ? row.listing_type_id
                : null,

          },
          create: {
            externalKey,
            orderId: order.id,
            mlItemId,
            variationId,
            title: String(item.title ?? mlItemId),
            sku,
            quantity: Math.max(1, toNumber(row.quantity)),
            unitPrice: toNumber(row.unit_price),
            saleFee:
              row.sale_fee == null ? null : toNumber(row.sale_fee),
            listingTypeId:
              typeof row.listing_type_id === "string"
                ? row.listing_type_id
                : null,
            unitCost,
          },
        });
        if (unitCost != null) await prisma.mercadoLivreOrderItem.updateMany({ where: { externalKey, unitCost: null }, data: { unitCost } });
      }

      if (Array.isArray(raw.order_items)) {
        const currentKeys = orderItems.map((row: Record<string, any>, index: number) => [mlOrderId, String(row.item?.id ?? ""), row.item?.variation_id == null ? "base" : String(row.item.variation_id), String(index)].join(":"));
        await prisma.mercadoLivreOrderItem.deleteMany({ where: { orderId: order.id, externalKey: { notIn: currentKeys } } });
      }
      const persistedItems = await prisma.mercadoLivreOrderItem.findMany({
        where: { orderId: order.id },
        select: {
          id: true,
          mlItemId: true,
          quantity: true,
          unitPrice: true,
          unitCost: true,
          saleFee: true,
        },
      });

      const missingProductCost = persistedItems.some(
        (item) => item.unitCost == null,
      );

      let realizedShippingCost: number | null = unchanged ? Number(previous.shippingCost) : null;
      if (order.shippingId && !unchanged) {
        let quote = shipmentQuotes.get(order.shippingId);
        if (!quote) {
          quote = Promise.all([
            getShipmentCosts({ accessToken: session.accessToken, shipmentId: order.shippingId }).then((q) => q.sellerCost).catch(() => null),
            getShipmentOrderIds({ accessToken: session.accessToken, shipmentId: order.shippingId, sellerUserId }).catch(() => null),
          ]).then(([cost, orderIds]) => ({ cost, orderIds }));
          shipmentQuotes.set(order.shippingId, quote);
        }
        const shipping = await quote;
        if (shipping.orderIds?.length === 1 && shipping.orderIds[0] === mlOrderId) {
          realizedShippingCost = shipping.cost;
        } else if (shipping.orderIds && shipping.orderIds.length > 1 && shipping.cost != null) {
          sharedShipments.set(order.shippingId, { cost: shipping.cost, orderIds: shipping.orderIds });
        }
        // Unknown members of a shipment cannot safely be charged its full cost.
      }

      const itemFeeTotal = persistedItems.reduce(
        (sum, item) =>
          sum + Number(item.saleFee ?? 0) * Math.max(item.quantity, 1),
        0,
      );
      const realizedFee =
        marketplaceFeeTotal != null
          ? marketplaceFeeTotal
          : persistedItems.length > 0 && persistedItems.every((item) => item.saleFee != null)
            ? itemFeeTotal
            : null;

      await prisma.mercadoLivreOrder.update({
        where: { id: order.id },
        data: { shippingCost: realizedShippingCost, marketplaceFeeTotal: realizedFee },
      });
      await recalculateOrder(order.id, session.account.workspaceId, sellerUserId);
      await prisma.mercadoLivreNotification.updateMany({ where: { userId: sellerUserId, resource: `/orders/${mlOrderId}`, topic: "orders_v2", status: "PENDING", createdAt: { lte: syncRun.startedAt } }, data: { status: "PROCESSED", processedAt: new Date() } });

      saved += 1;
    }

    // Lidos do mais novo para o mais antigo: se o limite cortou a leitura, a janela
    // completa vai de agora até o pedido mais antigo lido (dias inteiros).
    const truncated = orders.length < total;
    const oldest = orders.reduce((min, o) => Math.min(min, toDate(o.date_created)?.getTime() ?? min), Date.now());
    const coveredDays = truncated ? Math.max(0, Math.floor((Date.now() - oldest) / 86_400_000)) : days;

    for (const [shipmentId, shipping] of sharedShipments) {
      const siblings = await prisma.mercadoLivreOrder.findMany({ where: { sellerUserId, shippingId: shipmentId, mlOrderId: { in: shipping.orderIds } }, orderBy: { mlOrderId: "asc" } });
      if (siblings.length !== shipping.orderIds.length || siblings.some((o) => o.status !== "paid" || o.refundDetected)) continue;
      const allocated = allocateCents(Math.round(shipping.cost * 100), siblings.map((o) => Number(o.totalAmount)));
      for (let index = 0; index < siblings.length; index++) {
        const sibling = siblings[index];
        await prisma.mercadoLivreOrder.update({ where: { id: sibling.id }, data: { shippingCost: allocated[index] / 100 } });
        await recalculateOrder(sibling.id, session.account.workspaceId, sellerUserId);
      }
    }

    await prisma.syncRun.update({
      where: { id: syncRun.id },
      data: {
        status: "SUCCESS",
        finishedAt: new Date(),
        itemsRead: orders.length,
        itemsSaved: saved,
        // o Radar só trata vendas por anúncio como "oficiais" se a janela
        // tiver 30+ dias e nenhum pedido tiver ficado de fora
        metadata: { sellerUserId, days: coveredDays, requestedDays: days, total, truncated: false, partial: truncated },
      },
    });

    return { itemsRead: orders.length, itemsSaved: saved, total, truncated: truncated && coveredDays < days, coveredDays };
  } catch (error) {
    await prisma.syncRun.update({
      where: { id: syncRun.id },
      data: {
        status: "ERROR",
        finishedAt: new Date(),
        error: error instanceof Error ? error.message : "Unknown sync error",
      },
    });
    throw error;
  }
}
