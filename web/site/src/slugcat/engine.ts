// Framework-free Slugcat overlay: loads the runtime, measures terrain, runs
// the frame loop and handles the pointer. Used by the React wrapper
// (SlugcatLayer.tsx) and by the standalone script (embed.ts -> slugcat.js).
import { AtlasImages } from "./atlas";
import { loadConfig } from "./config";
import { renderFrame } from "./renderer";
import { DEFAULT_MAX_PETS, loadSlugcatRuntime, type SlugcatApi } from "./runtime";
import { SoundPlayer } from "./sound";

export type SlugcatId =
  | "white" | "yellow" | "red" | "gourmand"
  | "artificer" | "spearmaster" | "rivulet" | "saint" | "inv" | "watcher";
export type SlugcatSize = "Small" | "Normal" | "Large";

export const SLUGCAT_IDS: readonly SlugcatId[] =
  ["white", "yellow", "red", "gourmand", "artificer", "spearmaster", "rivulet", "saint", "inv", "watcher"];
export const SLUGCAT_SIZES: readonly SlugcatSize[] = ["Small", "Normal", "Large"];

// The in-game names of the three base-game Slugcats, accepted as well.
const ALIASES: Record<string, SlugcatId> = { survivor: "white", monk: "yellow", hunter: "red" };

/** "saint", "Saint" or "survivor" -> SlugcatId; undefined if unknown. */
export function parseSlugcatId(name: string): SlugcatId | undefined {
  const lower = name.trim().toLowerCase();
  return ALIASES[lower] ?? SLUGCAT_IDS.find((id) => id === lower);
}

/** "large" or "Large" -> SlugcatSize; undefined if unknown. */
export function parseSlugcatSize(name: string): SlugcatSize | undefined {
  const lower = name.trim().toLowerCase();
  return SLUGCAT_SIZES.find((size) => size.toLowerCase() === lower);
}

/**
 * Elements with this attribute are terrain: their top is a ledge, their sides
 * are walls. Set it to "circle" (or "ellipse") for a round element: the
 * Slugcat then walks over the round outline instead of the bounding box.
 */
export const TERRAIN_ATTRIBUTE = "data-slugcat-terrain";

/** Height of the horizontal slices that approximate round terrain, in CSS px. */
const ROUND_SLICE_HEIGHT = 8;

/**
 * Appends a round element as thin horizontal slices whose outer corners lie on
 * its outline (the collision world only knows rectangles). Slices of one
 * element get ids derived from its id, so they stay stable frame to frame and
 * move together if the element moves. `left`/`top` are page pixels.
 */
export function pushRoundTerrain(out: number[], id: number, left: number, top: number, r: DOMRect): void {
  const rx = r.width / 2, ry = r.height / 2;
  const cx = left + rx, cy = top + ry;
  const count = Math.ceil(r.height / ROUND_SLICE_HEIGHT);
  for (let k = 0; k < count; k++) {
    const y0 = top + k * ROUND_SLICE_HEIGHT;
    const y1 = Math.min(top + r.height, y0 + ROUND_SLICE_HEIGHT);
    // Use the slice edge farther from the center, so the slice stays inside
    // the shape and its corners sit on the outline (tops step up the dome).
    const edgeY = Math.abs(y0 - cy) > Math.abs(y1 - cy) ? y0 : y1;
    const t = (edgeY - cy) / ry;
    const half = rx * Math.sqrt(Math.max(0, 1 - t * t));
    if (half < 1) continue;
    const sliceTop = Math.round(y0);
    out.push(1_000_000 + id * 1000 + k, Math.round(cx - half), sliceTop,
      Math.max(1, Math.round(2 * half)), Math.max(1, Math.round(y1) - sliceTop));
  }
}

/** An element to treat as terrain; round ones are walked over their outline (circle/ellipse). */
export interface TerrainElement {
  element: Element;
  round: boolean;
}

/** One Slugcat's look. */
export interface SlugcatSpec {
  slugcat: SlugcatId;
  size: SlugcatSize;
  /** Slugpup look (needs the More Slugcats atlas; see ReadyInfo.pupAvailable). */
  pup: boolean;
}

/** A Slugcat plus the key that identifies it (like a React key). */
export interface KeyedSlugcat extends SlugcatSpec {
  key: string;
}

export interface ReadyInfo {
  /** Whether the Slugpup look can be used (More Slugcats sprites are loaded). */
  pupAvailable: boolean;
  /** The Slugcat cap ("maxSlugcats" in the config file, default 8). */
  maxSlugcats: number;
}

export interface StartOptions {
  /** URL of the slugcat folder (holding _framework/ and atlas/), ending in "/". */
  baseUrl: string;
  /** Optional config file URL (maxSlugcats, abilityRest, dropOff, sound); none keeps the defaults. */
  configUrl?: string | null;
  /** Slugcats bump into each other instead of passing through (default false). */
  collide?: boolean;
  /**
   * Sound effects on or off; overrides "sound.enabled" in the config (off by
   * default). Needs the sound/ folder next to _framework/. Nothing is
   * downloaded until sound is on and the visitor has clicked or pressed a key.
   */
  sound?: boolean;
  /**
   * Pixel grid mode (default false): every Slugcat is drawn 1:1 in Rain World
   * pixels and enlarged by a whole number of device pixels, so all of it,
   * rotated limbs included, sits on one even pixel grid as in the game. The
   * sizes become whole numbers of device pixels per Rain World pixel (see
   * pixelGridScales), so they're slightly bigger or smaller than usual.
   */
  pixelGrid?: boolean;
  /** z-index of the overlay canvas (default 1000). */
  zIndex?: number;
  /** Status text for the page to show: loading, a problem, or "" when running. */
  onStatus?: (message: string) => void;
}

export interface SlugcatController {
  /** Resolves once the simulation is running; rejects if it fails to start. */
  readonly ready: Promise<ReadyInfo>;
  /** Adds a Slugcat; returns its key, or null if the cap is reached or the name is unknown. */
  add(slugcat: SlugcatId | string, options?: Partial<Omit<SlugcatSpec, "slugcat">>): string | null;
  /** Changes a Slugcat's character, size or pup look. */
  update(key: string, changes: Partial<SlugcatSpec>): void;
  remove(key: string): void;
  removeAll(): void;
  /** Replaces the whole list (keys that stay keep their Slugcat). */
  set(list: readonly KeyedSlugcat[]): void;
  /** The current Slugcats, oldest first. */
  list(): KeyedSlugcat[];
  setCollide(enabled: boolean): void;
  /** Sound effects on or off (see StartOptions.sound). */
  setSound(enabled: boolean): void;
  /** Sound volume, 0..1 (default "sound.volume" in the config, else 0.5). */
  setSoundVolume(volume: number): void;
  /** Pixel grid mode on or off (see StartOptions.pixelGrid). */
  setPixelGrid(enabled: boolean): void;
  /** Removes the overlay and stops the simulation. */
  destroy(): void;
}

/** The usual CSS pixels per Rain World pixel of Small, Normal and Large (SlugcatSize.cs). */
const SIZE_SCALES = [1080 / 768, (1080 / 768 + 2.2) / 2, 2.2] as const;

/**
 * Pixel grid mode's CSS pixels per Rain World pixel for Small, Normal and
 * Large: the nearest whole numbers of device pixels to the usual scales, each
 * size at least one more than the one before (1, 2 and 3 device pixels on a
 * standard screen).
 */
export function pixelGridScales(dpr: number): [number, number, number] {
  const small = Math.max(1, Math.round(SIZE_SCALES[0] * dpr));
  const normal = Math.max(small + 1, Math.round(SIZE_SCALES[1] * dpr));
  const large = Math.max(normal + 1, Math.round(SIZE_SCALES[2] * dpr));
  return [small / dpr, normal / dpr, large / dpr];
}

interface LivePet extends SlugcatSpec {
  id: number; // id in the C# simulation
}

// Atlases are registered with the (page-wide) runtime once, even if the
// overlay is started twice (React Strict Mode does that in development).
let atlasesLoading: Promise<AtlasImages> | null = null;

/**
 * Starts the Slugcat overlay: a full-viewport canvas on top of the page,
 * with clicks passing through except on a Slugcat (which can be picked up).
 * Slugcats can be added right away; they appear once the runtime is loaded.
 */
export function startSlugcats(options: StartOptions): SlugcatController {
  const desired = new Map<string, SlugcatSpec>();
  const live = new Map<string, LivePet>();
  let api: SlugcatApi | null = null;
  let maxSlugcats = DEFAULT_MAX_PETS;
  let collide = options.collide ?? false;
  let pixelGrid = options.pixelGrid ?? false;
  let scalesForDpr = 0; // the devicePixelRatio the size scales were last set for (0: defaults)
  /** Sets the sizes' scales for the mode and the screen's pixel density. */
  const applySizeScales = () => {
    const dpr = window.devicePixelRatio || 1;
    const wanted = pixelGrid ? dpr : 0;
    if (!api || wanted === scalesForDpr) return;
    scalesForDpr = wanted;
    if (pixelGrid) api.SetSizeScales(...pixelGridScales(dpr));
    else api.SetSizeScales(0, 0, 0);
  };
  // Sound: requests made before the config loads win over its defaults.
  let player: SoundPlayer | null = null;
  let soundWanted: boolean | undefined = options.sound;
  let soundVolume: number | undefined;
  let destroyed = false;
  let frame = 0;
  let nextKey = 1;
  const removers: Array<() => void> = [];
  const status = (message: string) => {
    if (!destroyed) options.onStatus?.(message);
  };
  const on = <K extends keyof WindowEventMap>(
    type: K, listener: (e: WindowEventMap[K]) => void, listenerOptions?: AddEventListenerOptions,
  ) => {
    window.addEventListener(type, listener, listenerOptions);
    removers.push(() => window.removeEventListener(type, listener, listenerOptions));
  };

  const canvas = document.createElement("canvas");
  canvas.setAttribute("aria-hidden", "true");
  canvas.style.cssText = "position:fixed;inset:0;width:100vw;height:100vh;pointer-events:none";
  canvas.style.zIndex = String(options.zIndex ?? 1000);
  document.body.appendChild(canvas);

  // Make the simulation match `desired`: spawn new keys, remove missing ones,
  // and apply character/size/pup changes to the rest.
  const reconcile = () => {
    if (!api || destroyed) return;
    for (const [key, pet] of live) {
      if (!desired.has(key)) {
        api.RemovePet(pet.id);
        live.delete(key);
      }
    }
    for (const [key, spec] of desired) {
      const pet = live.get(key);
      if (!pet) {
        // Drop in from the top, somewhere in the middle half of the window.
        const x = window.innerWidth * (0.25 + Math.random() * 0.5);
        const id = api.AddPet(spec.slugcat, x, 60, (Math.random() * 2 ** 31) | 0);
        if (id === 0) continue; // maxSlugcats reached
        api.SetSize(id, spec.size);
        if (spec.pup) api.SetPup(id, true);
        live.set(key, { id, ...spec });
        continue;
      }
      if (pet.slugcat !== spec.slugcat) api.SetSlugcat(pet.id, (pet.slugcat = spec.slugcat));
      if (pet.size !== spec.size) api.SetSize(pet.id, (pet.size = spec.size));
      if (pet.pup !== spec.pup) api.SetPup(pet.id, (pet.pup = spec.pup));
    }
    // So sound can fetch the ability sounds and meows of exactly these characters.
    player?.setCharacters([...live.values()].map(({ slugcat, pup }) => ({ slugcat, pup })));
  };

  let resolveReady!: (info: ReadyInfo) => void;
  let rejectReady!: (error: unknown) => void;
  const ready = new Promise<ReadyInfo>((resolve, reject) => {
    resolveReady = resolve;
    rejectReady = reject;
  });
  ready.catch(() => {}); // failures are reported through onStatus and the console

  status("Loading Slugcat…");
  (async () => {
    const runtime = await loadSlugcatRuntime(options.baseUrl);
    atlasesLoading ??= AtlasImages.load(runtime, options.baseUrl);
    const atlases = await atlasesLoading;
    const config = await loadConfig(runtime, options.configUrl ?? null);
    if (destroyed) return;
    const ctx = canvas.getContext("2d")!;

    runtime.Initialize(window.innerWidth, window.innerHeight);
    runtime.SetViewport(window.scrollX, window.scrollY, window.innerWidth, window.innerHeight);
    runtime.SetPetCollision(collide);
    api = runtime;
    applySizeScales();
    maxSlugcats = config.maxSlugcats;
    // Slugcats added before the config loaded were checked against the
    // default cap; drop the newest ones beyond the configured cap.
    if (desired.size > maxSlugcats) {
      const extra = [...desired.keys()].slice(maxSlugcats);
      for (const key of extra) desired.delete(key);
      console.warn(`Slugcats: only ${maxSlugcats} allowed ("maxSlugcats" in the config); skipped ${extra.length}.`);
    }
    reconcile();
    // Debug handle for the browser console, e.g. slugcatDebug.states()
    // -> { key: [centerX, centerY, standingOnElementId, isGrabbed, aiBehavior, opacity], ... }
    (window as unknown as { slugcatDebug: unknown }).slugcatDebug = {
      api: runtime,
      states: () => Object.fromEntries(
        [...live].map(([key, pet]) => [key, Array.from(runtime.GetPetState(pet.id))])),
    };
    status(atlases.count > 0 ? "" : "No atlases found: drawing the procedural Slugcat.");
    player = new SoundPlayer(runtime, options.baseUrl);
    player.setCharacters([...live.values()].map(({ slugcat, pup }) => ({ slugcat, pup })));
    player.setVolume(soundVolume ?? config.sound.volume);
    player.setEnabled(soundWanted ?? config.sound.enabled);
    resolveReady({ pupAvailable: runtime.CanUsePup(), maxSlugcats });

    // Canvas in device pixels so sprites stay crisp on high-DPI screens.
    let dpr = 1;
    const resize = () => {
      dpr = window.devicePixelRatio || 1;
      canvas.width = Math.round(window.innerWidth * dpr);
      canvas.height = Math.round(window.innerHeight * dpr);
      applySizeScales(); // zooming or another screen changes the pixel density
    };
    resize();
    on("resize", resize);

    // Pointer: tracked so the Slugcats can notice and follow it, and used for picking up.
    let pointerX = 0, pointerY = 0, buttons = 0, pressed = false, dragging = false;
    const track = (e: PointerEvent) => {
      pointerX = e.clientX;
      pointerY = e.clientY;
      buttons = e.buttons;
    };
    on("pointermove", track, { passive: true });
    on("pointerdown", (e) => {
      track(e);
      pressed = true;
      runtime.SetPointer(pointerX, pointerY, (buttons & 1) !== 0, (buttons & 2) !== 0, true);
      if (e.button === 0 && runtime.PointerDown(e.clientX, e.clientY)) {
        dragging = true;
        e.preventDefault(); // no text selection or focus change while carrying it
      }
    }, { capture: true });
    const release = (e: PointerEvent) => {
      track(e);
      if (dragging) runtime.PointerUp();
      dragging = false;
    };
    on("pointerup", release, { capture: true });
    on("pointercancel", release, { capture: true });
    on("selectstart", (e) => { if (dragging) e.preventDefault(); });

    // Stable numeric ids for terrain elements across frames.
    const ids = new WeakMap<Element, number>();
    let nextId = 1;
    const terrain: number[] = [];
    // Terrain is sent in page coordinates (viewport rect + scroll), which
    // don't change when the page scrolls: scrolling moves the camera and
    // the floor (the viewport bottom), never the ledges.
    const collectTerrain = () => {
      terrain.length = 0;
      const sx = window.scrollX, sy = window.scrollY;
      const nodes = document.querySelectorAll(`[${TERRAIN_ATTRIBUTE}]`);
      // Front to back: elements later in the document paint on top.
      for (let k = nodes.length - 1; k >= 0; k--) {
        const node = nodes[k];
        const r = node.getBoundingClientRect();
        if (r.width < 1 || r.height < 1) continue;
        let id = ids.get(node);
        if (id === undefined) ids.set(node, (id = nextId++));
        const shape = node.getAttribute(TERRAIN_ATTRIBUTE);
        const left = r.left + sx, top = r.top + sy;
        if (shape === "circle" || shape === "ellipse") pushRoundTerrain(terrain, id, left, top, r);
        else terrain.push(id, Math.round(left), Math.round(top), Math.round(r.width), Math.round(r.height));
      }
    };

    // The same rectangles in viewport pixels, [x, y, width, height, ...], for
    // the renderer to hide the buried part of spears lodged in terrain.
    const terrainRects: number[] = [];
    const viewportTerrain = () => {
      terrainRects.length = 0;
      const sx = window.scrollX, sy = window.scrollY;
      for (let k = 0; k + 4 < terrain.length; k += 5)
        terrainRects.push(terrain[k + 1] - sx, terrain[k + 2] - sy, terrain[k + 3], terrain[k + 4]);
      return terrainRects;
    };

    let last = performance.now();
    const tick = (time: number) => {
      const elapsed = (time - last) / 1000;
      last = time;
      collectTerrain();
      runtime.SetElements(terrain);
      runtime.SetViewport(window.scrollX, window.scrollY, window.innerWidth, window.innerHeight);
      runtime.SetPointer(pointerX, pointerY, (buttons & 1) !== 0, (buttons & 2) !== 0, pressed);
      pressed = false;
      renderFrame(ctx, runtime.Frame(elapsed, time / 1000), atlases, dpr, viewportTerrain(), pixelGrid);
      player?.frame();
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
  })().catch((error: unknown) => {
    console.error(error);
    status(`Slugcat failed to start: ${error instanceof Error ? error.message : error}`);
    rejectReady(error);
  });

  return {
    ready,
    add(slugcat, spec = {}) {
      const id = parseSlugcatId(slugcat);
      if (!id) {
        console.warn(`Unknown Slugcat "${slugcat}" (known: ${SLUGCAT_IDS.join(", ")}, survivor, monk, hunter).`);
        return null;
      }
      if (desired.size >= maxSlugcats) return null;
      const key = `slugcat-${nextKey++}`;
      desired.set(key, { slugcat: id, size: spec.size ?? "Normal", pup: spec.pup ?? false });
      reconcile();
      return key;
    },
    update(key, changes) {
      const spec = desired.get(key);
      if (!spec) return;
      desired.set(key, { ...spec, ...changes });
      reconcile();
    },
    remove(key) {
      desired.delete(key);
      reconcile();
    },
    removeAll() {
      desired.clear();
      reconcile();
    },
    set(list) {
      desired.clear();
      for (const { key, slugcat, size, pup } of list) desired.set(key, { slugcat, size, pup });
      reconcile();
    },
    list() {
      return [...desired].map(([key, spec]) => ({ key, ...spec }));
    },
    setCollide(enabled) {
      collide = enabled;
      api?.SetPetCollision(enabled);
    },
    setSound(enabled) {
      soundWanted = enabled;
      player?.setEnabled(enabled);
    },
    setSoundVolume(volume) {
      soundVolume = volume;
      player?.setVolume(volume);
    },
    setPixelGrid(enabled) {
      pixelGrid = enabled;
      applySizeScales();
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      cancelAnimationFrame(frame);
      removers.forEach((remove) => remove());
      api?.SetSound(false);
      player?.destroy();
      player = null;
      // Clear the simulation so a later start begins empty.
      if (api) for (const pet of live.values()) api.RemovePet(pet.id);
      live.clear();
      api = null;
      canvas.remove();
    },
  };
}
