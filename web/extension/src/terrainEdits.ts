// Where the terrain editor's changes live: one entry per page in the extension's
// storage ("terrain:" + the page's address), with when it was last used. Old
// entries are pruned so pages you never go back to don't pile up.

/** Storage keys of terrain edits start with this, followed by origin + path. */
export const TERRAIN_KEY_PREFIX = "terrain:";
/** Forget a page's edits when it hasn't been used for this long. */
const MAX_AGE_MS = 60 * 24 * 60 * 60 * 1000; // 60 days
/** And keep at most this many pages (the most recently used). */
const MAX_PAGES = 200;

export interface SavedEdits {
  /** CSS selectors of elements that are always / never terrain. */
  include: string[];
  exclude: string[];
  /** When the edits were last applied to the page (ms since 1970). */
  used: number;
}

/** A stored value as SavedEdits (anything malformed becomes empty). */
export function readEdits(value: unknown): SavedEdits {
  const saved = value as Partial<SavedEdits> | undefined;
  const strings = (list: unknown) => (Array.isArray(list) ? list.filter((s): s is string => typeof s === "string") : []);
  return {
    include: strings(saved?.include),
    exclude: strings(saved?.exclude),
    used: typeof saved?.used === "number" ? saved.used : Date.now(),
  };
}

async function allEdits(): Promise<Array<[string, SavedEdits]>> {
  const everything = await chrome.storage.local.get(null);
  return Object.entries(everything)
    .filter(([key]) => key.startsWith(TERRAIN_KEY_PREFIX))
    .map(([key, value]) => [key, readEdits(value)]);
}

/** Deletes edits not used for 60 days, and all but the 200 most recently used pages. */
export async function pruneTerrainEdits(): Promise<void> {
  const now = Date.now();
  const pages = (await allEdits()).sort((a, b) => b[1].used - a[1].used);
  const stale = pages.filter(([, edits], index) => index >= MAX_PAGES || now - edits.used > MAX_AGE_MS);
  if (stale.length) await chrome.storage.local.remove(stale.map(([key]) => key));
}

/** How many pages have terrain edits. */
export async function countTerrainEdits(): Promise<number> {
  return (await allEdits()).length;
}

/** Deletes the terrain edits of every page. */
export async function clearTerrainEdits(): Promise<void> {
  await chrome.storage.local.remove((await allEdits()).map(([key]) => key));
}
