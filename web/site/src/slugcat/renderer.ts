import type { AtlasImages } from "./atlas";

// Opcodes from web/SlugcatWasm/DrawCommandBuffer.cs (keep in sync).
const SPRITE = 1;
const TRIANGLES = 2;
const POLYGON = 3;
const POLYLINE = 4;
const CIRCLE = 5;
const EMBED = 6;

const DEG = Math.PI / 180;

/** CSS color from a signed 32-bit ARGB integer. */
function css(argb: number): string {
  const v = argb >>> 0;
  return `rgba(${(v >>> 16) & 255},${(v >>> 8) & 255},${v & 255},${((v >>> 24) & 255) / 255})`;
}

// Scratch canvas for the pixel-art tail, reused (grown when needed).
let tailCanvas: OffscreenCanvas | null = null;
let tailContext: OffscreenCanvasRenderingContext2D | null = null;

/**
 * Draws the tail triangles the way Rain World does: rasterized at 1 pixel per
 * character-space unit with hard edges, then scaled up by the caller's
 * transform with smoothing off, so the tail gets the same chunky pixels as the
 * sprites instead of smooth vector edges.
 * `coords` holds `count` triangles as x1,y1,x2,y2,x3,y3 starting at `start`.
 */
function drawPixelTail(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D, argb: number, coords: ArrayLike<number>, start: number, count: number,
): void {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (let k = start; k < start + count * 6; k += 2) {
    minX = Math.min(minX, coords[k]); maxX = Math.max(maxX, coords[k]);
    minY = Math.min(minY, coords[k + 1]); maxY = Math.max(maxY, coords[k + 1]);
  }
  const left = Math.floor(minX) - 2, top = Math.floor(minY) - 2;
  const width = Math.ceil(maxX) + 2 - left, height = Math.ceil(maxY) + 2 - top;
  if (!(width > 0 && height > 0) || width > 512 || height > 512) return;

  if (!tailCanvas || tailCanvas.width < width || tailCanvas.height < height) {
    tailCanvas = new OffscreenCanvas(Math.max(width, tailCanvas?.width ?? 0), Math.max(height, tailCanvas?.height ?? 0));
    tailContext = tailCanvas.getContext("2d", { willReadFrequently: true });
  }
  const t = tailContext!;
  t.setTransform(1, 0, 0, 1, 0, 0);
  // Clear the whole scratch canvas, not just this tail's box: scaled
  // nearest-neighbor drawImage can sample one pixel past the source rect, and
  // leftovers from a bigger previous tail there showed up as thin lines.
  t.clearRect(0, 0, tailCanvas.width, tailCanvas.height);
  t.fillStyle = "#fff";
  t.beginPath();
  for (let k = start; k < start + count * 6; k += 6) {
    t.moveTo(coords[k] - left, coords[k + 1] - top);
    t.lineTo(coords[k + 2] - left, coords[k + 3] - top);
    t.lineTo(coords[k + 4] - left, coords[k + 5] - top);
    t.closePath();
  }
  t.fill("nonzero");

  // Canvas fills are always anti-aliased: snap every pixel to fully the
  // tail color or fully transparent (the desktop uses aliased GDI fills).
  const v = argb >>> 0;
  const red = (v >>> 16) & 255, green = (v >>> 8) & 255, blue = v & 255, alpha = (v >>> 24) & 255;
  const image = t.getImageData(0, 0, width, height);
  const px = image.data;
  for (let p = 0; p < px.length; p += 4) {
    if (px[p + 3] >= 128) {
      px[p] = red; px[p + 1] = green; px[p + 2] = blue; px[p + 3] = alpha;
    } else {
      px[p + 3] = 0;
    }
  }
  t.putImageData(image, 0, 0);
  ctx.drawImage(tailCanvas!, 0, 0, width, height, left, top, width, height);
}

/**
 * Restricts drawing to outside every terrain rectangle, so the buried part of
 * a lodged spear isn't drawn over the element it's stuck in (solid terrain
 * covers it in the game). Clip regions can only be intersected, so this
 * intersects "everything except rectangle k" for each k. `holes` is flat
 * [x, y, width, height, ...] in viewport CSS pixels.
 */
function clipOutTerrain(ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D, holes: ArrayLike<number>, dpr: number): void {
  const { width, height } = ctx.canvas;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  for (let k = 0; k + 3 < holes.length; k += 4) {
    ctx.beginPath();
    ctx.rect(0, 0, width, height);
    ctx.rect(holes[k] * dpr, holes[k + 1] * dpr, holes[k + 2] * dpr, holes[k + 3] * dpr);
    ctx.clip("evenodd");
  }
}

/**
 * Low-resolution layers for the pixel grid mode, one per scale: 1 layer pixel
 * is 1 Rain World pixel, and the layer is drawn onto the canvas enlarged by a
 * whole number (k device pixels per Rain World pixel) without smoothing.
 */
interface GridLayer {
  canvas: OffscreenCanvas;
  ctx: OffscreenCanvasRenderingContext2D;
  used: boolean;
  /** Areas of this frame's fully opaque Slugcats, to snap to hard pixels. */
  snap: Bounds[];
  /** Everything drawn on it this frame (only that part is copied to the screen). */
  drawn: Bounds;
}

/** What a Slugcat's commands covered, in the context's pixels, and whether any were see-through. */
interface Bounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  translucent: boolean;
}
const gridLayers = new Map<number, GridLayer>();

/** The layer for scale k, sized to cover the canvas and cleared on its first use this frame. */
function gridLayer(k: number, width: number, height: number): GridLayer {
  const w = Math.ceil(width / k), h = Math.ceil(height / k);
  let layer = gridLayers.get(k);
  if (!layer || layer.canvas.width !== w || layer.canvas.height !== h) {
    const canvas = new OffscreenCanvas(w, h);
    // In main memory (willReadFrequently): snapping reads its pixels back.
    layer = { canvas, ctx: canvas.getContext("2d", { willReadFrequently: true })!, used: false, snap: [], drawn: emptyBounds() };
    gridLayers.set(k, layer);
  }
  if (!layer.used) {
    layer.ctx.setTransform(1, 0, 0, 1, 0, 0);
    layer.ctx.clearRect(0, 0, w, h);
    layer.ctx.imageSmoothingEnabled = false;
    layer.used = true;
    layer.snap.length = 0;
    layer.drawn = emptyBounds();
  }
  return layer;
}

function emptyBounds(): Bounds {
  return { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity, translucent: false };
}

/** The area's whole pixels, clipped to the canvas; null when nothing's left. */
function pixelRect(area: Bounds, width: number, height: number): [number, number, number, number] | null {
  const x = Math.max(0, Math.floor(area.minX)), y = Math.max(0, Math.floor(area.minY));
  const w = Math.min(width, Math.ceil(area.maxX)) - x, h = Math.min(height, Math.ceil(area.maxY)) - y;
  return w > 0 && h > 0 ? [x, y, w, h] : null;
}

/**
 * Makes every pixel in the area fully opaque or fully transparent. The canvas
 * anti-aliases the edges of rotated sprites and shapes even with smoothing
 * off; at 1 pixel per Rain World pixel those soft edges would become whole
 * blurry pixels (and gaps between overlapping sprites dark specks), where the
 * game has hard edges. (See-through Slugcats, like a vanishing Watcher, are
 * left alone so their fade still works.)
 */
function snapAlpha(ctx: OffscreenCanvasRenderingContext2D, area: Bounds): void {
  const rect = pixelRect(area, ctx.canvas.width, ctx.canvas.height);
  if (!rect) return;
  const [x, y, w, h] = rect;
  const image = ctx.getImageData(x, y, w, h);
  const px = image.data;
  for (let p = 3; p < px.length; p += 4) px[p] = px[p] >= 128 ? 255 : 0;
  ctx.putImageData(image, x, y);
}

/**
 * Replays one frame of draw commands from SlugcatWeb.Frame:
 *   petCount, then per pet: scale, offsetX, offsetY, commandLength, commands...
 * Character-space p maps to CSS pixels as p * scale + offset; the canvas is
 * sized in device pixels, so everything is additionally scaled by `dpr`.
 * `terrain` is the terrain elements as flat [x, y, width, height, ...] in
 * viewport CSS pixels, used to hide the buried part of lodged spears.
 *
 * With `pixelGrid`, each Slugcat is drawn 1:1 in Rain World pixels on a
 * low-resolution layer, then enlarged by a whole number of device pixels, so
 * every part (rotated limbs included) sits on one even pixel grid, as in the
 * game. Its scale should then be a whole number of device pixels per Rain
 * World pixel (SlugcatWeb.SetSizeScales).
 */
export function renderFrame(
  ctx: CanvasRenderingContext2D,
  data: ArrayLike<number>,
  atlases: AtlasImages,
  dpr: number,
  terrain: ArrayLike<number> = [],
  pixelGrid = false,
): void {
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
  ctx.imageSmoothingEnabled = false; // pixel art, as in Rain World
  for (const layer of gridLayers.values()) layer.used = false;

  let i = 0;
  const petCount = data[i++];
  for (let pet = 0; pet < petCount; pet++) {
    const scale = data[i++], offsetX = data[i++], offsetY = data[i++];
    const end = i + 1 + data[i];
    i++;
    if (pixelGrid) {
      const k = Math.max(1, Math.round(scale * dpr));
      const layer = gridLayer(k, ctx.canvas.width, ctx.canvas.height);
      const area = drawPet(layer.ctx, data, i, end, 1, offsetX * dpr / k, offsetY * dpr / k, atlases, dpr / k, terrain, true);
      if (!area.translucent) layer.snap.push(area);
      const d = layer.drawn;
      d.minX = Math.min(d.minX, area.minX); d.minY = Math.min(d.minY, area.minY);
      d.maxX = Math.max(d.maxX, area.maxX); d.maxY = Math.max(d.maxY, area.maxY);
    } else {
      drawPet(ctx, data, i, end, scale * dpr, offsetX * dpr, offsetY * dpr, atlases, dpr, terrain);
    }
    i = end;
  }

  for (const [k, layer] of gridLayers) {
    if (!layer.used) continue;
    for (const area of layer.snap) snapAlpha(layer.ctx, area);
    // Only the part with Slugcats on it goes to the screen (a GPU upload).
    const rect = pixelRect(layer.drawn, layer.canvas.width, layer.canvas.height);
    if (rect) {
      const [x, y, w, h] = rect;
      ctx.drawImage(layer.canvas, x, y, w, h, x * k, y * k, w * k, h * k);
    }
  }
}

/**
 * One Slugcat's commands, data[i..end), with character space mapped to the
 * context's pixels as p * scale + offset; `dpr` is the context's pixels per
 * CSS pixel (for the terrain clip); `cpu` for contexts in main memory (see
 * AtlasImages.get). Returns roughly what it covered.
 */
function drawPet(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  data: ArrayLike<number>,
  i: number,
  end: number,
  scale: number,
  offsetX: number,
  offsetY: number,
  atlases: AtlasImages,
  dpr: number,
  terrain: ArrayLike<number>,
  cpu = false,
): Bounds {
  const area = emptyBounds();
  // A point in character space plus a margin (in character units) around it.
  const cover = (x: number, y: number, margin: number) => {
    const px = x * scale + offsetX, py = y * scale + offsetY, m = margin * scale + 2;
    if (px - m < area.minX) area.minX = px - m;
    if (py - m < area.minY) area.minY = py - m;
    if (px + m > area.maxX) area.maxX = px + m;
    if (py + m > area.maxY) area.maxY = py + m;
  };
  const seeThrough = (argb: number) => {
    if (((argb >>> 24) & 255) < 255) area.translucent = true;
  };
  let embedded = false;
  while (i < end) {
    ctx.setTransform(scale, 0, 0, scale, offsetX, offsetY);
    const op = data[i++];
    switch (op) {
      case SPRITE: {
        const atlas = data[i++];
        const fx = data[i++], fy = data[i++], fw = data[i++], fh = data[i++];
        const x = data[i++], y = data[i++], rotation = data[i++];
        const sx = data[i++], sy = data[i++], lx = data[i++], ly = data[i++];
        const argb = data[i++];
        cover(x, y, (Math.abs(lx) + fw) * Math.abs(sx) + (Math.abs(ly) + fh) * Math.abs(sy));
        seeThrough(argb);
        const image = atlases.get(atlas, argb, cpu);
        if (!image) break;
        ctx.translate(x, y);
        ctx.rotate(rotation * DEG);
        ctx.scale(sx, sy);
        ctx.globalAlpha = ((argb >>> 24) & 255) / 255;
        ctx.drawImage(image, fx, fy, fw, fh, lx, ly, fw, fh);
        ctx.globalAlpha = 1;
        break;
      }
      case TRIANGLES: { // the tail mesh
        const argb = data[i++];
        const count = data[i++];
        for (let k = i; k < i + count * 6; k += 2) cover(data[k], data[k + 1], 1);
        seeThrough(argb);
        drawPixelTail(ctx, argb, data, i, count);
        i += count * 6;
        break;
      }
      case POLYGON: {
        const argb = data[i++];
        seeThrough(argb);
        ctx.fillStyle = css(argb);
        const n = data[i++];
        ctx.beginPath();
        for (let p = 0; p < n; p++) {
          cover(data[i], data[i + 1], 1);
          ctx[p === 0 ? "moveTo" : "lineTo"](data[i++], data[i++]);
        }
        ctx.closePath();
        ctx.fill();
        break;
      }
      case POLYLINE: {
        const argb = data[i++];
        seeThrough(argb);
        ctx.strokeStyle = css(argb);
        const lineWidth = data[i++];
        ctx.lineWidth = lineWidth;
        ctx.lineCap = "round";
        ctx.lineJoin = "round";
        const n = data[i++];
        ctx.beginPath();
        for (let p = 0; p < n; p++) {
          cover(data[i], data[i + 1], lineWidth);
          ctx[p === 0 ? "moveTo" : "lineTo"](data[i++], data[i++]);
        }
        ctx.stroke();
        break;
      }
      case CIRCLE: {
        const argb = data[i++];
        seeThrough(argb);
        ctx.fillStyle = css(argb);
        const x = data[i++], y = data[i++], r = data[i++];
        cover(x, y, r);
        ctx.beginPath();
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.fill();
        break;
      }
      case EMBED: {
        const on = data[i++] === 1;
        if (on && !embedded) {
          ctx.save();
          clipOutTerrain(ctx, terrain, dpr);
        } else if (!on && embedded) {
          ctx.restore();
        }
        embedded = on;
        break;
      }
      default:
        throw new Error(`Unknown Slugcat draw opcode ${op} at ${i - 1}`);
    }
  }
  if (embedded) ctx.restore();
  return area;
}
