import type { SlugcatApi } from "./runtime";

/**
 * Atlas images by atlas index (the index the C# side uses in SPRITE commands),
 * plus a cache of tinted copies: Rain World tints white sprites by multiplying
 * their color, which canvas 2D cannot do per draw call.
 */
export class AtlasImages {
  private readonly images: ImageBitmap[] = [];
  private readonly tinted = new Map<string, OffscreenCanvas>();

  get count(): number {
    return this.images.length;
  }

  /**
   * Fetches every atlas listed in <baseUrl>atlas/index.json, registers its metadata with
   * the simulation and decodes its PNG. Missing atlases are not an error: the
   * simulation then draws the procedural fallback body.
   */
  static async load(api: SlugcatApi, baseUrl: string): Promise<AtlasImages> {
    const atlases = new AtlasImages();
    const atlasBase = new URL("atlas/", baseUrl);
    const index = await fetch(new URL("index.json", atlasBase)).catch(() => null);
    if (!index?.ok) return atlases;
    const files = (await index.json()) as string[];
    for (const file of files) {
      const response = await fetch(new URL(file, atlasBase));
      if (!response.ok) continue;
      const bytes = new Uint8Array(await response.arrayBuffer());
      const [atlasIndex, pngOffset, pngLength] = Array.from(api.RegisterAtlas(bytes, file));
      const png = new Blob([bytes.slice(pngOffset, pngOffset + pngLength)], { type: "image/png" });
      atlases.images[atlasIndex] = await createImageBitmap(png);
    }
    return atlases;
  }

  /**
   * The atlas multiplied by an opaque RGB color (alpha is applied when drawing).
   * `cpu` asks for a copy kept in main memory, for drawing onto canvases that
   * are read back (the pixel grid layers): drawing a GPU image onto one of
   * those copies the whole atlas back from the GPU on every draw.
   */
  get(atlasIndex: number, argb: number, cpu = false): CanvasImageSource | undefined {
    const image = this.images[atlasIndex];
    if (!image) return undefined;
    const rgb = argb & 0xffffff;
    if (rgb === 0xffffff && !cpu) return image;
    const key = `${cpu ? "cpu:" : ""}${atlasIndex}:${rgb}`;
    let canvas = this.tinted.get(key);
    if (!canvas) {
      canvas = new OffscreenCanvas(image.width, image.height);
      const ctx = canvas.getContext("2d", { willReadFrequently: cpu })!;
      if (rgb === 0xffffff) {
        ctx.drawImage(image, 0, 0); // just the copy in main memory
        this.tinted.set(key, canvas);
        return canvas;
      }
      ctx.drawImage(image, 0, 0);
      ctx.globalCompositeOperation = "multiply"; // color *= tint
      ctx.fillStyle = `#${rgb.toString(16).padStart(6, "0")}`;
      ctx.fillRect(0, 0, image.width, image.height);
      ctx.globalCompositeOperation = "destination-in"; // restore the sprite alpha
      ctx.drawImage(image, 0, 0);
      this.tinted.set(key, canvas);
    }
    return canvas;
  }
}
