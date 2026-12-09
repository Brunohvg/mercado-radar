import test from "node:test";
import assert from "node:assert/strict";
import { inflateRawSync, crc32 } from "node:zlib";
import { loadExtensionPackage, zipExtensionFiles } from "../lib/extension-package.mjs";

function readArchive(archive) {
  const out = new Map();
  let offset = 0;
  while (archive.readUInt32LE(offset) === 0x04034b50) {
    const compressed = archive.readUInt32LE(offset + 18);
    const nameLength = archive.readUInt16LE(offset + 26);
    const name = archive.subarray(offset + 30, offset + 30 + nameLength).toString();
    assert.ok(!out.has(name));
    const start = offset + 30 + nameLength + archive.readUInt16LE(offset + 28);
    const data = inflateRawSync(archive.subarray(start, start + compressed));
    assert.equal(crc32(data), archive.readUInt32LE(offset + 14));
    assert.equal(data.length, archive.readUInt32LE(offset + 22));
    out.set(name, data);
    offset = start + compressed;
  }
  assert.equal(archive.readUInt32LE(offset), 0x02014b50);
  assert.equal(archive.readUInt32LE(archive.length - 22), 0x06054b50);
  assert.equal(archive.readUInt16LE(archive.length - 12), out.size);
  return out;
}

for (const origin of ["https://radar.optarys.com.br", "https://radar-beta.example.com"]) {
  test("ZIP installs from its root without development permissions: " + origin, async () => {
    const { files, version } = await loadExtensionPackage({ origin });
    const zip = zipExtensionFiles(files);
    assert.deepEqual(zipExtensionFiles(files), zip);
    const archive = readArchive(zip);
    const manifest = JSON.parse(archive.get("manifest.json"));
    assert.equal(manifest.version, version);
    assert.equal(manifest.manifest_version, 3);
    assert.ok(manifest.description.length <= 132);
    assert.deepEqual(manifest.host_permissions, ["https://*.mercadolivre.com.br/*", origin + "/*"]);
    assert.deepEqual(manifest.externally_connectable.matches, [origin + "/*"]);
    const panel = archive.get(manifest.side_panel.default_path).toString();
    const referenced = new Set([
      "manifest.json",
      manifest.background.service_worker,
      manifest.side_panel.default_path,
      ...Object.values(manifest.icons),
      ...Object.values(manifest.action.default_icon),
      ...manifest.content_scripts.flatMap(({ js }) => js),
      ...[...panel.matchAll(/(?:src|href)="([^"]+)"/g)].flatMap((m) => /^(?:https?:|#)/.test(m[1]) ? [] : [m[1]]),
    ]);
    assert.deepEqual(new Set(archive.keys()), referenced);
    for (const name of ["background.js", "content.js", "sidepanel.js", "sidepanel.html"]) {
      const content = archive.get(name).toString();
      if (name !== "sidepanel.html" || content.includes("https:")) assert.ok(content.includes(origin), name);
      if (origin.includes("example.com")) assert.doesNotMatch(content, /https:\/\/radar\.optarys\.com\.br/);
    }
    assert.doesNotMatch(archive.get("content.js").toString(), /radarApiBase/);
  });
}
