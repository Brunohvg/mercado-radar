import { NextResponse } from "next/server";
import { requireUser } from "@/lib/workspace-auth";
import { buildDigestForWorkspace } from "@/lib/digest-send";
import { getPublicOrigin } from "@/lib/public-url";

export const dynamic = "force-dynamic";

// Só leitura: mostra como fica o resumo de hoje, sem enviar nada.
export async function GET(request: Request) {
  let user;
  try {
    user = await requireUser();
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Sessão inválida." }, { status: 401 });
  }
  try {
    const d = await buildDigestForWorkspace(user.workspaceId, getPublicOrigin(request));
    return new NextResponse(d.html, { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "x-digest-subject": encodeURIComponent(d.subject) } });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Não consegui montar o resumo." }, { status: 502 });
  }
}
