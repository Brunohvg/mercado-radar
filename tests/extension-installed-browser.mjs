import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFile, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright";

const tmp = await mkdtemp(join(tmpdir(), "radar-extension-chromium-"));
const extension = join(tmp, "extension");
const origin = "https://www.mercadolivre.com.br";
let browser;
try {
  execFileSync("unzip", ["-q", "dist/mercado-radar-extension.zip", "-d", extension]);
  const manifest = JSON.parse(await readFile(join(extension, "manifest.json"), "utf8"));
  const options = {
    channel: "chromium",
    headless: true,
    args: ["--no-sandbox", "--disable-extensions-except=" + extension, "--load-extension=" + extension],
    ...(process.env.RADAR_CHROMIUM_EXECUTABLE ? { executablePath: process.env.RADAR_CHROMIUM_EXECUTABLE } : {}),
  };
  browser = await chromium.launchPersistentContext(join(tmp, "profile"), options);
  const worker = browser.serviceWorkers()[0] || await browser.waitForEvent("serviceworker", { timeout: 15000 });
  const extensionId = new URL(worker.url()).hostname;
  const product = await readFile(new URL("fixtures/extension-product.html", import.meta.url), "utf8");
  await browser.route(origin + "/**", (route) => route.fulfill({ contentType: "text/html", body: product }));
  await worker.evaluate(() => chrome.storage.sync.set({ radarApiBase: "http://localhost:3000" }));
  const host = await browser.newPage();
  await host.goto(origin + "/fio/up/MLBU5074600649");
  await host.locator('[data-radar-owned="product"]').waitFor({ timeout: 10000 });
  const launcher = host.locator('[data-radar-owned="launcher"]');
  await launcher.locator(".launcher-button").click();
  assert.equal(await launcher.locator("a").filter({ hasText: /Painel do Radar/ }).getAttribute("href", { timeout: 5000 }), "https://radar.optarys.com.br/");
  await host.locator("#native-buy").click();
  assert.equal(await host.locator("#native-buy").getAttribute("data-clicked"), "yes");
  const panel = await browser.newPage();
  await panel.goto("chrome-extension://" + extensionId + "/" + manifest.side_panel.default_path);
  await panel.getByText("Inteligência para revender · " + manifest.version).waitFor({ timeout: 10000 });
  const auth = await panel.evaluate(() => chrome.runtime.sendMessage({ type: "RADAR_AUTH_STATUS" }));
  assert.equal(auth.authenticated, false);
  const installedVersion = await panel.evaluate(() => chrome.runtime.getManifest().version);
  assert.equal(installedVersion, manifest.version);
  const behavior = await worker.evaluate(() => chrome.sidePanel.getPanelBehavior());
  assert.equal(behavior.openPanelOnActionClick, true);
  console.log("ZIP extraído e carregado no Chromium: worker, DOM do produto, painel lateral e modo público OK.");
} finally {
  await browser?.close();
  await rm(tmp, { recursive: true, force: true });
}
