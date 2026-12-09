#!/usr/bin/env node
import { mkdir, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { marketModelAsset } from "./build-market-model.mjs";
import { loadExtensionPackage, zipExtensionFiles } from "../lib/extension-package.mjs";

const { files, version } = await loadExtensionPackage({ marketModel: marketModelAsset() });
const folder = "dist/extension-prod";
await rm(folder, { recursive: true, force: true });
await mkdir(folder, { recursive: true });
for (const { name, data } of files) {
  const target = join(folder, name);
  await mkdir(dirname(target), { recursive: true });
  await writeFile(target, data);
}
const zip = "dist/mercado-radar-extension.zip";
await writeFile(zip, zipExtensionFiles(files));
console.log(`Vidalys Radar ${version}: ${zip} (manifest.json na raiz)`);
