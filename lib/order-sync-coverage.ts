import { prisma } from "@/lib/prisma";
import { coverageFromWindows } from "@/lib/order-coverage-rules";

const DAY = 86_400_000;

export async function ordersHistoryCoverage(input: {
  workspaceId: string;
  days: number;
  maxAgeMs: number;
  /** Quando informado, só conta sincronizações gravadas para este vendedor. */
  sellerUserId?: string;
  deepMaxAgeMs?: number;
}) {
  const deepMaxAge = Math.max(input.maxAgeMs, input.deepMaxAgeMs ?? 7 * DAY);
  const runs = await prisma.syncRun.findMany({
    where: {
      workspaceId: input.workspaceId,
      kind: "ML_ORDERS",
      status: "SUCCESS",
      finishedAt: { gte: new Date(Date.now() - deepMaxAge) },
      ...(input.sellerUserId
        ? { metadata: { path: ["sellerUserId"], equals: input.sellerUserId } }
        : {}),
    },
    orderBy: { finishedAt: "desc" },
    take: 50,
    select: { finishedAt: true, metadata: true },
  });
  const windows = runs.flatMap((run) => {
    if (!run.finishedAt) return [];
    const meta = (run.metadata ?? {}) as { days?: number; truncated?: boolean };
    return [
      {
        finishedAt: run.finishedAt,
        days: Number(meta.days ?? 0),
        truncated: meta.truncated !== false,
      },
    ];
  });
  return coverageFromWindows(windows, { ...input, deepMaxAgeMs: deepMaxAge });
}
