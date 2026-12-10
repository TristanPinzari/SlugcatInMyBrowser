// Messages between the content script (on the page) and the simulation frame
// (an extension iframe laid over the page). The frame exists because many
// sites' Content Security Policy forbids compiling WebAssembly on their pages,
// and that applies to extension content scripts too; an extension page isn't
// bound by the site's policy. They talk over a MessageChannel the content
// script hands to the frame once it has loaded.
import type { KeyedSlugcat } from "../../site/src/slugcat/engine";

/** Content script -> frame. */
export type ToFrame =
  | {
      type: "input";
      /** Terrain as SlugcatWeb.SetElements wants it: [id, x, y, w, h, ...] in page px. */
      terrain: number[];
      /** The same rectangles in viewport px, [x, y, w, h, ...], for clipping lodged spears. */
      rects: number[];
      scrollX: number;
      scrollY: number;
      width: number;
      height: number;
      pointerX: number;
      pointerY: number;
      buttons: number;
      /** A press happened since the last input. */
      pressed: boolean;
    }
  /** The Slugcats to show (by key, as on the website), with character, size and pup look. */
  | { type: "slugcats"; slugcats: KeyedSlugcat[] }
  | { type: "collide"; enabled: boolean }
  /** Holds every Slugcat in place (the options page's dresser): it still looks around and can be picked up. */
  | { type: "still"; enabled: boolean }
  /** T-poses every Slugcat (the options page's dresser): arms held out to show them off. */
  | { type: "tPose"; enabled: boolean }
  /**
   * The options page's dresser: wear this look (a Look, see skins.ts) in place
   * of the saved one with its id, e.g. an option being hovered; null: the
   * saved looks again. Only this frame sees it; nothing is saved.
   */
  | { type: "tryLook"; look: unknown }
  | { type: "sound"; enabled: boolean }
  | { type: "pointerdown"; x: number; y: number }
  | { type: "pointerup" }
  /**
   * Put Slugcats (by key) where they were on another page: SlugcatWeb.GetPetMotion
   * values, with positions in this page's page px. Slugcats not spawned yet are
   * placed as soon as they are.
   */
  | { type: "place"; motions: Record<string, number[]> };

/** Frame -> content script. */
export type FromFrame =
  | {
      type: "tick";
      /** Each Slugcat as [x, y, radius] in viewport px, so the page can tell a press on one. */
      hits: number[];
      /** Sound events since the last tick (SlugcatWeb.TakeSounds format), "" if none. */
      sounds: string;
      /** Each Slugcat's body by key (SlugcatWeb.GetPetMotion), for handing it to another tab. */
      motions: Record<string, number[]>;
    }
  | { type: "error"; message: string };
