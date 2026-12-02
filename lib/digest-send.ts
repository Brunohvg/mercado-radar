// Monta e envia o resumo de um workspace. Usado pelo botão de teste e pelo agendamento das 8h.

import { prisma } from "@/lib/prisma";
import { getMlSessionForAccount } from "@/lib/mercado-livre";
import { digestHtml, digestSubject, digestText } from "@/lib/daily-digest";
import { loadDigestData, todayInBrazil } from "@/lib/digest-data";
import { sendEmail } from "@/lib/email";

export function appUrl(fallback?: string) {
  return (process.env.NEXT_PUBLIC_APP_URL?.trim() || fallback || "http://localhost:3000").replace(/\/$/, "");
}

export async function buildDigestForWorkspace(workspaceId: string, origin?: string) {
  const account = await prisma.mercadoLivreAccount.findFirst({ where: { workspaceId }, orderBy: { updatedAt: "desc" } });
  if (!account) throw new Error("Conecte o Mercado Livre antes de receber o resumo.");
  const session = await getMlSessionForAccount(account.id);
  const workspace = await prisma.radarWorkspace.findUnique({ where: { id: workspaceId }, select: { name: true } });
  const data = await loadDigestData({
    accessToken: session.accessToken,
    sellerUserId: account.mercadoLivreUserId,
    workspaceId,
    storeName: account.nickname || workspace?.name || "sua loja",
    appUrl: appUrl(origin),
  });
  return { data, subject: digestSubject(data), html: digestHtml(data), text: digestText(data) };
}

export async function sendDigest(workspaceId: string, to: string, opts: { markSent: boolean; origin?: string }) {
  const d = await buildDigestForWorkspace(workspaceId, opts.origin);
  const r = await sendEmail({ to, subject: d.subject, html: d.html, text: d.text });
  if (opts.markSent) await prisma.appSettings.update({ where: { id: workspaceId }, data: { digestLastSentOn: todayInBrazil() } });
  return { id: r.id, subject: d.subject };
}
