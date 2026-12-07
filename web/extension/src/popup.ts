// The toolbar popup: the website's control panel (Add Slugcat, Remove all,
// Collide, Sound, and a row per Slugcat with character, size, pup and remove).
// As on the website, the list is what's on the page: opening the popup puts the
// Slugcats on the current tab, and every change applies there straight away.
// Clicking the extension's icon grants activeTab, which lets the popup inject
// into that one tab, so the extension never has access to pages you haven't
// opened it on.
import type { KeyedSlugcat, SlugcatId, SlugcatSize } from "../../site/src/slugcat/engine";
import type { ContentCommand } from "./content";
import { clearTerrainEdits, countTerrainEdits, pruneTerrainEdits } from "./terrainEdits";

const CHARACTERS: Array<[SlugcatId, string]> = [
  ["white", "Survivor"], ["yellow", "Monk"], ["red", "Hunter"], ["gourmand", "Gourmand"],
  ["artificer", "Artificer"], ["spearmaster", "Spearmaster"], ["rivulet", "Rivulet"],
  ["saint", "Saint"], ["inv", "Inv"], ["watcher", "Watcher"],
];
const SIZES: SlugcatSize[] = ["Small", "Normal", "Large"];

interface Settings {
  slugcats: KeyedSlugcat[];
  collide: boolean;
  /**
   * Not saved: sound starts off whenever the Slugcats start on a page. After a
   * refresh the browser won't play audio until you click the page, so a saved
   * "On" would just look broken.
   */
  sound: boolean;
}
const DEFAULTS: Settings = {
  // One of each character.
  slugcats: CHARACTERS.map(([slugcat], index) => ({ key: `pet-${index + 1}`, slugcat, size: "Normal", pup: false })),
  collide: false,
  sound: false,
};

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const status = (text: string) => ($<HTMLParagraphElement>("status").textContent = text);

let tabId: number | undefined;
let running = false;

/** Runs a function in the tab's content-script world (activeTab). */
async function inTab<T>(func: (...args: never[]) => T, args: unknown[] = []): Promise<T | undefined> {
  if (tabId === undefined) return undefined;
  const [result] = await chrome.scripting.executeScript({
    target: { tabId },
    func: func as () => T,
    args: args as [],
  });
  return result?.result as T | undefined;
}

/** Sends a command to the tab: sets it, then runs content.js (which reads it). */
async function send(command: ContentCommand): Promise<boolean> {
  try {
    await inTab((value: ContentCommand) => {
      (globalThis as unknown as { slugcatCommand: ContentCommand }).slugcatCommand = value;
    }, [command]);
    if (tabId === undefined) return false;
    await chrome.scripting.executeScript({ target: { tabId }, files: ["content.js"] });
    return true;
  } catch {
    // Browser pages (chrome://, the extension store, …) don't allow it.
    status("Slugcats can't be added to this page.");
    return false;
  }
}

/** A saved Slugcat, if it's well-formed (anything else falls back to the defaults). */
function isSlugcat(value: unknown): value is KeyedSlugcat {
  const pet = value as Partial<KeyedSlugcat> | null;
  return typeof pet === "object" && pet !== null && typeof pet.key === "string"
    && CHARACTERS.some(([id]) => id === pet.slugcat)
    && SIZES.includes(pet.size as SlugcatSize) && typeof pet.pup === "boolean";
}

async function loadSettings(): Promise<Settings> {
  const saved = await chrome.storage.local.get(["slugcats", "collide"]);
  return {
    slugcats: Array.isArray(saved.slugcats) && saved.slugcats.every(isSlugcat) ? saved.slugcats : DEFAULTS.slugcats,
    collide: saved.collide === true,
    sound: false,
  };
}

async function main(): Promise<void> {
  const settings = await loadSettings();
  let nextKey = Math.max(0, ...settings.slugcats.map((pet) => Number(pet.key.split("-")[1]) || 0)) + 1;
  // The Slugcat cap, from the extension's config.json.
  let maxPets = 1000;
  try {
    const config = await (await fetch(chrome.runtime.getURL("slugcat/config.json"))).json();
    if (Number.isInteger(config.maxSlugcats) && config.maxSlugcats >= 1) maxPets = config.maxSlugcats;
  } catch {
    // keep the default
  }

  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  tabId = tab?.id;
  try {
    // Already on this page? Then show its sound setting.
    const pageSound = await inTab(() =>
      (globalThis as unknown as { slugcatExtension?: { sound: boolean } }).slugcatExtension?.sound ?? null);
    running = typeof pageSound === "boolean";
    if (running) settings.sound = pageSound === true;
  } catch {
    running = false;
  }

  const command = (action: ContentCommand["action"]): ContentCommand =>
    ({ action, slugcats: settings.slugcats, collide: settings.collide, sound: settings.sound });

  /** Puts the list on the page (or takes them all off when it's empty). */
  const apply = async () => {
    if (settings.slugcats.length === 0) {
      if (running && (await send(command("stop")))) running = false;
    } else if (await send(command("start"))) {
      running = true;
    }
  };

  /** Saves the settings and applies them to the page. */
  const changed = () => {
    void chrome.storage.local.set({ slugcats: settings.slugcats, collide: settings.collide });
    void apply();
    render();
  };

  const add = $<HTMLButtonElement>("add");
  const removeAll = $<HTMLButtonElement>("removeAll");
  const collide = $<HTMLButtonElement>("collide");
  const sound = $<HTMLButtonElement>("sound");
  const list = $<HTMLDivElement>("list");
  const edit = $<HTMLButtonElement>("edit");
  const clearTerrain = $<HTMLButtonElement>("clearTerrain");

  add.addEventListener("click", () => {
    // A new Slugcat copies the last one's settings, so "same kind" is one click.
    const last = settings.slugcats.at(-1) ?? DEFAULTS.slugcats[0];
    settings.slugcats = [...settings.slugcats, { ...last, key: `pet-${nextKey++}` }];
    changed();
  });
  removeAll.addEventListener("click", () => {
    settings.slugcats = [];
    changed();
  });
  collide.addEventListener("click", () => {
    settings.collide = !settings.collide;
    changed();
  });
  sound.addEventListener("click", () => {
    settings.sound = !settings.sound;
    changed();
  });

  edit.addEventListener("click", async () => {
    // The popup closes when you click the page anyway; the editor has its own bar there.
    if (await send(command("edit"))) window.close();
  });

  // Terrain edits: forget pages not used in a while, and offer to clear the rest.
  const showTerrainEdits = async () => {
    const pages = await countTerrainEdits();
    clearTerrain.textContent = `Clear terrain (${pages})`;
    clearTerrain.title = `Forget your terrain edits on ${pages === 1 ? "1 page" : `all ${pages} pages`}`;
    clearTerrain.disabled = pages === 0;
  };
  clearTerrain.addEventListener("click", async () => {
    await clearTerrainEdits();
    await showTerrainEdits();
  });
  void pruneTerrainEdits().then(showTerrainEdits);

  const update = (key: string, change: Partial<KeyedSlugcat>) => {
    settings.slugcats = settings.slugcats.map((pet) => (pet.key === key ? { ...pet, ...change } : pet));
    changed();
  };

  function render(): void {
    add.disabled = settings.slugcats.length >= maxPets;
    add.textContent = settings.slugcats.length >= maxPets ? `Maximum ${maxPets} Slugcats` : "Add Slugcat";
    removeAll.textContent = `Remove all (${settings.slugcats.length})`;
    collide.textContent = `Collide: ${settings.collide ? "On" : "Off"}`;
    collide.setAttribute("aria-pressed", String(settings.collide));
    sound.textContent = `Sound: ${settings.sound ? "On" : "Off"}`;
    sound.setAttribute("aria-pressed", String(settings.sound));

    list.replaceChildren(...settings.slugcats.map((pet, index) => {
      const row = document.createElement("div");
      row.className = "petRow";

      const number = document.createElement("span");
      number.className = "petNumber";
      number.textContent = String(index + 1);

      const character = document.createElement("select");
      character.setAttribute("aria-label", "Character");
      for (const [id, name] of CHARACTERS) character.add(new Option(name, id, false, id === pet.slugcat));
      character.addEventListener("change", () => update(pet.key, { slugcat: character.value as SlugcatId }));

      const size = document.createElement("select");
      size.setAttribute("aria-label", "Size");
      for (const s of SIZES) size.add(new Option(s, s, false, s === pet.size));
      size.addEventListener("change", () => update(pet.key, { size: size.value as SlugcatSize }));

      const pupLabel = document.createElement("label");
      pupLabel.title = "Slugpup look";
      const pup = document.createElement("input");
      pup.type = "checkbox";
      pup.checked = pet.pup;
      pup.addEventListener("change", () => update(pet.key, { pup: pup.checked }));
      pupLabel.append(pup, " Pup");

      const remove = document.createElement("button");
      remove.type = "button";
      remove.textContent = "Remove";
      remove.setAttribute("aria-label", `Remove Slugcat ${index + 1}`);
      remove.addEventListener("click", () => {
        settings.slugcats = settings.slugcats.filter((p) => p.key !== pet.key);
        changed();
      });

      row.append(number, character, size, pupLabel, remove);
      return row;
    }));
  }

  render();
  void apply(); // opening the popup puts the list on the page
}

void main();
