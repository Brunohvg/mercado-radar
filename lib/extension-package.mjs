import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { crc32, deflateRawSync } from "node:zlib";

export const PRODUCTION_RADAR_ORIGIN = "https://radar.optarys.com.br";
const FILES = [
  "manifest.json", "background.js", "selectors.js", "content.js",
  "ui/tokens.css", "ui/sidepanel.css", "sidepanel.html", "sidepanel.js",
  "panel-model.js", "market-model.js", "product-analysis.js",
  "icons/icon16.png", "icons/icon32.png", "icons/icon48.png", "icons/icon128.png",
];
const ORIGIN_SOURCES = new Set(["background.js", "content.js", "sidepanel.js", "sidepanel.html"]);

export async function loadExtensionPackage({ root = join(process.cwd(), "extension"), origin = PRODUCTION_RADAR_ORIGIN, marketModel } = {}) {
  const production = JSON.parse(await readFile(join(root, "manifest.prod.json"), "utf8"));
  if (origin !== PRODUCTION_RADAR_ORIGIN) {
    production.host_permissions = production.host_permissions.map((host) =>
      host === PRODUCTION_RADAR_ORIGIN + "/*" ? origin + "/*" : host);
    production.externally_connectable = { matches: [origin + "/*"] };
  }
  const files = await Promise.all(FILES.map(async (name) => {
    if (name === "manifest.json") return { name, data: Buffer.from(JSON.stringify(production, null, 2) + "\n") };
    if (name === "market-model.js" && marketModel !== undefined) return { name, data: Buffer.from(marketModel) };
    const data = await readFile(join(root, name));
    return {
      name,
      data: ORIGIN_SOURCES.has(name) && origin !== PRODUCTION_RADAR_ORIGIN
        ? Buffer.from(data.toString("utf8").replaceAll(PRODUCTION_RADAR_ORIGIN, origin))
        : data,
    };
  }));
  return { files, version: production.version };
}

// ZIP32, deterministic, bounded to the small allowlist above. The manifest is
// at the archive root, so the very same archive can be tested and distributed.
export function zipExtensionFiles(files) {
  const local = [], central = [];
  let offset = 0, directorySize = 0;
  for (const entry of files) {
    const name = Buffer.from(entry.name);
    const compressed = deflateRawSync(entry.data, { level: 9 });
    const checksum = crc32(entry.data);
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50);
    lh.writeUInt16LE(20, 4);
    lh.writeUInt16LE(8, 8);
    lh.writeUInt16LE(33, 12); // DOS date 1980-01-01
    lh.writeUInt32LE(checksum, 14);
    lh.writeUInt32LE(compressed.length, 18);
    lh.writeUInt32LE(entry.data.length, 22);
    lh.writeUInt16LE(name.length, 26);
    local.push(lh, name, compressed);
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50);
    ch.writeUInt16LE(20, 4);
    lh.copy(ch, 6, 4, 28);
    ch.writeUInt32LE(offset, 42);
    central.push(ch, name);
    offset += lh.length + name.length + compressed.length;
    directorySize += ch.length + name.length;
  }
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(directorySize, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...local, ...central, end]);
}
