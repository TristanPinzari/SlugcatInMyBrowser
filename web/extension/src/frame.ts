// The simulation frame: an extension page in an invisible iframe laid over the
// site. It runs the .NET simulation and draws the Slugcats, fed by the content
// script with the page's terrain, scroll and pointer (see protocol.ts). Being
// an extension page, it can compile WebAssembly even on sites whose Content
// Security Policy forbids it on the page itself. It also loads the Dress My
// Slugcat skins the Slugcats' looks use (skins.ts: added on the options page),
// and dresses each Slugcat in its look.
import { AtlasImages } from "../../site/src/slugcat/atlas";
import { loadConfig } from "../../site/src/slugcat/config";
import type { KeyedSlugcat, SlugcatSpec } from "../../site/src/slugcat/engine";
import { renderFrame } from "../../site/src/slugcat/renderer";
import { loadSlugcatRuntime, type SlugcatApi } from "../../site/src/slugcat/runtime";
import type { FromFrame, ToFrame } from "./protocol";
import {
  EMPTY_SKIN, listLooks, listSkins, loadSkinsInto, LOOK_PREFIX, lookFor, LOOKS_KEY, parseLooks, SKINS_VERSION_KEY,
  type LoadedSkin, type Look, type StoredSkin,
} from "./skins";

/** Pointer presses within this distance of a Slugcat's center count as on it (CSS px), by size. */
const HIT_RADIUS = { Small: 24, Normal: 34, Large: 48 } as const;

const base = chrome.runtime.getURL("slugcat/");
const canvas = document.getElementById("slugcats") as HTMLCanvasElement;
const ctx = canvas.getContext("2d")!;

let port: MessagePort | null = null;
let api: SlugcatApi | null = null;
let atlases: AtlasImages | null = null;
let input: Extract<ToFrame, { type: "input" }> | null = null;
let pressed = false;
let sound = false;
let collide = false;
let still = false;
let tPose = false;
let wanted: KeyedSlugcat[] = [];
// Slugcats in the simulation, by key (as in the website's engine).
// (`dressed`: the look last given to the simulation, to skip unchanged ones.)
const live = new Map<string, SlugcatSpec & { id: number; dressed?: string }>();
// Bodies to put in place (from another tab) once their Slugcat exists.
const pendingPlace = new Map<string, number[]>();
// The skins loaded into the simulation, by id.
const loadedSkins = new Map<string, LoadedSkin>();
// What the Slugcats can wear: the loaded skins' parts and tails, and the looks.
let skinInfo: Array<Pick<StoredSkin, "id" | "parts" | "tail">> = [];
let looks: Look[] = [];
// A look the options page's dresser is trying (in place of the saved one), if any.
let tried: Look | null = null;

const post = (message: FromFrame) => port?.postMessage(message);

/** The looks to wear: the saved ones, with the one the dresser is trying on in place of its own. */
function wearableLooks(): Look[] {
  return tried ? [tried, ...looks.filter((l) => l.id !== tried!.id)] : looks;
}

/** Gives a Slugcat its look (`pet.skin`), if that changed. */
function dress(pet: SlugcatSpec & { id: number; dressed?: string }): void {
  if (!api) return;
  const look = lookFor(pet.skin, skinInfo, wearableLooks());
  const key = JSON.stringify(look);
  if (key === pet.dressed) return;
  pet.dressed = key;
  api.SetPetLook(pet.id, look.parts, look.skins, look.colors, look.tail, look.asymmetricTail);
}

/**
 * Makes the simulation match `wanted`: spawn new keys, remove missing ones,
 * and apply character/size/pup changes to the rest.
 */
function reconcile(): void {
  if (!api || !input) return;
  const keys = new Set(wanted.map((pet) => pet.key));
  for (const [key, pet] of live) {
    if (keys.has(key)) continue;
    api.RemovePet(pet.id);
    live.delete(key);
  }
  for (const spec of wanted) {
    const pet = live.get(spec.key);
    if (!pet) {
      // Drop in from the top, somewhere in the middle half of the window.
      const x = input.width * (0.25 + Math.random() * 0.5);
      const id = api.AddPet(spec.slugcat, x, 60, (Math.random() * 2 ** 31) | 0);
      if (id === 0) continue; // maxSlugcats reached
      api.SetSize(id, spec.size);
      if (spec.pup) api.SetPup(id, true);
      if (still) api.SetPetStill(id, true);
      if (tPose) api.SetPetTPose(id, true);
      const added = { id, slugcat: spec.slugcat, size: spec.size, pup: spec.pup, skin: spec.skin };
      live.set(spec.key, added);
      dress(added);
      const motion = pendingPlace.get(spec.key);
      if (motion) api.SetPetMotion(id, motion);
      pendingPlace.delete(spec.key);
      continue;
    }
    if (pet.slugcat !== spec.slugcat) api.SetSlugcat(pet.id, (pet.slugcat = spec.slugcat));
    if (pet.size !== spec.size) api.SetSize(pet.id, (pet.size = spec.size));
    if (pet.pup !== spec.pup) api.SetPup(pet.id, (pet.pup = spec.pup));
    pet.skin = spec.skin;
    dress(pet);
  }
}

/** The skins the Slugcats' looks use (including a look the dresser is trying on). */
function wornSkins(): Set<string> {
  const ids = new Set<string>();
  for (const spec of wanted) {
    if (!spec.skin?.startsWith(LOOK_PREFIX)) continue;
    const id = spec.skin.slice(LOOK_PREFIX.length);
    const look = wearableLooks().find((l) => l.id === id);
    for (const { skin } of Object.values(look?.parts ?? {})) if (skin && skin !== EMPTY_SKIN) ids.add(skin);
  }
  return ids;
}

// Every skin in the extension's database (their images are only decoded when loaded).
let allSkins: StoredSkin[] | null = null;

/**
 * Loads the skins the Slugcats wear that aren't loaded yet (only those: a
 * pack can hold a hundred skins, and every page has its own copy of the
 * simulation), then dresses the Slugcats again. `relist`: the skins in the
 * database changed (added, replaced or removed), so read them again.
 * Skins stay loaded once worn, so trying on and switching back is quick.
 */
// One load at a time: changes that come in during a load wait for it.
let skinsLoading: Promise<void> = Promise.resolve();
function loadSkins(relist = false): Promise<void> {
  skinsLoading = skinsLoading.then(async () => {
    if (!api || !atlases) return;
    try {
      if (relist || !allSkins) {
        allSkins = await listSkins();
        skinInfo = allSkins.map(({ id, parts, tail }) => ({ id, parts, tail }));
      }
      const worn = wornSkins();
      const toLoad = allSkins.filter((skin) => worn.has(skin.id) || loadedSkins.has(skin.id));
      const changed = relist || toLoad.some((skin) => loadedSkins.get(skin.id)?.added !== skin.added);
      if (!changed) return;
      await loadSkinsInto(api, atlases, toLoad, loadedSkins);
    } catch (error) {
      console.warn("Slugcat skins couldn't be loaded:", error);
    }
    // (Again even if unchanged: a look can now find a skin it names.)
    for (const pet of live.values()) {
      pet.dressed = undefined;
      dress(pet);
    }
  });
  return skinsLoading;
}

function handle(message: ToFrame): void {
  switch (message.type) {
    case "input":
      if (message.pressed) pressed = true;
      input = message;
      if (api && live.size < wanted.length) reconcile(); // the first input makes them appear
      break;
    case "slugcats":
      wanted = message.slugcats;
      // (A hand-off for a Slugcat that isn't in the list, e.g. removed in another tab.)
      for (const key of pendingPlace.keys()) if (!wanted.some((pet) => pet.key === key)) pendingPlace.delete(key);
      reconcile();
      void loadSkins(); // (any skins a newly chosen look uses)
      break;
    case "tryLook":
      tried = message.look ? parseLooks([message.look])[0] ?? null : null;
      for (const pet of live.values()) dress(pet);
      void loadSkins();
      break;
    case "tPose":
      tPose = message.enabled;
      for (const pet of live.values()) api?.SetPetTPose(pet.id, tPose);
      break;
    case "still":
      still = message.enabled;
      for (const pet of live.values()) api?.SetPetStill(pet.id, still);
      break;
    case "collide":
      collide = message.enabled;
      api?.SetPetCollision(collide);
      break;
    case "sound":
      sound = message.enabled;
      api?.SetSound(sound);
      break;
    case "pointerdown":
      api?.PointerDown(message.x, message.y);
      break;
    case "pointerup":
      api?.PointerUp();
      break;
    case "place":
      for (const [key, motion] of Object.entries(message.motions)) {
        const pet = live.get(key);
        if (pet && api) api.SetPetMotion(pet.id, motion);
        else pendingPlace.set(key, motion);
      }
      break;
  }
}

// The content script sends a MessagePort once this page has loaded; everything
// else goes over that port (which the site's own scripts can't reach).
window.addEventListener("message", (event) => {
  if (event.source !== window.parent || port || event.ports.length !== 1) return;
  port = event.ports[0];
  port.onmessage = (e: MessageEvent<ToFrame>) => handle(e.data);
  void start();
});

async function start(): Promise<void> {
  try {
    const runtime = await loadSlugcatRuntime(base);
    atlases = await AtlasImages.load(runtime, base);
    await loadConfig(runtime, new URL("config.json", base).href);
    runtime.Initialize(window.innerWidth, window.innerHeight);
    runtime.SetSound(sound);
    runtime.SetPetCollision(collide);
    api = runtime;
    looks = await listLooks().catch(() => []);
    await loadSkins();
    reconcile();
    requestAnimationFrame(tick);
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== "local") return;
      if (SKINS_VERSION_KEY in changes) void loadSkins(true);
      if (LOOKS_KEY in changes) {
        const stored = changes[LOOKS_KEY].newValue;
        looks = Array.isArray(stored) ? parseLooks(stored) : [];
        for (const pet of live.values()) dress(pet);
        void loadSkins();
      }
    });
  } catch (error) {
    post({ type: "error", message: error instanceof Error ? error.message : String(error) });
  }
}

let last = performance.now();
function tick(time: number): void {
  const elapsed = (time - last) / 1000;
  last = time;
  if (api && atlases && input) {
    const dpr = window.devicePixelRatio || 1;
    const width = Math.round(window.innerWidth * dpr), height = Math.round(window.innerHeight * dpr);
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    api.SetElements(input.terrain);
    api.SetViewport(input.scrollX, input.scrollY, input.width, input.height);
    api.SetPointer(input.pointerX, input.pointerY, (input.buttons & 1) !== 0, (input.buttons & 2) !== 0, pressed);
    pressed = false;
    renderFrame(ctx, api.Frame(elapsed, time / 1000), atlases, dpr, input.rects);

    const hits: number[] = [];
    const motions: Record<string, number[]> = {};
    for (const [key, pet] of live) {
      const state = api.GetPetState(pet.id);
      const x = state[0], y = state[1];
      hits.push(x - input.scrollX, y - input.scrollY, HIT_RADIUS[pet.size]);
      motions[key] = Array.from(api.GetPetMotion(pet.id));
    }
    post({ type: "tick", hits, sounds: sound ? api.TakeSounds() : "", motions });
  }
  requestAnimationFrame(tick);
}
