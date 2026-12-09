// The simulation frame: an extension page in an invisible iframe laid over the
// site. It runs the .NET simulation and draws the Slugcats, fed by the content
// script with the page's terrain, scroll and pointer (see protocol.ts). Being
// an extension page, it can compile WebAssembly even on sites whose Content
// Security Policy forbids it on the page itself. It also loads the Dress My
// Slugcat skins added on the options page (skins.ts), for Slugcats that wear one.
import { AtlasImages } from "../../site/src/slugcat/atlas";
import { loadConfig } from "../../site/src/slugcat/config";
import type { KeyedSlugcat, SlugcatSpec } from "../../site/src/slugcat/engine";
import { renderFrame } from "../../site/src/slugcat/renderer";
import { loadSlugcatRuntime, type SlugcatApi } from "../../site/src/slugcat/runtime";
import type { FromFrame, ToFrame } from "./protocol";
import { listSkins, loadSkinsInto, SKINS_VERSION_KEY, type LoadedSkin } from "./skins";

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
let wanted: KeyedSlugcat[] = [];
// Slugcats in the simulation, by key (as in the website's engine).
const live = new Map<string, SlugcatSpec & { id: number }>();
// Bodies to put in place (from another tab) once their Slugcat exists.
const pendingPlace = new Map<string, number[]>();
// The skins loaded into the simulation, by id.
const loadedSkins = new Map<string, LoadedSkin>();

const post = (message: FromFrame) => port?.postMessage(message);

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
      if (spec.skin) api.SetPetSkin(id, spec.skin);
      live.set(spec.key, { id, slugcat: spec.slugcat, size: spec.size, pup: spec.pup, skin: spec.skin });
      const motion = pendingPlace.get(spec.key);
      if (motion) api.SetPetMotion(id, motion);
      pendingPlace.delete(spec.key);
      continue;
    }
    if (pet.slugcat !== spec.slugcat) api.SetSlugcat(pet.id, (pet.slugcat = spec.slugcat));
    if (pet.size !== spec.size) api.SetSize(pet.id, (pet.size = spec.size));
    if (pet.pup !== spec.pup) api.SetPup(pet.id, (pet.pup = spec.pup));
    if ((pet.skin ?? "") !== (spec.skin ?? "")) api.SetPetSkin(pet.id, (pet.skin = spec.skin) ?? "");
  }
}

/** Loads the skins from the extension's database (again, after they change), then reapplies them. */
// One load at a time: changes that come in during a load wait for it.
let skinsLoading: Promise<void> = Promise.resolve();
function loadSkins(): Promise<void> {
  skinsLoading = skinsLoading.then(async () => {
    if (!api || !atlases) return;
    try {
      await loadSkinsInto(api, atlases, await listSkins(), loadedSkins);
    } catch (error) {
      console.warn("Slugcat skins couldn't be loaded:", error);
    }
    for (const pet of live.values()) api.SetPetSkin(pet.id, pet.skin ?? "");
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
    await loadSkins();
    reconcile();
    requestAnimationFrame(tick);
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area === "local" && SKINS_VERSION_KEY in changes) void loadSkins();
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
