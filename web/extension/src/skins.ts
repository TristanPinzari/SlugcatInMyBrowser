// Dress My Slugcat (DMS) skins for the extension: reading them from a folder
// the user picks (options.ts), keeping them in the extension's own database
// (IndexedDB: only the extension can read it; nothing is uploaded), and
// loading them into the simulation (frame.ts), where each Slugcat can wear one.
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
  added: number;
}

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

/** JSON as skin makers write it: trailing commas and // comments are allowed. */
function looseJson(text: string): unknown {
  const cleaned = text.replace(/^﻿/, "").replace(/^\s*\/\/.*$/gm, "").replace(/,(\s*[}\]])/g, "$1");
  return JSON.parse(cleaned);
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
