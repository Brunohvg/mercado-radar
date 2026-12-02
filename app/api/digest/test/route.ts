import { NextResponse } from "next/server";
import { z } from "zod";
import { requireUser } from "@/lib/workspace-auth";
import { getWorkspaceSettings } from "@/lib/workspace-settings";
import { sendDigest } from "@/lib/digest-send";
import { getPublicOrigin } from "@/lib/public-url";

export const dynamic = "force-dynamic";

// Envia o resumo agora para o e-mail do vendedor. Só com o clique dele (confirm=true).
export async function POST(request: Request) {
  let user;
  try {
    user = await requireUser();
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Sessão inválida." }, { status: 401 });
  }
  if (!z.object({ confirm: z.literal(true) }).safeParse(await request.json().catch(() => null)).success)
    return NextResponse.json({ error: "Confirme o envio." }, { status: 400 });
  const s = await getWorkspaceSettings(user.workspaceId);
  const to = s.digestEmail ?? user.email;
  try {
    const r = await sendDigest(user.workspaceId, to, { markSent: false, origin: getPublicOrigin(request) });
    return NextResponse.json({ ok: true, to, subject: r.subject });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Não consegui enviar." }, { status: 502 });
  }
}
