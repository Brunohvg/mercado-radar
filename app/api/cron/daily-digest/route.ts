import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { emailConfigured } from "@/lib/email";
import { sendDigest } from "@/lib/digest-send";
import { todayInBrazil } from "@/lib/digest-data";

export const dynamic = "force-dynamic";

function authorized(request: Request) {
  const configured = process.env.RADAR_CRON_SECRET?.trim();
  if (!configured) return process.env.NODE_ENV !== "production";
  const auth = request.headers.get("authorization") ?? "";
  if (auth.startsWith("Bearer ")) return auth.slice(7).trim() === configured;
  return (request.headers.get("x-radar-cron-secret") ?? "") === configured;
}

// Agendado para as 8h (Brasília). Envia uma vez por dia para quem ligou o resumo.
async function run(request: Request) {
  if (!authorized(request)) return NextResponse.json({ error: "Não autorizado." }, { status: 401 });
  if (!emailConfigured()) return NextResponse.json({ ok: false, error: "E-mail não configurado (RESEND_API_KEY e RADAR_EMAIL_FROM)." }, { status: 409 });
  const today = todayInBrazil();
  const due = await prisma.appSettings.findMany({
    where: { digestEnabled: true, workspace: { active: true }, OR: [{ digestLastSentOn: null }, { digestLastSentOn: { not: today } }] },
    select: { id: true, digestEmail: true, workspace: { select: { users: { where: { active: true }, select: { email: true }, take: 1 } } } },
    take: 50,
  });
  const results = [];
  for (const s of due) {
    const to = s.digestEmail ?? s.workspace.users[0]?.email;
    if (!to) continue;
    try {
      await sendDigest(s.id, to, { markSent: true });
      results.push({ workspaceId: s.id, ok: true });
    } catch (e) {
      results.push({ workspaceId: s.id, ok: false, error: e instanceof Error ? e.message : "falha" });
    }
  }
  return NextResponse.json({ ok: results.every((r) => r.ok), sent: results.filter((r) => r.ok).length, results, day: today });
}

export const GET = run;
export const POST = run;
