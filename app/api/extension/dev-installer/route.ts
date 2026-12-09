import { NextResponse } from "next/server";
import { getInstallerOrigin } from "@/lib/public-url";
import { loadExtensionPackage, PRODUCTION_RADAR_ORIGIN } from "@/lib/extension-package.mjs";

export const dynamic = "force-dynamic";

function psString(value: string) {
  return "'" + value.replaceAll("'", "''") + "'";
}

export async function GET(request: Request) {
  try {
    const origin = getInstallerOrigin(request);
    if (!origin) {
      return NextResponse.json({ error: "Configure NEXT_PUBLIC_APP_URL com o endereço público HTTPS do Radar." }, { status: 400 });
    }

    const isProduction = origin === PRODUCTION_RADAR_ORIGIN;
    const destination = isProduction ? "ExtensionDev" : "ExtensionBeta";
    const installDirLine = '$installDir = Join-Path $env:LOCALAPPDATA "MercadoRadar\\' + destination + '"';
    const { files } = await loadExtensionPackage({ origin });

    const entries = files
      .map(({ name, data }) => "  " + psString(name) + " = " + psString(data.toString("base64")))
      .join("\r\n");

    const script = [
      '$ErrorActionPreference = "Stop"',
      "",
      installDirLine,
      "New-Item -ItemType Directory -Force -Path $installDir | Out-Null",
      "",
      "$files = @{",
      entries,
      "}",
      "",
      "foreach ($entry in $files.GetEnumerator()) {",
      "  $target = Join-Path $installDir $entry.Key",
      "  $parent = Split-Path $target -Parent",
      "  New-Item -ItemType Directory -Force -Path $parent | Out-Null",
      "  [IO.File]::WriteAllBytes($target, [Convert]::FromBase64String($entry.Value))",
      "}",
      "",
      'Write-Host ""',
      'Write-Host "Vidalys Radar preparado em:" -ForegroundColor Green',
      "Write-Host $installDir -ForegroundColor Cyan",
      'Write-Host ""',
      "",
      "Start-Process explorer.exe -ArgumentList $installDir",
      "",
      "$chromeCandidates = @(",
      '  "$env:ProgramFiles\\Google\\Chrome\\Application\\chrome.exe",',
      '  "${env:ProgramFiles(x86)}\\Google\\Chrome\\Application\\chrome.exe",',
      '  "$env:LOCALAPPDATA\\Google\\Chrome\\Application\\chrome.exe"',
      ")",
      "",
      "$chrome = $chromeCandidates | Where-Object { Test-Path $_ } | Select-Object -First 1",
      "if ($chrome) {",
      '  Start-Process $chrome "chrome://extensions/"',
      "}",
      "",
      "Add-Type -AssemblyName PresentationFramework",
      "$nl = [Environment]::NewLine",
      '$message = "Arquivos instalados em:" + $nl + $installDir + $nl + $nl + "Agora no Chrome:" + $nl + "1. Ative Modo do desenvolvedor." + $nl + "2. Clique em Carregar sem compactacao." + $nl + "3. Selecione a pasta exibida acima." + $nl + $nl + "O Chrome exige estes cliques por seguranca enquanto a extensao nao estiver publicada na Chrome Web Store."',
      '[System.Windows.MessageBox]::Show($message, "Vidalys Radar - Instalacao") | Out-Null',
      "",
    ].join("\r\n");

    return new NextResponse(script, {
      status: 200,
      headers: {
        "Content-Type": "text/plain; charset=utf-8",
        "Content-Disposition":
          'attachment; filename="MercadoRadar-Instalar.ps1"',
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error) {
    const message =
      error instanceof Error
        ? error.message
        : "Falha ao preparar instalador da extensão.";

    return NextResponse.json({ error: message }, { status: 500 });
  }
}
