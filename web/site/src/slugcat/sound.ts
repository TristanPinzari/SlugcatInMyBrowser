// Optional Slugcat sound effects, played with the Web Audio API. Nothing here
// runs or downloads anything until sound is turned on, and even then nothing
// is fetched before the visitor's first click or key press (browsers require
// one before any audio can play). Clips are then fetched as needed, not all of
// slugcat/sound/ (1.5-4 MB):
//   - up front: one variation of each shared movement sound, plus the ability
//     sounds and meow voice of each character on the page;
//   - when a character is added later: its ability sounds and meow voice;
//   - the first time a sound plays: its other variations, for variety.
// A sound whose clips aren't in yet plays a variation that is, or is skipped once.
import type { SlugcatId } from "./engine";
import type { SlugcatApi } from "./runtime";

type Range = [number, number];

interface SoundFile { file: string; gain: number }
interface SoundChoice { volume: Range; pitch: Range; files: SoundFile[] }
interface SoundDefinition {
  playAll: boolean;
  volume: Range;
  pitch: Range;
  silentChance: number;
  rangeFactor: number;
  /** Mix balance from the original desktop engine (baked in by Ingest). */
  gain: number;
  choices: SoundChoice[];
}
/** A Push To Meow voice: sound IDs for short/long meows, adult and pup. */
interface MeowVoice {
  shortMeow: string | null;
  longMeow: string | null;
  shortPup: string | null;
  longPup: string | null;
  volume: number;
}
/** slugcat/sound/sounds.json, written by tools/Ingest. */
interface SoundManifest {
  masterVolume: number;
  volumeExponent: number;
  sounds: Record<string, SoundDefinition>;
  /** Push To Meow voices by game character name ("default" for the rest); null if not extracted. */
  meows?: Record<string, MeowVoice> | null;
}

/** Simulation units per CSS pixel (DesktopWorldTransform). */
const UNITS_PER_PX = 1 / 2.2;
/** Rain World's listener range: full volume within NEAR units, silent past FAR. */
const NEAR = 500;
const FAR = 2000;
/** At most this many one-shot sounds at once; extras are skipped. */
const MAX_VOICES = 24;

/**
 * Sounds only one character makes (its ability). They are fetched only when
 * that character is on the page; every other non-meow sound is shared
 * movement (steps, jumps, landings) and fetched for everyone.
 */
const ABILITY_SOUNDS: Partial<Record<SlugcatId, string[]>> = {
  artificer: ["Fire_Spear_Explode"],
  spearmaster: ["Slugcat_Throw_Spear", "SM_Spear_Pull", "SM_Spear_Grab", "Spear_Bounce_Off_Wall",
    "Spear_Stick_In_Wall", "Spear_Stick_In_Ground", "Spear_Spinning_Through_Air_LOOP",
    "Spear_Thrown_Through_Air_LOOP"],
  saint: ["Tube_Worm_Shoot_Tongue", "Tube_Worm_Tongue_Hit_Terrain", "Tube_Worm_Detach_Tongue_Terrain"],
};

/** The game's name for each character, as used by the meow table (sounds.json "meows"). */
const GAME_NAMES: Record<SlugcatId, string> = {
  white: "White", yellow: "Yellow", red: "Red", gourmand: "Gourmand", artificer: "Artificer",
  spearmaster: "Spear", rivulet: "Rivulet", saint: "Saint", inv: "Inv", watcher: "Watcher",
};

const pick = <T,>(items: T[]): T => items[Math.floor(Math.random() * items.length)];
const between = ([min, max]: Range): number => min + (max - min) * Math.random();
const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

export class SoundPlayer {
  private context: AudioContext | null = null;
  private output: GainNode | null = null;
  private manifest: SoundManifest | null = null;
  private loading: Promise<void> | null = null;
  /** Decoded clips by file name. */
  private readonly buffers = new Map<string, AudioBuffer>();
  /** Clips already fetched or being fetched (each is fetched at most once). */
  private readonly requested = new Set<string>();
  /** Sounds whose other variations have been requested (after their first play). */
  private readonly varied = new Set<string>();
  /** The characters on the page, whose ability sounds and meows to fetch. */
  private characters: Array<{ slugcat: SlugcatId; pup: boolean }> = [];
  private readonly loops = new Map<string, AudioBufferSourceNode>();
  private voices = 0;
  private enabled = false;
  private volume = 0.5;
  private readonly removers: Array<() => void> = [];

  constructor(private readonly api: SlugcatApi, private readonly baseUrl: string) {}

  get isEnabled(): boolean {
    return this.enabled;
  }

  /**
   * The Slugcats on the page (character and pup look), so their ability
   * sounds and meow voices can be fetched before they're needed. Call when
   * the list changes; only clips not fetched yet are requested.
   */
  setCharacters(characters: Array<{ slugcat: SlugcatId; pup: boolean }>): void {
    this.characters = characters;
    if (this.manifest) for (const { slugcat, pup } of characters) this.prefetchCharacter(slugcat, pup);
  }

  /** 0..1, applied on top of the game's own mix. */
  setVolume(volume: number): void {
    this.volume = clamp(volume, 0, 1);
    if (this.output) this.output.gain.value = this.volume;
  }

  setEnabled(enabled: boolean): void {
    if (enabled === this.enabled) return;
    this.enabled = enabled;
    if (!enabled) {
      this.api.SetSound(false);
      this.api.TakeSounds(); // drop anything still queued
      this.stopAllLoops();
      void this.context?.suspend();
      return;
    }
    // Browsers only allow audio after the visitor has interacted with the
    // page. If they already have (e.g. they just clicked a sound toggle),
    // start now; otherwise wait for their first click or key press.
    const activated = (navigator as Navigator & { userActivation?: { hasBeenActive: boolean } })
      .userActivation?.hasBeenActive;
    if (activated || this.context) this.start();
    else this.waitForGesture();
  }

  /** Call once per frame, after Frame(): plays the simulation's new sound events. */
  frame(): void {
    if (!this.enabled || !this.manifest || !this.context || this.context.state !== "running") return;
    const events = this.api.TakeSounds();
    if (!events) return;
    for (const line of events.split("\n")) {
      const f = line.split("|");
      switch (f[0]) {
        case "P": this.play(f[1], +f[2], +f[3], +f[4], +f[5]); break;
        case "L": this.startLoop(f[6], f[1], +f[2], +f[3], +f[4], +f[5]); break;
        case "S": this.stopLoop(f[1]); break;
        case "X": for (const key of [...this.loops.keys()]) if (key.startsWith(f[1] + ":")) this.stopLoop(key); break;
      }
    }
  }

  destroy(): void {
    this.enabled = false;
    this.removers.forEach((remove) => remove());
    this.removers.length = 0;
    this.stopAllLoops();
    void this.context?.close();
    this.context = null;
  }

  /**
   * Waits for an interaction that browsers accept for starting audio, and
   * starts it from inside that event. Only some events count: a finger
   * touching down (touchstart, or pointerdown from a finger) does NOT, which
   * is why phones need pointerup/touchend/click. Keeps listening until audio
   * is actually running, since a browser may refuse the first attempt.
   */
  private waitForGesture(): void {
    if (this.removers.length > 0) return; // already waiting
    const unlock = () => {
      if (!this.enabled) return;
      const context = this.ensureContext();
      // iOS Safari: playing something (even silence) inside the gesture is
      // what unlocks audio for the page.
      const silence = context.createBufferSource();
      silence.buffer = context.createBuffer(1, 1, 22050);
      silence.connect(context.destination);
      silence.start();
      void context.resume().catch(() => {});
      this.startLoading();
    };
    for (const type of ["pointerup", "touchend", "click", "keydown", "mousedown"] as const) {
      window.addEventListener(type, unlock, { capture: true, passive: true });
      this.removers.push(() => window.removeEventListener(type, unlock, { capture: true }));
    }
  }

  private ensureContext(): AudioContext {
    if (!this.context) {
      const context = new AudioContext();
      this.context = context;
      this.output = context.createGain();
      this.output.gain.value = this.volume;
      this.output.connect(context.destination);
      // Stop listening for interactions once audio is actually running.
      context.addEventListener("statechange", () => {
        if (context.state !== "running") return;
        this.removers.forEach((remove) => remove());
        this.removers.length = 0;
      });
    }
    return this.context;
  }

  /** Starts audio now if the browser allows it; otherwise on the next accepted interaction. */
  private start(): void {
    const context = this.ensureContext();
    this.startLoading();
    if (context.state === "running") return;
    // Allowed after any earlier interaction on desktop browsers. Phones may
    // refuse (or leave it pending) unless it happens inside an interaction,
    // so also wait for the next one.
    void context.resume().catch(() => {});
    this.waitForGesture();
  }

  private startLoading(): void {
    this.loading ??= this.load();
    void this.loading.then(() => {
      if (this.enabled) this.api.SetSound(true);
    });
  }

  /**
   * Fetches sounds.json, then starts fetching what the page needs now: one
   * variation of each shared movement sound, and the characters' own sounds.
   * The clips arrive in the background; sound starts right away.
   */
  private async load(): Promise<void> {
    const response = await fetch(new URL("sound/sounds.json", this.baseUrl)).catch(() => null);
    if (!response?.ok) {
      console.warn("Slugcat sound: slugcat/sound/sounds.json not found; copy the sound folder to enable sound.");
      return;
    }
    this.manifest = (await response.json()) as SoundManifest;
    const special = new Set<string>(Object.values(ABILITY_SOUNDS).flat());
    for (const voice of Object.values(this.manifest.meows ?? {}))
      for (const id of [voice.shortMeow, voice.longMeow, voice.shortPup, voice.longPup]) if (id) special.add(id);
    for (const id of Object.keys(this.manifest.sounds)) if (!special.has(id)) this.prefetch(id, false);
    for (const { slugcat, pup } of this.characters) this.prefetchCharacter(slugcat, pup);
  }

  /** A character's ability sounds and meow voice (one variation each). */
  private prefetchCharacter(slugcat: SlugcatId, pup: boolean): void {
    for (const id of ABILITY_SOUNDS[slugcat] ?? []) this.prefetch(id, false);
    for (const short of [true, false]) {
      const meow = this.resolveMeow(GAME_NAMES[slugcat], pup, short);
      if (meow) this.prefetch(meow.id, false);
    }
  }

  /**
   * Requests a sound's clips: all of them, or just enough to play it once
   * (one clip; one per layer for sounds that play all their layers together).
   */
  private prefetch(id: string, all: boolean): void {
    const sound = this.manifest?.sounds[id];
    if (!sound) return;
    if (all) {
      for (const choice of sound.choices) for (const file of choice.files) this.fetchClip(file.file);
      return;
    }
    for (const choice of sound.playAll ? sound.choices : sound.choices.slice(0, 1))
      if (choice.files.length > 0) this.fetchClip(choice.files[0].file);
  }

  /** Fetches and decodes one clip, once. A missing or undecodable clip stays silent. */
  private fetchClip(file: string): void {
    if (this.requested.has(file)) return;
    this.requested.add(file);
    void (async () => {
      try {
        const clip = await fetch(new URL("sound/" + file, this.baseUrl));
        if (!clip.ok || !this.context) return;
        this.buffers.set(file, await this.context.decodeAudioData(await clip.arrayBuffer()));
      } catch {
        // stays silent
      }
    })();
  }

  /**
   * A clip of the sound to play now: the randomly picked variation if it has
   * arrived, else any variation that has (the picked one is fetched for next
   * time). Null if none have arrived yet.
   */
  private clipFor(id: string, sound: SoundDefinition, choice: SoundChoice): [SoundFile, AudioBuffer] | null {
    // After a sound's first play, fetch its other variations for variety.
    if (!this.varied.has(id)) {
      this.varied.add(id);
      this.prefetch(id, true);
    }
    const wanted = pick(choice.files);
    const buffer = this.buffers.get(wanted.file);
    if (buffer) return [wanted, buffer];
    this.fetchClip(wanted.file);
    for (const candidate of [choice, ...sound.choices])
      for (const file of candidate.files) {
        const loaded = this.buffers.get(file.file);
        if (loaded) return [file, loaded];
      }
    return null;
  }

  /**
   * Volume as Rain World computes it (event x sound x clip x distance, shaped
   * by the global exponent), then the baked-in mix gains.
   */
  private gainFor(sound: SoundDefinition, choice: SoundChoice, file: SoundFile,
    eventVolume: number, x: number, y: number): number {
    const manifest = this.manifest!;
    const dx = (x - window.innerWidth / 2) * UNITS_PER_PX;
    const dy = (y - window.innerHeight / 2) * UNITS_PER_PX;
    const distance = Math.hypot(dx, dy) / Math.max(0.01, sound.rangeFactor);
    const spatial = clamp((FAR - distance) / (FAR - NEAR), 0, 1);
    const linear = Math.max(0, eventVolume * between(sound.volume) * between(choice.volume) * spatial);
    const shaped = clamp(Math.pow(linear, Math.max(0.01, manifest.volumeExponent)) *
      clamp(manifest.masterVolume, 0, 1), 0, 1);
    return clamp(shaped * sound.gain * file.gain, 0, 1);
  }

  private voice(buffer: AudioBuffer, gain: number, pitch: number, x: number, loop: boolean): AudioBufferSourceNode | null {
    const context = this.context!;
    if (gain <= 0.001) return null;
    const source = context.createBufferSource();
    source.buffer = buffer;
    source.loop = loop;
    source.playbackRate.value = clamp(pitch, 0.25, 4);
    const volume = context.createGain();
    volume.gain.value = gain;
    const pan = context.createStereoPanner();
    pan.pan.value = clamp((x - window.innerWidth / 2) / (window.innerWidth / 2), -1, 1);
    source.connect(volume).connect(pan).connect(this.output!);
    source.start();
    return source;
  }

  /**
   * A character's Push To Meow sound, as the mod picks it: its pup voice if
   * it has one, otherwise the adult voice pitched up to 1.3. Null if meows
   * weren't extracted (the mod wasn't installed when Ingest ran).
   */
  private resolveMeow(character: string, pup: boolean, short: boolean):
    { id: string; volume: number; pitch: number } | null {
    const meows = this.manifest?.meows;
    const voice = meows ? meows[character] ?? meows.default : undefined;
    if (!voice) return null;
    const pupId = short ? voice.shortPup : voice.longPup;
    const usesPupVoice = pup && !!pupId;
    const id = usesPupVoice ? pupId : short ? voice.shortMeow : voice.longMeow;
    return id ? { id, volume: voice.volume, pitch: pup && !usesPupVoice ? 1.3 : 1 } : null;
  }

  private play(id: string, x: number, y: number, eventVolume: number, eventPitch: number): void {
    if (id.startsWith("@meow/")) {
      // "@meow/<character>/<adult|pup>/<short|long>"
      const [, character, age, length] = id.split("/");
      const meow = this.resolveMeow(character, age === "pup", length === "short");
      if (meow) this.play(meow.id, x, y, meow.volume, meow.pitch);
      return;
    }
    const sound = this.manifest!.sounds[id];
    if (!sound || Math.random() < sound.silentChance) return;
    const choices = sound.playAll ? sound.choices : [pick(sound.choices)];
    const triggerPitch = between(sound.pitch);
    for (const choice of choices) {
      if (this.voices >= MAX_VOICES) return;
      const clip = this.clipFor(id, sound, choice);
      if (!clip) continue;
      const [file, buffer] = clip;
      const source = this.voice(buffer, this.gainFor(sound, choice, file, eventVolume, x, y),
        eventPitch * triggerPitch * between(choice.pitch), x, false);
      if (!source) continue;
      this.voices++;
      source.onended = () => this.voices--;
    }
  }

  private startLoop(key: string, id: string, x: number, y: number, eventVolume: number, eventPitch: number): void {
    if (!key || this.loops.has(key)) return;
    const sound = this.manifest!.sounds[id];
    if (!sound) return;
    const choice = pick(sound.choices);
    const clip = this.clipFor(id, sound, choice);
    if (!clip) return;
    const [file, buffer] = clip;
    const source = this.voice(buffer, this.gainFor(sound, choice, file, eventVolume, x, y),
      eventPitch * between(sound.pitch) * between(choice.pitch), x, true);
    if (source) this.loops.set(key, source);
  }

  private stopLoop(key: string): void {
    const source = this.loops.get(key);
    if (!source) return;
    this.loops.delete(key);
    try {
      source.stop();
    } catch {
      // already stopped
    }
  }

  private stopAllLoops(): void {
    for (const key of [...this.loops.keys()]) this.stopLoop(key);
  }
}
