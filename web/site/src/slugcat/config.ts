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
 *     }
 *   }
 *
 * Reload the page after editing it.
 */

export interface SlugcatConfig {
  /** How many Slugcats can be active at once. */
  maxSlugcats: number;
}

/**
 * Loads the config file into the simulation and returns the settings the
 * page itself needs. No URL or a missing file keeps the defaults; problems are
 * logged to the console, never fatal.
 */
export async function loadConfig(api: SlugcatApi, url: string | null): Promise<SlugcatConfig> {
  const result: SlugcatConfig = { maxSlugcats: DEFAULT_MAX_PETS };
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

  for (const [key, value] of Object.entries(config)) {
    if (key === "maxSlugcats") {
      if (Number.isInteger(value) && (value as number) >= 1) result.maxSlugcats = value as number;
      else console.warn('config.json: "maxSlugcats" must be a whole number of at least 1.');
    } else if (key === "abilityRest") {
      if (typeof value === "object" && value !== null) applyAbilityRest(api, value);
      else console.warn('config.json: "abilityRest" must be an object.');
    } else {
      console.warn(`config.json: unknown setting "${key}" (known: maxSlugcats, abilityRest).`);
    }
  }
  return apply(api, result);
}

function apply(api: SlugcatApi, config: SlugcatConfig): SlugcatConfig {
  api.SetMaxPets(config.maxSlugcats);
  return config;
}

function applyAbilityRest(api: SlugcatApi, section: object): void {
  for (const [key, value] of Object.entries(section)) {
    const range = value as { minSeconds?: unknown; maxSeconds?: unknown } | null;
    if (typeof range?.minSeconds !== "number" || typeof range?.maxSeconds !== "number") {
      console.warn(`config.json: abilityRest "${key}" needs { "minSeconds": number, "maxSeconds": number }.`);
      continue;
    }
    if (!api.SetAbilityRest(key, range.minSeconds, range.maxSeconds))
      console.warn(`config.json: abilityRest has unknown character "${key}".`);
  }
}
