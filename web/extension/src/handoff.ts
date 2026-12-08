// Hands the Slugcats from one tab to the next: when you leave a tab (switch
// tabs, minimize, click into another window, navigate or close it), it saves
// where each Slugcat is on the screen, relative to the viewport, with its
// velocity and facing, in the extension's storage. The tab you go to puts its
// Slugcats there (in its own page: viewport position plus its own scroll), so
// they carry on from where they were: one sitting on a box stays put if this
// page has a box there, or falls onto whatever is below.
//
// Each tab still runs its own simulation; this is a hand-off, not one shared
// world. There's no timer: saving happens on those events only.

import { extensionAlive } from "./settings";

const KEY = "handoff";
/** After a tab takes over, a save from the tab just left can still arrive this late. */
const LATE_SAVE_MS = 250;
/** This page's Slugcats, to tell its own saves from other tabs'. */
const ME = `${Date.now()}-${Math.random()}`;

interface Saved {
  writer: string;
  /** When it was saved (ms since 1970), so an older save never overrides a newer one. */
  time: number;
  /**
   * By Slugcat key: SlugcatWeb.GetPetMotion values with positions relative to
   * the viewport: [chestX, chestY, hipsX, hipsY, chestVX, chestVY, hipsVX, hipsVY, facing].
   */
  slugcats: Record<string, number[]>;
}

function isSaved(value: unknown): value is Saved {
  const saved = value as Partial<Saved> | undefined;
  return typeof saved?.writer === "string" && typeof saved.time === "number"
    && typeof saved.slugcats === "object" && saved.slugcats !== null;
}

/**
 * Starts handing off. `current` gives this page's Slugcat bodies (page px, from
 * the last frame), `place` puts them somewhere (page px), and `takingOver` is
 * called whenever this tab becomes the one you're looking at. Returns a
 * function that stops it.
 */
export function startHandoff(
  current: () => Record<string, number[]>,
  place: (motions: Record<string, number[]>) => void,
  takingOver: () => void,
): () => void {
  let lastApplied = 0;
  let lateSaveUntil = 0;

  const save = () => {
    if (!extensionAlive()) return;
    const bodies = current();
    if (Object.keys(bodies).length === 0) return;
    const sx = window.scrollX, sy = window.scrollY;
    const slugcats: Record<string, number[]> = {};
    for (const [key, m] of Object.entries(bodies)) {
      if (m.length < 9) continue;
      slugcats[key] = [m[0] - sx, m[1] - sy, m[2] - sx, m[3] - sy, m[4], m[5], m[6], m[7], m[8]];
    }
    const saved: Saved = { writer: ME, time: Date.now(), slugcats };
    void chrome.storage.local.set({ [KEY]: saved }).catch(() => {});
  };

  const apply = (value: unknown) => {
    if (!isSaved(value) || value.writer === ME || value.time <= lastApplied) return;
    lastApplied = value.time;
    const sx = window.scrollX, sy = window.scrollY, width = window.innerWidth, height = window.innerHeight;
    const motions: Record<string, number[]> = {};
    for (const [key, m] of Object.entries(value.slugcats)) {
      if (!Array.isArray(m) || m.length < 9 || !m.every(Number.isFinite)) continue;
      // Keep the body inside this window's width, and above its floor (the
      // viewport bottom); a smaller window moves it in, the whole body together.
      const dx = Math.min(Math.max(m[2], 0), width) - m[2];
      const dy = Math.min(m[3], height) - m[3];
      motions[key] = [m[0] + dx + sx, m[1] + dy + sy, m[2] + dx + sx, m[3] + dy + sy, m[4], m[5], m[6], m[7], m[8]];
    }
    place(motions);
  };

  const takeOver = async () => {
    if (!extensionAlive()) return;
    lateSaveUntil = Date.now() + LATE_SAVE_MS;
    takingOver();
    const saved: Record<string, unknown> = await chrome.storage.local.get(KEY).catch(() => ({}));
    apply(saved[KEY]);
  };

  // The tab just left may save a moment after this one became visible: take
  // that late save too, for a short while.
  const onStorage = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
    if (area === "local" && KEY in changes && Date.now() < lateSaveUntil) apply(changes[KEY].newValue);
  };
  const onVisibility = () => {
    if (document.visibilityState === "hidden") save();
    else void takeOver();
  };
  const onFocus = () => void takeOver();

  chrome.storage.onChanged.addListener(onStorage);
  document.addEventListener("visibilitychange", onVisibility);
  window.addEventListener("blur", save); // another window, still visible
  window.addEventListener("focus", onFocus);
  window.addEventListener("pagehide", save); // navigating away or closing
  void takeOver(); // starting here: carry on from the last tab

  return () => {
    chrome.storage?.onChanged.removeListener(onStorage); // (gone if the extension was removed)
    document.removeEventListener("visibilitychange", onVisibility);
    window.removeEventListener("blur", save);
    window.removeEventListener("focus", onFocus);
    window.removeEventListener("pagehide", save);
  };
}
