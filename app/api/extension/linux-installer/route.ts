import { NextResponse } from "next/server";
import { getInstallerOrigin } from "@/lib/public-url";
import { loadExtensionPackage, PRODUCTION_RADAR_ORIGIN } from "@/lib/extension-package.mjs";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    const origin = getInstallerOrigin(request);
    if (!origin) {
      return NextResponse.json({ error: "Configure NEXT_PUBLIC_APP_URL com o endereço público HTTPS do Radar." }, { status: 400 });
    }

    const production = origin === PRODUCTION_RADAR_ORIGIN;
    const folder = production ? "ExtensionDev" : "ExtensionBeta";
    const { files } = await loadExtensionPackage({ origin });

    // Files are embedded in a self-contained installer. No curl|bash, sudo, or
    // privileged writes. Chromium still requires the user's confirmation.
    const lines = [
      "#!/usr/bin/env bash",
      "set -euo pipefail",
      "",
      'if ! command -v base64 >/dev/null 2>&1; then echo "Instale o utilitário base64 (coreutils)." >&2; exit 1; fi',
      'install_root="${XDG_DATA_HOME:-$HOME/.local/share}/MercadoRadar"',
      'install_dir="$install_root/' + folder + '"',
      'mkdir -p "$install_dir"',
      "",
    ];
    for (const entry of files) {
      // Whitelisted source paths; no user-controlled shell variables in filenames.
      const dir = entry.name.includes("/") ? entry.name.slice(0, entry.name.lastIndexOf("/")) : "";
      if (dir) lines.push('mkdir -p "$install_dir/' + dir + '"');
      lines.push("base64 --decode > \"$install_dir/" + entry.name + "\" <<'RADAR_EMBEDDED_FILE'");
      lines.push(entry.data.toString("base64"));
      lines.push("RADAR_EMBEDDED_FILE");
    }
    lines.push(
      "",
      'printf "\\nExtensão Vidalys Radar preparada em:\\n%s\\n\\n" "$install_dir"',
      'printf "Chrome/Chromium: abra chrome://extensions, habilite o modo desenvolvedor e escolha Carregar sem compactação.\\n"',
      'printf "Selecione a pasta exibida acima. Recarregue as abas do Mercado Livre após instalar.\\n\\n"',
      'if command -v xdg-open >/dev/null 2>&1; then xdg-open "$install_dir" >/dev/null 2>&1 || true; fi',
      'if command -v google-chrome >/dev/null 2>&1; then google-chrome "chrome://extensions/" >/dev/null 2>&1 || true;',
      'elif command -v chromium >/dev/null 2>&1; then chromium "chrome://extensions/" >/dev/null 2>&1 || true; fi',
      "",
    );

    return new NextResponse(lines.join("\n"), {
      headers: {
        "Content-Type": "application/x-sh; charset=utf-8",
        "Content-Disposition": 'attachment; filename="MercadoRadar-Instalar-Linux.sh"',
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error) {
    console.error("[extension/linux-installer] failed", error instanceof Error ? error.message : "unknown");
    return NextResponse.json({ error: "Não foi possível preparar o instalador Linux." }, { status: 500 });
  }
}
