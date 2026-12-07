// Finds terrain on an arbitrary web page: elements that look like solid boxes
// a Slugcat could stand on (cards, panels, images, buttons), skipping text,
// invisible things, page-wide wrappers and anything fixed to the screen.
import type { TerrainElement } from "../../site/src/slugcat/engine";

/** Ignore elements smaller than this (CSS px): too small to stand on. */
const MIN_WIDTH = 60;
const MIN_HEIGHT = 14;
/** At most this many terrain elements (the biggest win); keeps physics cheap. */
const MAX_TERRAIN = 150;
/** Stop looking after this many elements, so huge pages can't stall a frame. */
const MAX_SCANNED = 6000;
/** Elements that are solid things by nature. */
const SOLID_TAGS = new Set(["IMG", "VIDEO", "CANVAS", "SVG", "IFRAME", "BUTTON", "INPUT", "SELECT", "TEXTAREA", "PICTURE"]);
/** Never terrain, and nothing inside them is either. */
const SKIPPED_TAGS = new Set(["SCRIPT", "STYLE", "NOSCRIPT", "TEMPLATE", "HEAD", "META", "LINK", "BR", "OPTION"]);

const transparent = (color: string) =>
  color === "transparent" || color === "" || /rgba?\([^)]*,\s*0(\.0+)?\s*\)$/.test(color);

/**
 * Does the element draw a visible box? A background color or image, a border,
 * or a shadow: what makes a card or panel look solid. Text alone doesn't.
 */
function looksLikeBox(style: CSSStyleDeclaration): boolean {
  if (!transparent(style.backgroundColor)) return true;
  if (style.backgroundImage && style.backgroundImage !== "none") return true;
  if (style.boxShadow && style.boxShadow !== "none") return true;
  const sides = ["Top", "Right", "Bottom", "Left"] as const;
  let bordered = 0;
  for (const side of sides) {
    const width = parseFloat(style.getPropertyValue(`border-${side.toLowerCase()}-width`));
    const color = style.getPropertyValue(`border-${side.toLowerCase()}-color`);
    const lineStyle = style.getPropertyValue(`border-${side.toLowerCase()}-style`);
    if (width >= 1 && lineStyle !== "none" && lineStyle !== "hidden" && !transparent(color)) bordered++;
  }
  return bordered >= 2; // a full or partial frame, not just a single divider line
}

/** Rounded enough (border-radius of about half its size) to walk over its outline. */
export function isRound(style: CSSStyleDeclaration, rect: DOMRect): boolean {
  const radius = parseFloat(style.borderTopLeftRadius);
  if (style.borderTopLeftRadius.endsWith("%")) return radius >= 45;
  return radius >= Math.min(rect.width, rect.height) * 0.45;
}

/** Your changes from the terrain editor: elements always (or never) terrain. */
export interface TerrainOverrides {
  include: Set<Element>;
  exclude: Set<Element>;
}

/**
 * The page's terrain, in document order. `ignore` is the Slugcats' own canvas
 * (and anything else to leave out); `overrides` are the terrain editor's
 * changes, which win over the guesswork.
 */
export function findPageTerrain(
  ignore: Set<Element> = new Set(),
  overrides: TerrainOverrides = { include: new Set(), exclude: new Set() },
): TerrainElement[] {
  const viewportWidth = window.innerWidth, viewportHeight = window.innerHeight;
  const pageHeight = document.documentElement.scrollHeight;
  const candidates: Array<TerrainElement & { area: number; order: number }> = [];
  const included: Array<TerrainElement & { order: number }> = [];
  let order = 0;
  // Elements that are fixed/sticky, or inside one, move with the screen
  // instead of the page; as terrain they'd fling Slugcats on every scroll.
  const pinned = new Map<Element, boolean>();
  const isPinned = (element: Element | null): boolean => {
    if (!element || element === document.body || element === document.documentElement) return false;
    const known = pinned.get(element);
    if (known !== undefined) return known;
    const position = getComputedStyle(element).position;
    const result = position === "fixed" || position === "sticky" || isPinned(element.parentElement);
    pinned.set(element, result);
    return result;
  };

  const walker = document.createTreeWalker(document.body ?? document.documentElement, NodeFilter.SHOW_ELEMENT, {
    acceptNode(node) {
      const element = node as Element;
      if (SKIPPED_TAGS.has(element.tagName) || ignore.has(element)) return NodeFilter.FILTER_REJECT;
      return NodeFilter.FILTER_ACCEPT;
    },
  });
  let scanned = 0;
  for (let node = walker.nextNode(); node && scanned < MAX_SCANNED; node = walker.nextNode(), scanned++) {
    const element = node as Element;
    order++;
    if (overrides.exclude.has(element)) continue; // (its children can still be terrain)
    const rect = element.getBoundingClientRect();
    if (overrides.include.has(element)) {
      if (rect.width >= 1 && rect.height >= 1) included.push({ element, round: isRound(getComputedStyle(element), rect), order });
      continue;
    }
    if (rect.width < MIN_WIDTH || rect.height < MIN_HEIGHT) continue;
    // Page-wide wrappers (the whole page, or a full-width section taller than
    // the screen) would turn the page into one giant block.
    if (rect.width >= viewportWidth * 0.95 && (rect.height >= viewportHeight * 0.8 || rect.height >= pageHeight * 0.5))
      continue;
    const style = getComputedStyle(element);
    if (style.display === "inline" && !SOLID_TAGS.has(element.tagName.toUpperCase())) continue;
    if (style.visibility !== "visible" || parseFloat(style.opacity) < 0.1) continue;
    if (!SOLID_TAGS.has(element.tagName.toUpperCase()) && !looksLikeBox(style)) continue;
    if (isPinned(element)) continue;
    candidates.push({ element, round: isRound(style, rect), area: rect.width * rect.height, order });
  }

  // Ones you added that the scan didn't reach (past MAX_SCANNED) go last.
  for (const element of overrides.include) {
    if (!element.isConnected || included.some((entry) => entry.element === element)) continue;
    const rect = element.getBoundingClientRect();
    if (rect.width >= 1 && rect.height >= 1) included.push({ element, round: isRound(getComputedStyle(element), rect), order: ++order });
  }

  // Keep the biggest ones (the most standable), plus everything you added,
  // back in document order so later elements still paint (and collide) on top.
  candidates.sort((a, b) => b.area - a.area);
  return [...candidates.slice(0, MAX_TERRAIN), ...included]
    .sort((a, b) => a.order - b.order)
    .map(({ element, round }) => ({ element, round }));
}
