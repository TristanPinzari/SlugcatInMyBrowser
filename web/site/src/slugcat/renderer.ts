import type { AtlasImages } from "./atlas";

// Opcodes from web/SlugcatWasm/DrawCommandBuffer.cs (keep in sync).
const SPRITE = 1;
const TRIANGLES = 2;
const POLYGON = 3;
const POLYLINE = 4;
const CIRCLE = 5;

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
 * Draws the tail triangles the way the desktop renderer (and Rain World)
 * does: rasterized at 1 pixel per character-space unit with hard edges, then
 * scaled up by the caller's transform with smoothing off, so the tail gets
 * the same chunky pixels as the sprites instead of smooth vector edges.
 * `coords` holds `count` triangles as x1,y1,x2,y2,x3,y3 starting at `start`.
 */
function drawPixelTail(
  ctx: CanvasRenderingContext2D, argb: number, coords: ArrayLike<number>, start: number, count: number,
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
 * Replays one frame of draw commands from SlugcatWeb.Frame:
 *   petCount, then per pet: scale, offsetX, offsetY, commandLength, commands...
 * Character-space p maps to CSS pixels as p * scale + offset; the canvas is
 * sized in device pixels, so everything is additionally scaled by `dpr`.
 */
export function renderFrame(
  ctx: CanvasRenderingContext2D,
  data: ArrayLike<number>,
  atlases: AtlasImages,
  dpr: number,
): void {
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
  ctx.imageSmoothingEnabled = false; // pixel art, as in Rain World

  let i = 0;
  const petCount = data[i++];
  for (let pet = 0; pet < petCount; pet++) {
    const scale = data[i++] * dpr;
    const offsetX = data[i++] * dpr;
    const offsetY = data[i++] * dpr;
    const end = i + 1 + data[i];
    i++;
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
          const image = atlases.get(atlas, argb);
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
          drawPixelTail(ctx, argb, data, i, count);
          i += count * 6;
          break;
        }
        case POLYGON: {
          ctx.fillStyle = css(data[i++]);
          const n = data[i++];
          ctx.beginPath();
          for (let p = 0; p < n; p++) ctx[p === 0 ? "moveTo" : "lineTo"](data[i++], data[i++]);
          ctx.closePath();
          ctx.fill();
          break;
        }
        case POLYLINE: {
          ctx.strokeStyle = css(data[i++]);
          ctx.lineWidth = data[i++];
          ctx.lineCap = "round";
          ctx.lineJoin = "round";
          const n = data[i++];
          ctx.beginPath();
          for (let p = 0; p < n; p++) ctx[p === 0 ? "moveTo" : "lineTo"](data[i++], data[i++]);
          ctx.stroke();
          break;
        }
        case CIRCLE: {
          ctx.fillStyle = css(data[i++]);
          const x = data[i++], y = data[i++], r = data[i++];
          ctx.beginPath();
          ctx.arc(x, y, r, 0, Math.PI * 2);
          ctx.fill();
          break;
        }
        default:
          throw new Error(`Unknown Slugcat draw opcode ${op} at ${i - 1}`);
      }
    }
  }
}
