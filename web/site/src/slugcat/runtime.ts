// Loads the .NET WebAssembly runtime and the C# simulation from the slugcat
// folder's _framework/ (built by `npm run wasm`).

/**
 * C# API in web/SlugcatWasm/SlugcatWeb.cs. Positions are viewport CSS pixels,
 * except SetElements and GetPetState, which use page (document) pixels.
 */
export interface SlugcatApi {
  /** Parses a .simmatlas file; returns [atlasIndex, pngOffset, pngLength]. */
  RegisterAtlas(file: Uint8Array, name: string): ArrayLike<number>;
  Initialize(width: number, height: number): void;
  /**
   * The visible part of the page: window.scrollX/Y and the viewport size.
   * Call every frame after SetElements. The viewport bottom is the floor.
   */
  SetViewport(scrollX: number, scrollY: number, width: number, height: number): void;
  /** Spawns a Slugcat with its hips at (x, y); returns its id, or 0 if the cap is reached. */
  AddPet(slugcat: string, x: number, y: number, seed: number): number;
  /** How many Slugcats can be active at once ("maxSlugcats" in config.json). */
  SetMaxPets(maximum: number): void;
  RemovePet(id: number): void;
  /** Whether Slugcats bump into each other (off by default). */
  SetPetCollision(enabled: boolean): void;
  /** Sound events on or off (off by default; while off, none are produced). */
  SetSound(enabled: boolean): void;
  /** Sound events since the last call, one per line (format in WebSoundSink.cs); "" if none. */
  TakeSounds(): string;
  /** One ability-rest entry ("default" or a character); false for an unknown key. */
  SetAbilityRest(key: string, minSeconds: number, maxSeconds: number): boolean;
  /** One drop-off entry ("default" or a character); false for an unknown key. */
  SetDropOff(key: string, minSeconds: number, maxSeconds: number, eagerness: number): boolean;
  SetSlugcat(id: number, slugcat: string): void;
  /** "Small" | "Normal" | "Large" */
  SetSize(id: number, size: string): void;
  /** True when the Slugpup sprites (More Slugcats atlas) are loaded. */
  CanUsePup(): boolean;
  /** Slugpup look on/off; ignored when CanUsePup() is false. */
  SetPup(id: number, pup: boolean): void;
  /** Holds a Slugcat in place: it looks around and can be picked up, but doesn't walk about. */
  SetPetStill(id: number, still: boolean): void;
  /** T-poses a Slugcat: arms held straight out, to show them off. */
  SetPetTPose(id: number, raised: boolean): void;
  /** Flat [id, x, y, width, height, ...] in page pixels, front to back. */
  SetElements(data: number[]): void;
  SetPointer(x: number, y: number, left: boolean, right: boolean, pressedSinceLastFrame: boolean): void;
  PointerDown(x: number, y: number): boolean;
  PointerUp(): void;
  /** Advances the simulation; returns draw commands (see renderer.ts). */
  Frame(elapsedSeconds: number, nowSeconds: number): ArrayLike<number>;
  /** [centerX, centerY (page px), standingOnElementId, isGrabbed, aiBehavior, opacity]; empty for an unknown id. */
  GetPetState(id: number): ArrayLike<number>;
  /**
   * The body, to continue on another page: [chestX, chestY, hipsX, hipsY (page px),
   * chestVX, chestVY, hipsVX, hipsVY (simulation units per tick), facing]; empty for an unknown id.
   */
  GetPetMotion(id: number): ArrayLike<number>;
  /** Puts the body where GetPetMotion described it (ignored while it's being carried). */
  SetPetMotion(id: number, motion: number[]): void;
  /** Starts (or replaces) a Dress My Slugcat skin; then AddSkinSheet, SetSkinPartColor, FinishSkin. */
  BeginSkin(skinId: string): void;
  /**
   * A skin's sprite sheet: names, per sprite 10 numbers (frame x, y, w, h;
   * spriteSourceSize x, y, w, h; sourceSize w, h) and 1/0 for drawn in color.
   * Returns the atlas index to show the sheet's image under (AtlasImages.setImage).
   */
  AddSkinSheet(skinId: string, names: string[], rects: number[], authored: number[]): number;
  /** A part's default color (ARGB) from the skin's metadata.json, e.g. "BODY". */
  SetSkinPartColor(skinId: string, part: string, argb: number): void;
  /** Returns the body parts the skin provides, comma-separated. */
  FinishSkin(skinId: string): string;
  RemoveSkin(skinId: string): void;
  /**
   * A Slugcat's look. Per part (DMS names: HEAD, BODY, TAIL, ...): the loaded
   * skin it's drawn from ("" or an unknown id: the game's sprites) and its
   * color (ARGB; 0: the default). tailShape: DMS's tail length (segments),
   * wideness and roundness, or empty for the character's own tail.
   * asymmetricTail: draw the tail skin's texture as DMS's asymmetric tail.
   */
  SetPetLook(
    id: number, parts: string[], skinIds: string[], colors: number[], tailShape: number[], asymmetricTail: boolean,
  ): void;
}

/** Slugcat cap until public/config.json says otherwise ("maxSlugcats"). */
export const DEFAULT_MAX_PETS = 8;

interface DotnetModule {
  dotnet: {
    create(): Promise<{
      getAssemblyExports(assembly: string): Promise<{ SlugcatWasm: { SlugcatWeb: SlugcatApi } }>;
      getConfig(): { mainAssemblyName: string };
    }>;
  };
}

let loading: Promise<SlugcatApi> | null = null;

/**
 * Starts the runtime once per page; later calls share the same instance.
 * @param baseUrl The slugcat folder (holding _framework/), ending in "/".
 */
export function loadSlugcatRuntime(baseUrl: string): Promise<SlugcatApi> {
  if (!loading) {
    loading = (async () => {
      const frameworkUrl = new URL("_framework/dotnet.js", baseUrl).href;
      // webpackIgnore: load the file at runtime instead of bundling it.
      const { dotnet } = (await import(/* webpackIgnore: true */ frameworkUrl)) as DotnetModule;
      const runtime = await dotnet.create();
      const exports = await runtime.getAssemblyExports(runtime.getConfig().mainAssemblyName);
      return exports.SlugcatWasm.SlugcatWeb;
    })();
    loading.catch(() => {
      loading = null; // allow a retry after a failed load
    });
  }
  return loading;
}
