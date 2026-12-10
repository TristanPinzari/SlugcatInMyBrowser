// Dress My Slugcat (DMS) skins for the extension: reading them from a folder
// the user picks (options.ts), keeping them in the extension's own database
// (IndexedDB: only the extension can read it; nothing is uploaded), and
// loading them into the simulation (frame.ts); and looks, made on the options
// page as in DMS (per body part, the skin it's drawn from and its color, and
// the tail's shape), which are what Slugcats wear.
//
// A DMS skin is a folder with a metadata.json (id, name, author, default
// colors) and sprite sheets: .png images with .txt sprite lists, whose sprites
// use the game's names (HeadA0, BodyA, PlayerArm3, LegsA2, TailTexture, ...;
// asymmetric parts also as LeftHeadA0 / RightHeadA0). A folder of sprite
// sheets without a metadata.json (e.g. a mod's atlases) works as one skin too.
import type { AtlasImages } from "../../site/src/slugcat/atlas";
import type { SlugcatApi } from "../../site/src/slugcat/runtime";

export interface StoredSkin {
  id: string;
  name: string;
  author: string;
  /** The picked folder it came from, for the list. */
  source: string;
  sheets: Array<{ name: string; png: Blob; list: string }>;
  /** Default colors by DMS part (e.g. BODY, TAIL), as #rrggbb. */
  colors: Record<string, string>;
  /** The body parts it fully provides (DMS names). */
  parts: string[];
  /** Its default tail shape (metadata.json "defaults" → "tail"), if it has one. */
  tail?: TailShape;
  added: number;
}

/** A tail shape, as Dress My Slugcat's sliders give it. */
export interface TailShape {
  /** Segments, 2 to 15 (the game's tails have 4). */
  length: number;
  /** 0.1 to 10: higher keeps the tail wide further along. */
  wideness: number;
  /** 0.1 to 1.5: higher bulges the middle. */
  roundness: number;
}
export const TAIL_DEFAULT: TailShape = { length: 4, wideness: 1, roundness: 0.1 };
export const TAIL_RANGES: Record<keyof TailShape, { min: number; max: number; step: number }> = {
  length: { min: 2, max: 15, step: 1 },
  wideness: { min: 0.1, max: 10, step: 0.1 },
  roundness: { min: 0.1, max: 1.5, step: 0.05 },
};

/**
 * A look: per body part (DMS names), the skin it's drawn from (none: the
 * game's) and its color (none: the skin's default, or the Slugcat's own); and
 * the tail's shape (none: the tail skin's default shape if it has one, else
 * the character's own tail); and whether the tail skin's texture is drawn as
 * DMS's asymmetric tail (WebLook.AsymmetricTail).
 */
export interface Look {
  id: string;
  name: string;
  parts: Record<string, { skin?: string; color?: string }>;
  tail?: TailShape;
  asymmetricTail?: boolean;
}

/** DMS's built-in empty sheet, as a part's skin: the part isn't drawn. */
export const EMPTY_SKIN = "dressmyslugcat.empty";

/** chrome.storage.local key holding the looks (Look[]). */
export const LOOKS_KEY = "looks";
/** A Slugcat's `skin` setting is a skin's id, or this followed by a look's id. */
export const LOOK_PREFIX = "look:";

/** Bumped in chrome.storage.local whenever the skins change, so open pages reload them. */
export const SKINS_VERSION_KEY = "skinsVersion";

// --- DMS body parts (the same lists as web/SlugcatWasm/WebSkin.cs DmsParts) ---

const range = (prefix: string, count: number) => Array.from({ length: count }, (_, i) => prefix + i);
const PARTS: Record<string, string[]> = {
  HEAD: range("HeadA", 18),
  FACE: [...range("FaceA", 9), ...range("FaceB", 9), "FaceDead", "FaceStunned"],
  BODY: ["BodyA"],
  ARMS: [...range("PlayerArm", 13), "OnTopOfTerrainHand", "OnTopOfTerrainHand2"],
  HIPS: ["HipsA"],
  LEGS: [...range("LegsA", 7), "LegsAAir0", "LegsAAir1", ...range("LegsAClimbing", 7), ...range("LegsACrawling", 6),
    ...range("LegsAOnPole", 7), "LegsAPole", "LegsAVerticalPole", "LegsAWall"],
  TAIL: ["TailTexture"],
  FACESCAR: ["MushroomA"],
  GILLS: ["LizardScaleA3", "LizardScaleB3"],
  TAILSPECKLES: ["tinyStar"],
  ASCENSION: ["guardEye", "WormEye"],
  PIXEL: ["pixel"],
};
const PART_NAMES: Record<string, string> = {
  HEAD: "head", FACE: "face", BODY: "body", ARMS: "arms", HIPS: "hips", LEGS: "legs", TAIL: "tail",
  FACESCAR: "face scar", GILLS: "gills", TAILSPECKLES: "tail speckles", ASCENSION: "ascension", PIXEL: "pixel",
};

/** DMS's body parts, in the order DMS lists them. */
export const PART_IDS = Object.keys(PARTS);
/** The parts a look can color (the others are drawn by the game in their own colors). */
export const COLOR_PARTS = ["HEAD", "FACE", "BODY", "ARMS", "HIPS", "LEGS", "TAIL"];

/** A part's name for people ("head", "legs", ...). */
export function partName(part: string): string {
  return PART_NAMES[part] ?? part.toLowerCase();
}

/** The parts a set of sprite names fully provides (plain, or as Left/Right pairs). */
function partsOf(names: Iterable<string>): string[] {
  const plain = new Set<string>(), left = new Set<string>(), right = new Set<string>();
  for (let name of names) {
    name = name.replace(/\.png$/i, "").toLowerCase();
    if (name.startsWith("left") && name.length > 4) left.add(name.slice(4));
    else if (name.startsWith("right") && name.length > 5) right.add(name.slice(5));
    else plain.add(name);
  }
  return Object.keys(PARTS).filter((part) => PARTS[part].every((sprite) => {
    const key = sprite.toLowerCase();
    return plain.has(key) || (left.has(key) && right.has(key));
  }));
}

// --- Reading a picked folder ---

/**
 * JSON as skin makers write it (and DMS reads it): trailing commas, // comments
 * and a missing comma at the end of a line are allowed.
 */
function looseJson(text: string): unknown {
  const cleaned = text.replace(/^﻿/, "").replace(/^\s*\/\/.*$/gm, "").replace(/,(\s*[}\]])/g, "$1");
  try {
    return JSON.parse(cleaned);
  } catch (error) {
    // A value, then a new line starting the next "key" or value with no comma between.
    const commas = cleaned.replace(/(["\d\]}]|true|false|null)([ \t]*\r?\n\s*)(["{[])/g, "$1,$2$3");
    if (commas === cleaned) throw error;
    return JSON.parse(commas);
  }
}

/** A sprite list's frames object, or null if the text isn't a sprite list. */
function framesOf(text: string): Record<string, Record<string, unknown>> | null {
  try {
    const json = looseJson(text) as { frames?: unknown };
    return json && typeof json.frames === "object" && json.frames !== null
      ? (json.frames as Record<string, Record<string, unknown>>) : null;
  } catch {
    return null;
  }
}

/** "#rrggbb" from DMS's color values ("#RRGGBB", "RRGGBB", "#RRGGBBAA"), or null. */
function hexColor(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const hex = value.trim().replace(/^#/, "");
  return /^[0-9a-f]{6}([0-9a-f]{2})?$/i.test(hex) ? `#${hex.slice(0, 6).toLowerCase()}` : null;
}

/** Default colors from metadata.json: any object under a part's name with a "color". */
function colorsOf(metadata: unknown): Record<string, string> {
  const colors: Record<string, string> = {};
  const visit = (value: unknown) => {
    if (!value || typeof value !== "object") return;
    for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
      const part = key.toUpperCase();
      if (part in PARTS && child && typeof child === "object") {
        const color = hexColor((child as Record<string, unknown>).color);
        if (color) colors[part] = color;
      }
      visit(child);
    }
  };
  visit(metadata);
  return colors;
}

/** The value under a key, any letter case. */
function entry(value: unknown, key: string): unknown {
  if (!value || typeof value !== "object") return undefined;
  const found = Object.keys(value).find((k) => k.toLowerCase() === key);
  return found === undefined ? undefined : (value as Record<string, unknown>)[found];
}

/**
 * The default tail shape from metadata.json ("defaults": {"tail": {"length",
 * "wideness", "roundness"}}). As in DMS: none if all three are missing or 0,
 * and a missing or 0 one takes the usual value.
 */
function tailOf(metadata: unknown): TailShape | undefined {
  const tail = entry(entry(metadata, "defaults"), "tail");
  const value = (key: keyof TailShape) => {
    const n = entry(tail, key);
    return typeof n === "number" && Number.isFinite(n) && n !== 0 ? n : 0;
  };
  const shape = { length: value("length"), wideness: value("wideness"), roundness: value("roundness") };
  if (shape.length === 0 && shape.wideness === 0 && shape.roundness === 0) return undefined;
  return clampTail({
    length: shape.length || TAIL_DEFAULT.length,
    wideness: shape.wideness || TAIL_DEFAULT.wideness,
    roundness: shape.roundness || TAIL_DEFAULT.roundness,
  });
}

/** A tail shape within DMS's ranges (and a whole number of segments). */
export function clampTail(shape: TailShape): TailShape {
  const clamp = (key: keyof TailShape) => {
    const { min, max } = TAIL_RANGES[key];
    const n = Number.isFinite(shape[key]) ? shape[key] : TAIL_DEFAULT[key];
    return Math.min(max, Math.max(min, key === "length" ? Math.round(n) : n));
  };
  return { length: clamp("length"), wideness: clamp("wideness"), roundness: clamp("roundness") };
}

const dirOf = (path: string) => path.slice(0, Math.max(0, path.lastIndexOf("/")));
const baseOf = (path: string) => path.slice(path.lastIndexOf("/") + 1).replace(/\.[^.]+$/, "");

/**
 * The skins in a picked folder (files from <input type="file" webkitdirectory>):
 * every folder with a metadata.json is a skin (a pack can hold many), with the
 * sprite sheets beside it. A folder without any metadata.json is one skin made
 * of all its sprite sheets. Returns the skins, and notes on what was skipped.
 */
export async function readSkinFolder(files: File[]): Promise<{ skins: StoredSkin[]; notes: string[] }> {
  const notes: string[] = [];
  const byPath = new Map(files.map((file) => [file.webkitRelativePath || file.name, file]));
  const root = (files[0]?.webkitRelativePath || "").split("/")[0] || "skin";

  // Sprite sheets: a .png with a .txt (or .json) sprite list of the same name.
  const sheetsIn = async (folder: string | null) => {
    const sheets: StoredSkin["sheets"] = [];
    for (const [path, file] of byPath) {
      if (!/\.png$/i.test(path) || (folder !== null && dirOf(path) !== folder)) continue;
      const stem = path.replace(/\.png$/i, "");
      const listFile = byPath.get(stem + ".txt") ?? byPath.get(stem + ".json");
      if (!listFile) continue;
      const list = await listFile.text();
      if (!framesOf(list)) {
        notes.push(`${listFile.webkitRelativePath || listFile.name}: not a sprite list, skipped.`);
        continue;
      }
      sheets.push({ name: baseOf(path), png: file, list });
    }
    return sheets;
  };
  const namesIn = (sheets: StoredSkin["sheets"]) => sheets.flatMap((sheet) => Object.keys(framesOf(sheet.list) ?? {}));

  const skins: StoredSkin[] = [];
  const metadataFiles = [...byPath.keys()].filter((path) => /(^|\/)metadata\.json$/i.test(path));
  for (const path of metadataFiles) {
    let metadata: Record<string, unknown>;
    try {
      metadata = looseJson(await byPath.get(path)!.text()) as Record<string, unknown>;
    } catch {
      notes.push(`${path}: couldn't be read, skipped.`);
      continue;
    }
    const folder = dirOf(path);
    const sheets = await sheetsIn(folder);
    const parts = partsOf(namesIn(sheets));
    const name = typeof metadata.name === "string" && metadata.name.trim() ? metadata.name.trim() : baseOf(folder) || root;
    if (parts.length === 0) {
      notes.push(`${name}: no complete body part found (a part needs all of its sprites), skipped.`);
      continue;
    }
    skins.push({
      id: typeof metadata.id === "string" && metadata.id.trim() ? metadata.id.trim() : `${root}/${folder}`,
      name,
      author: typeof metadata.author === "string" ? metadata.author.trim() : "",
      source: folder || root,
      sheets,
      colors: colorsOf(metadata),
      parts,
      tail: tailOf(metadata),
      added: Date.now(),
    });
  }

  if (metadataFiles.length === 0) {
    const sheets = await sheetsIn(null);
    const parts = partsOf(namesIn(sheets));
    if (sheets.length > 0 && parts.length > 0) {
      skins.push({ id: `folder:${root}`, name: root, author: "", source: root, sheets, colors: {}, parts, added: Date.now() });
    } else if (sheets.length > 0) {
      notes.push(`${root}: has sprite sheets, but no complete body part (a part needs all of its sprites).`);
    }
  }
  if (skins.length === 0 && notes.length === 0)
    notes.push("No skins found: pick a folder with a metadata.json, or with .png sprite sheets and their .txt sprite lists.");
  return { skins, notes };
}

// --- Storage (IndexedDB, the extension's own) ---

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open("slugcat-skins", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("skins", { keyPath: "id" });
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function transaction<T>(mode: IDBTransactionMode, work: (store: IDBObjectStore) => IDBRequest<T> | void): Promise<T | undefined> {
  const db = await openDatabase();
  try {
    return await new Promise<T | undefined>((resolve, reject) => {
      const tx = db.transaction("skins", mode);
      const request = work(tx.objectStore("skins"));
      tx.oncomplete = () => resolve(request ? request.result : undefined);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

export async function listSkins(): Promise<StoredSkin[]> {
  const skins = (await transaction<StoredSkin[]>("readonly", (store) => store.getAll())) ?? [];
  return skins.sort((a, b) => a.name.localeCompare(b.name));
}

/** Adds (or replaces, same id) skins, and tells open pages. */
export async function saveSkins(skins: StoredSkin[]): Promise<void> {
  await transaction("readwrite", (store) => {
    for (const skin of skins) store.put(skin);
  });
  await chrome.storage.local.set({ [SKINS_VERSION_KEY]: Date.now() });
}

export async function removeSkin(id: string | null): Promise<void> {
  await transaction("readwrite", (store) => (id === null ? store.clear() : store.delete(id)));
  await chrome.storage.local.set({ [SKINS_VERSION_KEY]: Date.now() });
}

// --- Looks (chrome.storage.local: small, and open pages hear of changes) ---

const isColor = (value: unknown): value is string => typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value);

/** The looks, sorted by name (anything malformed left out). */
export async function listLooks(): Promise<Look[]> {
  const stored = (await chrome.storage.local.get(LOOKS_KEY))[LOOKS_KEY];
  return Array.isArray(stored) ? parseLooks(stored) : [];
}

/** Looks from storage, checked. */
export function parseLooks(stored: unknown[]): Look[] {
  const looks: Look[] = [];
  for (const item of stored) {
    if (!item || typeof item !== "object") continue;
    const { id, name, parts, tail, asymmetricTail } = item as Record<string, unknown>;
    if (typeof id !== "string" || typeof name !== "string") continue;
    const look: Look = { id, name, parts: {} };
    if (parts && typeof parts === "object") {
      for (const [part, choice] of Object.entries(parts as Record<string, unknown>)) {
        if (!PARTS[part] || !choice || typeof choice !== "object") continue;
        const { skin, color } = choice as Record<string, unknown>;
        look.parts[part] = {
          ...(typeof skin === "string" && skin ? { skin } : {}),
          ...(isColor(color) && COLOR_PARTS.includes(part) ? { color: color.toLowerCase() } : {}),
        };
      }
    }
    if (tail && typeof tail === "object") look.tail = clampTail(tail as TailShape);
    if (asymmetricTail === true) look.asymmetricTail = true;
    looks.push(look);
  }
  return looks.sort((a, b) => a.name.localeCompare(b.name));
}

export async function saveLooks(looks: Look[]): Promise<void> {
  await chrome.storage.local.set({ [LOOKS_KEY]: looks });
}

// --- Sharing a look as text ---

const LOOK_CODE_PREFIX = "slugcat-look:";

/**
 * A look as a code to paste anywhere (a message, a post): LOOK_CODE_PREFIX
 * and its name, parts and tail as base64 JSON. It names skins by id, so
 * whoever adds it needs the same skins.
 */
export function lookToCode(look: Look): string {
  const json = JSON.stringify({
    name: look.name, parts: look.parts,
    ...(look.tail ? { tail: look.tail } : {}), ...(look.asymmetricTail ? { asymmetricTail: true } : {}),
  });
  let binary = "";
  for (const byte of new TextEncoder().encode(json)) binary += String.fromCharCode(byte);
  return LOOK_CODE_PREFIX + btoa(binary);
}

/** The look in a pasted code (text around it is ignored), with a new id; null if there's none. */
export function lookFromCode(text: string): Look | null {
  const at = text.indexOf(LOOK_CODE_PREFIX);
  if (at < 0) return null;
  const data = text.slice(at + LOOK_CODE_PREFIX.length).match(/^[A-Za-z0-9+/=]+/)?.[0];
  if (!data) return null;
  try {
    const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
    const json = JSON.parse(new TextDecoder().decode(bytes)) as Record<string, unknown>;
    return parseLooks([{ ...json, id: crypto.randomUUID() }])[0] ?? null;
  } catch {
    return null;
  }
}

/**
 * What a Slugcat wears, for SlugcatWeb.SetPetLook: per part, the skin it's
 * drawn from ("": the game's) and its color (ARGB, 0: the default), and the
 * tail shape (length, wideness, roundness; empty: the character's), and
 * whether it's an asymmetric tail. `choice`
 * is the Slugcat's `skin` setting: LOOK_PREFIX and a look's id; anything else
 * (nothing, or a whole skin's id from before looks) is the game's look.
 */
export function lookFor(
  choice: string | undefined, skins: Array<Pick<StoredSkin, "id" | "parts" | "tail">>, looks: Look[],
): { parts: string[]; skins: string[]; colors: number[]; tail: number[]; asymmetricTail: boolean } {
  const result = {
    parts: [] as string[], skins: [] as string[], colors: [] as number[], tail: [] as number[], asymmetricTail: false,
  };
  // (Only looks: a whole skin is worn through a look made from it.)
  if (!choice?.startsWith(LOOK_PREFIX)) return result;
  const look = looks.find((l) => l.id === choice.slice(LOOK_PREFIX.length));
  if (!look) return result;
  for (const [part, { skin, color }] of Object.entries(look.parts)) {
    const hidden = skin === EMPTY_SKIN;
    const from = skin && !hidden ? skins.find((s) => s.id === skin && s.parts.includes(part)) : undefined;
    if (!from && !color && !hidden) continue;
    result.parts.push(part);
    result.skins.push(hidden ? EMPTY_SKIN : from?.id ?? "");
    result.colors.push(color ? (0xff000000 | parseInt(color.slice(1), 16)) | 0 : 0);
  }
  const tailSkin = skins.find((s) => s.id === look.parts.TAIL?.skin && s.parts.includes("TAIL"));
  const tail = look.tail ?? tailSkin?.tail;
  if (tail) result.tail = [tail.length, tail.wideness, tail.roundness];
  result.asymmetricTail = look.asymmetricTail === true;
  return result;
}

// --- Loading into the simulation ---

/** Whether a sprite's pixels are colored (not just white/grays): it keeps its own colors. */
function isAuthored(pixels: Uint8ClampedArray, imageWidth: number, x: number, y: number, w: number, h: number): boolean {
  for (let row = y; row < y + h; row++) {
    for (let col = x; col < x + w; col++) {
      const p = (row * imageWidth + col) * 4;
      if (pixels[p + 3] < 16) continue;
      const max = Math.max(pixels[p], pixels[p + 1], pixels[p + 2]), min = Math.min(pixels[p], pixels[p + 1], pixels[p + 2]);
      if (max - min > 12) return true; // (a little leeway for gray antialiasing)
    }
  }
  return false;
}

const numberOf = (value: unknown, key: string): number => {
  const n = (value as Record<string, unknown> | undefined)?.[key];
  return typeof n === "number" ? Math.round(n) : NaN;
};

/** A skin in the simulation: when it was added (to notice it being replaced) and its sheets' atlas indices. */
export interface LoadedSkin {
  added: number;
  atlases: number[];
}

/**
 * Makes the simulation's skins match `skins`: loads the new and replaced
 * ones (their sheets become extra atlas images), removes those no longer
 * there, and frees the images they leave behind; unchanged skins are kept as
 * they are. Sprites stored rotated in their sheet are left out (skins don't
 * use them).
 */
export async function loadSkinsInto(
  api: SlugcatApi, atlases: AtlasImages, skins: StoredSkin[], loaded: Map<string, LoadedSkin>,
): Promise<void> {
  for (const [id, old] of [...loaded]) {
    const skin = skins.find((s) => s.id === id);
    if (skin && skin.added === old.added) continue;
    if (!skin) api.RemoveSkin(id);
    for (const index of old.atlases) atlases.clearImage(index);
    loaded.delete(id);
  }
  for (const skin of skins) {
    if (loaded.has(skin.id)) continue;
    const indices: number[] = [];
    api.BeginSkin(skin.id);
    for (const sheet of skin.sheets) {
      const frames = framesOf(sheet.list);
      if (!frames) continue;
      let bitmap: ImageBitmap;
      try {
        bitmap = await createImageBitmap(sheet.png);
      } catch {
        continue;
      }
      const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
      const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
      ctx.drawImage(bitmap, 0, 0);
      const pixels = ctx.getImageData(0, 0, bitmap.width, bitmap.height).data;
      const names: string[] = [], rects: number[] = [], authored: number[] = [];
      for (const [name, record] of Object.entries(frames)) {
        if (record.rotated === true) continue;
        const fx = numberOf(record.frame, "x"), fy = numberOf(record.frame, "y");
        const fw = numberOf(record.frame, "w"), fh = numberOf(record.frame, "h");
        if (![fx, fy, fw, fh].every(Number.isFinite) || fw <= 0 || fh <= 0 || fx < 0 || fy < 0 ||
          fx + fw > bitmap.width || fy + fh > bitmap.height) continue;
        const source = record.spriteSourceSize ?? { x: 0, y: 0, w: fw, h: fh };
        const size = record.sourceSize ?? { w: fw, h: fh };
        const sx = numberOf(source, "x"), sy = numberOf(source, "y");
        const sw = numberOf(size, "w"), sh = numberOf(size, "h");
        if (![sx, sy, sw, sh].every(Number.isFinite)) continue;
        names.push(name);
        rects.push(fx, fy, fw, fh, sx, sy, fw, fh, sw, sh);
        authored.push(isAuthored(pixels, bitmap.width, fx, fy, fw, fh) ? 1 : 0);
      }
      if (names.length === 0) continue;
      const index = api.AddSkinSheet(skin.id, names, rects, authored);
      if (index >= 0) {
        atlases.setImage(index, bitmap);
        indices.push(index);
      }
    }
    for (const [part, color] of Object.entries(skin.colors)) {
      api.SetSkinPartColor(skin.id, part, (0xff000000 | parseInt(color.slice(1), 16)) | 0);
    }
    api.FinishSkin(skin.id);
    loaded.set(skin.id, { added: skin.added, atlases: indices });
  }
}
