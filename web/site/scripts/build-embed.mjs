// Bundles the standalone script (src/slugcat/embed.ts) into
// public/slugcat/slugcat.js, next to the runtime and atlases that
// build-wasm.mjs puts there, and adds an editable config.json with the
// default settings (from src/slugcat/default-config.json). The whole
// public/slugcat/ folder is then what another site copies to get Slugcats
// (see the README).
//
//   node scripts/build-embed.mjs
import { build } from "esbuild";
import { copyFileSync, existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const site = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const target = join(site, "public", "slugcat");

if (!existsSync(join(target, "_framework"))) {
  console.error("[embed] public/slugcat/_framework is missing; run `npm run wasm` first.");
  process.exit(1);
}

await build({
  entryPoints: [join(site, "src", "slugcat", "embed.ts")],
  outfile: join(target, "slugcat.js"),
  bundle: true,
  // A classic script (not a module), so document.currentScript works and
  // <script src> needs no type="module".
  format: "iife",
  target: "es2020",
  minify: true,
  legalComments: "none",
  banner: {
    js: "/* Slugcat In My Website: https://github.com/TristanPinzari/SlugcatInMyWebsite (unofficial Rain World fan project) */",
  },
  logLevel: "warning",
});
copyFileSync(join(site, "src", "slugcat", "default-config.json"), join(target, "config.json"));
console.log("[embed] Built public/slugcat/slugcat.js and config.json");
