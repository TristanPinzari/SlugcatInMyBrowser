// The terrain editor: an optional mode (the popup's "Edit terrain") for fixing
// the automatic terrain detection (terrain.ts) on a page. Detection still runs
// as usual; here you click boxes to switch them between terrain and not, and
// those choices win over the guesswork. They're saved per page (as CSS
// selectors, in the extension's storage) and used whenever the Slugcats are on
// that page again, editor open or not.
import type { TerrainElement } from "../../site/src/slugcat/engine";
import type { TerrainOverrides } from "./terrain";
import { readEdits, TERRAIN_KEY_PREFIX, type SavedEdits } from "./terrainEdits";

/** A CSS selector that finds this element again (when the page is loaded again). */
function selectorFor(element: Element): string {
  const parts: string[] = [];
  for (let e: Element | null = element; e && e !== document.documentElement; e = e.parentElement) {
    if (e.id && document.querySelectorAll(`#${CSS.escape(e.id)}`).length === 1) {
      parts.unshift(`#${CSS.escape(e.id)}`);
      break;
    }
    const parent = e.parentElement;
    const tag = e.tagName.toLowerCase();
    if (!parent) {
      parts.unshift(tag);
      break;
    }
    const same = Array.from(parent.children).filter((child) => child.tagName === e!.tagName);
    parts.unshift(same.length > 1 ? `${tag}:nth-of-type(${same.indexOf(e) + 1})` : tag);
  }
  return parts.join(" > ");
}

/** The terrain editor's choices for the current page, saved in the extension's storage (terrainEdits.ts). */
export class PageOverrides {
  private saved: SavedEdits = { include: [], exclude: [], used: 0 };
  private readonly key = `${TERRAIN_KEY_PREFIX}${location.origin}${location.pathname}`;
  private readonly onStorage: (changes: Record<string, chrome.storage.StorageChange>, area: string) => void;

  /** `changed` is called when the saved edits change elsewhere (the popup's "Clear terrain"). */
  constructor(changed: () => void) {
    this.onStorage = (changes, area) => {
      if (area !== "local" || !(this.key in changes)) return;
      const value = changes[this.key].newValue;
      this.saved = value === undefined ? { include: [], exclude: [], used: 0 } : readEdits(value);
      changed();
    };
    chrome.storage.onChanged.addListener(this.onStorage);
  }

  async load(): Promise<void> {
    const value = (await chrome.storage.local.get(this.key))[this.key];
    if (value === undefined) return;
    this.saved = readEdits(value);
    void this.store(); // marks them as used now, so they aren't pruned as stale
  }

  get count(): number {
    return this.saved.include.length + this.saved.exclude.length;
  }

  /** The saved selectors, as elements on the page right now. */
  resolve(): TerrainOverrides {
    const find = (selectors: string[]) => {
      const found = new Set<Element>();
      for (const selector of selectors) {
        try {
          const element = document.querySelector(selector);
          if (element) found.add(element);
        } catch {
          // not a valid selector (anymore); skip it
        }
      }
      return found;
    };
    return { include: find(this.saved.include), exclude: find(this.saved.exclude) };
  }

  /** Makes the element terrain (or not), whatever the detection thinks. */
  set(element: Element, terrain: boolean): void {
    const selector = selectorFor(element);
    const include = this.saved.include.filter((s) => s !== selector);
    const exclude = this.saved.exclude.filter((s) => s !== selector);
    (terrain ? include : exclude).push(selector);
    this.saved = { include, exclude, used: Date.now() };
    void this.store();
  }

  /** Forgets every choice for this page: back to the automatic detection. */
  clear(): void {
    this.saved = { include: [], exclude: [], used: 0 };
    void this.store();
  }

  destroy(): void {
    chrome.storage?.onChanged.removeListener(this.onStorage); // (gone if the extension was removed)
  }

  private store(): Promise<void> {
    if (this.count === 0) return chrome.storage.local.remove(this.key);
    this.saved.used = Date.now();
    return chrome.storage.local.set({ [this.key]: this.saved });
  }
}

const STYLE = `
  :host { all: initial; }
  .layer { position: fixed; inset: 0; pointer-events: none; z-index: 2147483646; }
  .box { position: fixed; box-sizing: border-box; pointer-events: none; }
  .terrain { border: 2px solid rgba(120, 220, 140, 0.9); background: rgba(120, 220, 140, 0.12); }
  .excluded { border: 2px dashed rgba(240, 110, 110, 0.9); background: rgba(240, 110, 110, 0.08); }
  .hover { border: 2px dashed #fff; box-shadow: 0 0 0 1px #000; }
  .round { border-radius: 50%; }
  .bar {
    position: fixed; top: 10px; left: 50%; transform: translateX(-50%);
    display: flex; gap: 8px; align-items: center; padding: 6px 10px;
    color: #e6e6eb; background: rgba(8, 8, 10, 0.92); border: 1px solid #6e6c78; border-radius: 3px;
    font: 11px Arial, Helvetica, sans-serif; letter-spacing: 0.06em; pointer-events: auto;
    z-index: 2147483647; flex-wrap: wrap; justify-content: center; max-width: calc(100vw - 40px);
  }
  .bar b { letter-spacing: 0.1em; text-transform: uppercase; }
  .bar span { color: #8d8b96; }
  .bar button {
    height: 20px; padding: 0 7px; color: #e6e6eb; background: transparent; border: 1px solid #6e6c78;
    border-radius: 3px; font: inherit; letter-spacing: 0.1em; text-transform: uppercase; cursor: pointer;
  }
  .bar button:hover { border-color: #fff; }
  .bar button:active { color: #000; background: #fff; }
`;

/**
 * The editing mode: outlines the terrain (green) and what you've ruled out
 * (red), highlights the box under the pointer, and switches it on click.
 * Arrow up/down pick the hovered box's parent/child; Escape (or Done) ends it.
 * "Clear all" switches all terrain off for this visit (nothing saved), so you
 * can click on just the boxes you want; "Reset page" goes back to automatic.
 */
export class TerrainEditor {
  /** Everything the editor draws; leave it out of terrain and picking. */
  readonly host = document.createElement("div");
  active = false;
  /**
   * After "Clear all": the only terrain left, the boxes you've clicked on since
   * (null: the usual automatic terrain). Lasts until the page is reloaded.
   */
  kept: Set<Element> | null = null;

  private readonly layer: HTMLDivElement;
  private readonly hoverBox: HTMLDivElement;
  private readonly pool: HTMLDivElement[] = [];
  private readonly hint: HTMLSpanElement;
  /** The element under the pointer, and how many levels up from it the pick is. */
  private under: Element | null = null;
  private up = 0;
  private picked: Element | null = null;
  /** The change count the bar shows (it can change elsewhere: the popup's "Clear terrain"). */
  private shownCount = -1;

  constructor(
    private readonly overrides: PageOverrides,
    /** Call after a change, to look for terrain again right away. */
    private readonly changed: () => void,
  ) {
    const root = this.host.attachShadow({ mode: "closed" });
    const style = document.createElement("style");
    style.textContent = STYLE;
    this.layer = document.createElement("div");
    this.layer.className = "layer";
    this.hoverBox = document.createElement("div");
    this.hoverBox.className = "box hover";

    const bar = document.createElement("div");
    bar.className = "bar";
    const title = document.createElement("b");
    title.textContent = "Terrain editor";
    this.hint = document.createElement("span");
    const reset = document.createElement("button");
    reset.textContent = "Reset page";
    reset.title = "Forget your changes on this page and go back to the automatic terrain";
    reset.addEventListener("click", () => {
      this.overrides.clear();
      this.kept = null;
      this.changed();
      this.updateHint();
    });
    const done = document.createElement("button");
    done.textContent = "Done";
    done.addEventListener("click", () => this.setActive(false));
    const clearAll = document.createElement("button");
    clearAll.textContent = "Clear all";
    clearAll.title = "Switch off all terrain on this page until it's reloaded (nothing is saved)";
    clearAll.addEventListener("click", () => {
      this.kept = new Set();
      this.changed();
      this.updateHint();
    });
    bar.append(title, this.hint, clearAll, reset, done);

    this.layer.append(this.hoverBox, bar);
    root.append(style, this.layer);
    this.host.style.display = "none";
    (document.body ?? document.documentElement).appendChild(this.host);
  }

  setActive(active: boolean): void {
    this.active = active;
    this.host.style.display = active ? "" : "none";
    this.under = this.picked = null;
    this.updateHint();
  }

  /** Is the event on the editor's own bar? */
  owns(event: Event): boolean {
    return event.composedPath().includes(this.host);
  }

  /** The pointer moved: find the box under it. */
  hover(x: number, y: number): void {
    const element = document.elementFromPoint(x, y);
    const under = element && element !== this.host && element !== document.documentElement && element !== document.body
      ? element : null;
    if (under !== this.under) {
      this.under = under;
      this.up = 0;
    }
  }

  /** Arrow keys: pick a bigger (parent) or smaller (child) box than the one under the pointer. */
  climb(levels: number): void {
    this.up = Math.max(0, this.up + levels);
  }

  /** Switches the picked box; `terrain` is the current terrain, to know which way. */
  toggle(terrain: TerrainElement[]): void {
    const element = this.picked;
    if (!element) return;
    const makeTerrain = !terrain.some((entry) => entry.element === element);
    this.overrides.set(element, makeTerrain);
    if (makeTerrain) this.kept?.add(element);
    else this.kept?.delete(element);
    this.changed();
    this.updateHint();
  }

  /** Every frame while editing: redraw the outlines. */
  frame(terrain: TerrainElement[], excluded: Iterable<Element>): void {
    if (!this.active) return;
    if (this.shownCount !== this.overrides.count) this.updateHint();
    let used = 0;
    const place = (element: Element, className: string, round: boolean) => {
      const r = element.getBoundingClientRect();
      if (r.bottom < 0 || r.top > window.innerHeight || r.width < 1 || r.height < 1) return;
      let box = this.pool[used];
      if (!box) {
        box = document.createElement("div");
        this.pool.push(box);
        this.layer.insertBefore(box, this.hoverBox);
      }
      used++;
      box.className = `box ${className}${round ? " round" : ""}`;
      box.style.cssText = `left:${r.left}px;top:${r.top}px;width:${r.width}px;height:${r.height}px`;
    };
    for (const { element, round } of terrain) place(element, "terrain", round);
    for (const element of excluded) place(element, "excluded", false);
    for (let k = used; k < this.pool.length; k++) this.pool[k].style.cssText = "display:none";

    // The pick: the element under the pointer, or a parent of it (arrow up).
    let picked = this.under;
    for (let k = 0; k < this.up && picked?.parentElement && picked.parentElement !== document.body; k++)
      picked = picked.parentElement;
    this.picked = picked?.isConnected ? picked : null;
    if (this.picked) {
      const r = this.picked.getBoundingClientRect();
      this.hoverBox.style.cssText = `left:${r.left}px;top:${r.top}px;width:${r.width}px;height:${r.height}px`;
    } else {
      this.hoverBox.style.cssText = "display:none";
    }
  }

  destroy(): void {
    this.host.remove();
  }

  private updateHint(): void {
    const changes = (this.shownCount = this.overrides.count);
    this.hint.textContent = `Click a box to switch it · ↑/↓ bigger/smaller box · Esc to finish${
      changes ? ` · ${changes} change${changes === 1 ? "" : "s"} on this page` : ""}${
      this.kept ? " · cleared until reload" : ""}`;
  }
}
