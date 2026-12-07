// Zips the built extension (from `npm run extension`), with manifest.json at
// the top, as extension stores (and other people's Load unpacked) want it:
//   - web/extension/dist -> slugcat-in-my-browser-<version>.zip (Chrome/Edge)
//   - web/extension/dist-firefox -> slugcat-in-my-browser-firefox-<version>.zip
// The version comes from the manifest; older zips are deleted. It zips what's
// built, so run `npm run extension` first if the code changed.
//
//   node scripts/zip-extension.mjs
import { existsSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { crc32, deflateRawSync } from "node:zlib";

const extension = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..", "extension");
const dist = join(extension, "dist");

if (!existsSync(join(dist, "manifest.json"))) {
  console.error("[zip] web/extension/dist is missing; run `npm run extension` first.");
  process.exit(1);
}

const version = JSON.parse(readFileSync(join(dist, "manifest.json"), "utf8")).version;
// (only the versioned zips this writes, not e.g. a source zip made for AMO)
for (const old of readdirSync(extension)) if (/^slugcat-in-my-browser-(firefox-)?\d[\d.]*\.zip$/.test(old)) rmSync(join(extension, old));
const builds = [
  [dist, `slugcat-in-my-browser-${version}.zip`],
  [join(extension, "dist-firefox"), `slugcat-in-my-browser-firefox-${version}.zip`],
];
for (const [folder, zipName] of builds) {
  if (!existsSync(join(folder, "manifest.json"))) continue;
  writeFileSync(join(extension, zipName), zip(folder));
  console.log(`[zip] Wrote web/extension/${zipName}.`);
}

/** Every file under `dir`, zipped (deflate), with paths relative to it. */
function zip(dir) {
  const files = [];
  const walk = (path) => {
    for (const name of readdirSync(path).sort()) {
      const full = join(path, name);
      if (statSync(full).isDirectory()) walk(full);
      else files.push(full);
    }
  };
  walk(dir);

  // A fixed timestamp (2026-01-01 00:00, DOS format) keeps the zip the same
  // for the same files.
  const time = 0, date = ((2026 - 1980) << 9) | (1 << 5) | 1;
  const locals = [], centrals = [];
  let offset = 0;
  for (const file of files) {
    const name = Buffer.from(relative(dir, file).split("\\").join("/"));
    const data = readFileSync(file);
    const packed = deflateRawSync(data, { level: 9 });
    const crc = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); // local file header
    local.writeUInt16LE(20, 4); // version needed (2.0)
    local.writeUInt16LE(0x0800, 6); // UTF-8 names
    local.writeUInt16LE(8, 8); // deflate
    local.writeUInt16LE(time, 10);
    local.writeUInt16LE(date, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(packed.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(name.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0); // central directory entry
    central.writeUInt16LE(20, 4); // made by
    central.writeUInt16LE(20, 6); // version needed
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(8, 10);
    central.writeUInt16LE(time, 12);
    central.writeUInt16LE(date, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(packed.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(offset, 42);
    locals.push(local, name, packed);
    centrals.push(central, name);
    offset += local.length + name.length + packed.length;
  }
  const directory = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); // end of central directory
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, directory, end]);
}
