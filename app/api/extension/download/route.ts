import { NextResponse } from "next/server";
import { getInstallerOrigin } from "@/lib/public-url";
import { loadExtensionPackage, PRODUCTION_RADAR_ORIGIN, zipExtensionFiles } from "@/lib/extension-package.mjs";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const origin = getInstallerOrigin(request);
  if (!origin) return NextResponse.json({ error: "Endereço do Radar indisponível para instalação." }, { status: 400 });
  try {
    const { files, version } = await loadExtensionPackage({ origin });
    const channel = origin === PRODUCTION_RADAR_ORIGIN ? "" : "-homologacao";
    return new NextResponse(Uint8Array.from(zipExtensionFiles(files)), {
      headers: {
        "Content-Type": "application/zip",
        "Content-Disposition": `attachment; filename="Vidalys-Radar${channel}-${version}.zip"`,
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error) {
    console.error("[extension/download] Falha na geração do ZIP", error);
    return NextResponse.json({ error: "Não foi possível preparar o ZIP. Tente novamente." }, { status: 500 });
  }
}
