import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireUser } from "@/lib/workspace-auth";
import { getWorkspaceSettings } from "@/lib/workspace-settings";
import { emailConfigured } from "@/lib/email";

export const dynamic = "force-dynamic";

async function state(user: { email: string; workspaceId: string }) {
  const s = await getWorkspaceSettings(user.workspaceId);
  return {
    enabled: s.digestEnabled,
    email: s.digestEmail ?? user.email,
    lastSentOn: s.digestLastSentOn,
    configured: emailConfigured(),
    cronConfigured: Boolean(process.env.RADAR_CRON_SECRET?.trim()),
  };
}

export async function GET() {
  try {
    return NextResponse.json(await state(await requireUser()));
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Sessão inválida." }, { status: 401 });
  }
}

const schema = z.object({ enabled: z.boolean(), email: z.string().trim().email().max(200) });

export async function PUT(request: Request) {
  let user;
  try {
    user = await requireUser();
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Sessão inválida." }, { status: 401 });
  }
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Confira o e-mail." }, { status: 400 });
  await getWorkspaceSettings(user.workspaceId);
  await prisma.appSettings.update({ where: { id: user.workspaceId }, data: { digestEnabled: parsed.data.enabled, digestEmail: parsed.data.email } });
  return NextResponse.json(await state(user));
}
