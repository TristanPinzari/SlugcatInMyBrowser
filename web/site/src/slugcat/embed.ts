// Standalone entry, bundled into slugcat/slugcat.js (scripts/build-embed.mjs).
// Works on any site:
//
//   <script src="slugcat/slugcat.js" data-slugcats="survivor saint:large rivulet:small:pup" defer></script>
//   <div data-slugcat-terrain>Slugcats can stand on me</div>
//
// Script attributes (all optional):
//   data-slugcats  Slugcats to start with, separated by spaces or commas. Each is
//                  name[:size][:pup], e.g. "saint", "artificer:large", "white:small:pup".
//                  Names: survivor (white), monk (yellow), hunter (red), gourmand,
//                  artificer, spearmaster, rivulet, saint, inv, watcher. Default: one Survivor.
//   data-size      Default size: small, normal (default) or large.
//   data-collide   Slugcats bump into each other ("true"/"false"; present = true).
//   data-sound     Sound effects on ("true"/"false"; present = true). Needs the
//                  sound/ folder; overrides "sound" in the config. Default off.
//   data-config    URL of the settings file (maxSlugcats, abilityRest, dropOff, sound).
//                  Default: config.json next to slugcat.js.
//   data-z-index   z-index of the overlay canvas (default 1000).
//
// The script finds its runtime, sprites, settings and (optional) sounds next to
// itself (_framework/, atlas/, config.json, sound/), and exposes window.Slugcats
// (add, update, remove, removeAll, list, setCollide, setSound, setSoundVolume,
// ready, destroy) for controlling it from code.
import {
  parseSlugcatId,
  parseSlugcatSize,
  startSlugcats,
  type SlugcatController,
  type SlugcatSize,
} from "./engine";

declare global {
  interface Window {
    Slugcats?: SlugcatController;
  }
}

const script = document.currentScript as HTMLScriptElement | null;

function start(): void {
  if (window.Slugcats) {
    console.warn("slugcat.js was included twice; using the first copy.");
    return;
  }
  const data = script?.dataset ?? {};
  const baseUrl = new URL(".", script?.src || window.location.href).href;
  const flag = (value: string | undefined) => value !== undefined && value.toLowerCase() !== "false";
  const defaultSize = (data.size && parseSlugcatSize(data.size)) || "Normal";
  if (data.size && !parseSlugcatSize(data.size))
    console.warn(`slugcat.js: unknown data-size "${data.size}" (small, normal, large).`);
  const zIndex = data.zIndex ? Number(data.zIndex) : undefined;

  const controller = startSlugcats({
    baseUrl,
    configUrl: data.config
      ? new URL(data.config, window.location.href).href
      : new URL("config.json", baseUrl).href,
    collide: flag(data.collide),
    // Absent: the config decides (off by default).
    sound: data.sound === undefined ? undefined : flag(data.sound),
    zIndex: Number.isFinite(zIndex) ? zIndex : undefined,
    onStatus: (message) => {
      if (message.startsWith("Slugcat failed") || message.startsWith("No atlases"))
        console.warn(`slugcat.js: ${message}`);
    },
  });
  window.Slugcats = controller;

  const entries = (data.slugcats ?? "white").split(/[\s,]+/).filter(Boolean);
  for (const entry of entries) {
    const [name, ...rest] = entry.split(":");
    let size: SlugcatSize = defaultSize;
    let pup = false;
    for (const part of rest) {
      const parsedSize = parseSlugcatSize(part);
      if (parsedSize) size = parsedSize;
      else if (part.toLowerCase() === "pup") pup = true;
      else console.warn(`slugcat.js: ignoring "${part}" in "${entry}" (expected a size or "pup").`);
    }
    if (!parseSlugcatId(name)) {
      console.warn(`slugcat.js: unknown Slugcat "${name}".`);
      continue;
    }
    if (controller.add(name, { size, pup }) === null)
      console.warn(`slugcat.js: not adding "${entry}": the Slugcat cap is reached.`);
  }
}

// With defer (or at the end of <body>) the page is already parsed; in <head>
// without defer, wait for <body> to exist.
if (document.body) start();
else document.addEventListener("DOMContentLoaded", start, { once: true });
