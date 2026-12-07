import type { SlugcatApi } from "./runtime";
import { DEFAULT_MAX_PETS } from "./runtime";

/**
 * Optional settings file (public/config.json on this site; data-config on the
 * script tag elsewhere). Every entry is optional:
 *
 *   {
 *     "maxSlugcats": 8,
 *     "abilityRest": {
 *       "default": { "minSeconds": 20, "maxSeconds": 45 },
 *       "saint":   { "minSeconds": 30, "maxSeconds": 60 }
 *     },
 *     "dropOff": {
 *       "default": { "minSeconds": 5, "maxSeconds": 11, "eagerness": 1 },
 *       "monk":    { "eagerness": 0.5 }
 *     }
 *   }
 *
 * Reload the page after editing it.
 *
 * JSON has no comments, so keys starting with "//" are notes for the reader
 * ("// what this does": "...") and are skipped, at any level.
 */

/** An object's entries, minus "//" note keys. */
function settings(value: object): Array<[string, unknown]> {
  return Object.entries(value).filter(([key]) => !key.startsWith("//"));
}

export interface SlugcatConfig {
  /** How many Slugcats can be active at once. */
  maxSlugcats: number;
  /** "sound": whether sound starts on, and its volume (0..1). */
  sound: { enabled: boolean; volume: number };
}

/**
 * Loads the config file into the simulation and returns the settings the
 * page itself needs. No URL or a missing file keeps the defaults; problems are
 * logged to the console, never fatal.
 */
export async function loadConfig(api: SlugcatApi, url: string | null): Promise<SlugcatConfig> {
  const result: SlugcatConfig = { maxSlugcats: DEFAULT_MAX_PETS, sound: { enabled: false, volume: 0.5 } };
  if (!url) return apply(api, result);
  const response = await fetch(url, { cache: "no-store" }).catch(() => null);
  if (!response?.ok) return apply(api, result);
  let config: unknown;
  try {
    config = await response.json();
  } catch (error) {
    console.warn("config.json is not valid JSON; using default settings.", error);
    return apply(api, result);
  }
  if (typeof config !== "object" || config === null) return apply(api, result);

  for (const [key, value] of settings(config)) {
    if (key === "maxSlugcats") {
      if (Number.isInteger(value) && (value as number) >= 1) result.maxSlugcats = value as number;
      else console.warn('config.json: "maxSlugcats" must be a whole number of at least 1.');
    } else if (key === "abilityRest") {
      if (typeof value === "object" && value !== null) applyAbilityRest(api, value);
      else console.warn('config.json: "abilityRest" must be an object.');
    } else if (key === "dropOff") {
      if (typeof value === "object" && value !== null) applyDropOff(api, value);
      else console.warn('config.json: "dropOff" must be an object.');
    } else if (key === "sound") {
      if (typeof value === "object" && value !== null) readSound(value, result.sound);
      else console.warn('config.json: "sound" must be an object like { "enabled": true, "volume": 0.5 }.');
    } else {
      console.warn(`config.json: unknown setting "${key}" (known: maxSlugcats, abilityRest, dropOff, sound).`);
    }
  }
  return apply(api, result);
}

function readSound(section: object, sound: SlugcatConfig["sound"]): void {
  for (const [field, value] of settings(section)) {
    if (field === "enabled") {
      if (typeof value === "boolean") sound.enabled = value;
      else console.warn('config.json: sound "enabled" must be true or false.');
    } else if (field === "volume") {
      if (typeof value === "number" && value >= 0 && value <= 1) sound.volume = value;
      else console.warn('config.json: sound "volume" must be a number from 0 to 1.');
    } else {
      console.warn(`config.json: sound has unknown field "${field}" (enabled, volume).`);
    }
  }
}

function apply(api: SlugcatApi, config: SlugcatConfig): SlugcatConfig {
  api.SetMaxPets(config.maxSlugcats);
  return config;
}

function applyAbilityRest(api: SlugcatApi, section: object): void {
  for (const [key, value] of settings(section)) {
    const range = value as { minSeconds?: unknown; maxSeconds?: unknown } | null;
    if (typeof range?.minSeconds !== "number" || typeof range?.maxSeconds !== "number") {
      console.warn(`config.json: abilityRest "${key}" needs { "minSeconds": number, "maxSeconds": number }.`);
      continue;
    }
    if (!api.SetAbilityRest(key, range.minSeconds, range.maxSeconds))
      console.warn(`config.json: abilityRest has unknown character "${key}".`);
  }
}

interface DropOff {
  minSeconds: number;
  maxSeconds: number;
  eagerness: number;
}

/** Built-in drop-off behavior (DropOffConfig.cs). */
const BUILT_IN_DROP_OFF: DropOff = { minSeconds: 5, maxSeconds: 11, eagerness: 1 };

/**
 * "dropOff": every field is optional. Missing fields of a character entry come
 * from "default", and missing fields of "default" from the built-in values.
 */
function applyDropOff(api: SlugcatApi, section: object): void {
  const read = (key: string, value: unknown, base: DropOff): DropOff | null => {
    if (typeof value !== "object" || value === null) {
      console.warn(`config.json: dropOff "${key}" must be an object like { "eagerness": 1 }.`);
      return null;
    }
    const entry = { ...base };
    for (const [field, fieldValue] of settings(value)) {
      if (field !== "minSeconds" && field !== "maxSeconds" && field !== "eagerness") {
        console.warn(`config.json: dropOff "${key}" has unknown field "${field}" (minSeconds, maxSeconds, eagerness).`);
      } else if (typeof fieldValue !== "number" || fieldValue < 0) {
        console.warn(`config.json: dropOff "${key}".${field} must be a number of at least 0.`);
      } else {
        entry[field] = fieldValue;
      }
    }
    return entry;
  };

  const entries = settings(section);
  const defaultEntry = entries.find(([key]) => key.trim().toLowerCase() === "default");
  const defaults = (defaultEntry && read(defaultEntry[0], defaultEntry[1], BUILT_IN_DROP_OFF)) || BUILT_IN_DROP_OFF;
  api.SetDropOff("default", defaults.minSeconds, defaults.maxSeconds, defaults.eagerness);
  for (const [key, value] of entries) {
    if (defaultEntry && key === defaultEntry[0]) continue;
    const entry = read(key, value, defaults);
    if (entry && !api.SetDropOff(key, entry.minSeconds, entry.maxSeconds, entry.eagerness))
      console.warn(`config.json: dropOff has unknown character "${key}".`);
  }
}
