// Importing Dress My Slugcat's (DMS) saved customizations as looks.
//
// DMS keeps what each character wears in one file,
//   %USERPROFILE%\AppData\LocalLow\Videocult\Rain World\DressMySlugcat\customization.dat
// written with .NET's BinaryFormatter: a List<Customization>, one per
// character and player number, each with its parts (CustomSprites: the DMS
// part, the skin's id, a color) and tail (CustomTail). This reads that format
// (the .NET Remoting Binary Format, MS-NRBF) as plain data: nothing in the
// file is run, and anything unexpected just stops the import.
import type { SlugcatId } from "../../site/src/slugcat/engine";
import { CHARACTERS } from "./settings";
import { clampTail, COLOR_PARTS, PART_IDS, type Look, type TailShape } from "./skins";

// --- MS-NRBF records, as plain values ---

/** A class instance: its .NET class name and fields. */
interface NrbfObject {
  $class: string;
  [field: string]: unknown;
}
/** A reference to another record, resolved once everything is read. */
class Ref {
  constructor(readonly id: number) {}
}
/** Consecutive null array elements (ObjectNullMultiple). */
class Nulls {
  constructor(readonly count: number) {}
}

interface ClassMetadata {
  name: string;
  members: string[];
  types: Array<{ binaryType: number; extra: number | string | null }>;
}

class Reader {
  private offset = 0;
  private readonly view: DataView;
  private readonly decoder = new TextDecoder();
  readonly objects = new Map<number, unknown>();
  private readonly metadata = new Map<number, ClassMetadata>();

  constructor(private readonly bytes: Uint8Array) {
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }

  private need(count: number): void {
    if (this.offset + count > this.bytes.length) throw new Error("the file ends early");
  }
  private u8(): number { this.need(1); return this.bytes[this.offset++]; }
  private i32(): number { this.need(4); const v = this.view.getInt32(this.offset, true); this.offset += 4; return v; }
  private skip(count: number): void { this.need(count); this.offset += count; }

  /** A length-prefixed string (7-bit encoded length, then UTF-8). */
  private string(): string {
    let length = 0;
    for (let shift = 0; ; shift += 7) {
      if (shift > 28) throw new Error("bad string length");
      const b = this.u8();
      length |= (b & 0x7f) << shift;
      if (!(b & 0x80)) break;
    }
    this.need(length);
    const text = this.decoder.decode(this.bytes.subarray(this.offset, this.offset + length));
    this.offset += length;
    return text;
  }

  private primitive(type: number): unknown {
    const v = this.view;
    const at = (size: number) => { this.need(size); const o = this.offset; this.offset += size; return o; };
    switch (type) {
      case 1: return this.u8() !== 0; // Boolean
      case 2: return this.u8(); // Byte
      case 10: return v.getInt8(at(1)); // SByte
      case 3: { // Char: one UTF-8 character
        const first = this.bytes[at(1)];
        const extra = first >= 0xf0 ? 3 : first >= 0xe0 ? 2 : first >= 0xc0 ? 1 : 0;
        this.skip(extra);
        return this.decoder.decode(this.bytes.subarray(this.offset - extra - 1, this.offset));
      }
      case 5: return Number(this.string()); // Decimal
      case 6: return v.getFloat64(at(8), true); // Double
      case 7: return v.getInt16(at(2), true); // Int16
      case 8: return v.getInt32(at(4), true); // Int32
      case 9: return Number(v.getBigInt64(at(8), true)); // Int64
      case 11: return v.getFloat32(at(4), true); // Single
      case 12: case 13: return Number(v.getBigInt64(at(8), true)); // TimeSpan, DateTime
      case 14: return v.getUint16(at(2), true); // UInt16
      case 15: return v.getUint32(at(4), true); // UInt32
      case 16: return Number(v.getBigUint64(at(8), true)); // UInt64
      case 17: return null; // Null
      case 18: return this.string(); // String
      default: throw new Error(`unknown primitive type ${type}`);
    }
  }

  private classInfo(): { id: number; name: string; members: string[] } {
    const id = this.i32();
    const name = this.string();
    const count = this.i32();
    if (count < 0 || count > 10000) throw new Error("bad member count");
    const members = Array.from({ length: count }, () => this.string());
    return { id, name, members };
  }

  private memberTypes(count: number): ClassMetadata["types"] {
    const binaryTypes = Array.from({ length: count }, () => this.u8());
    return binaryTypes.map((binaryType) => {
      switch (binaryType) {
        case 0: case 7: return { binaryType, extra: this.u8() }; // Primitive, PrimitiveArray: its type
        case 3: return { binaryType, extra: this.string() }; // SystemClass: its name
        case 4: { const name = this.string(); this.i32(); return { binaryType, extra: name }; } // Class: name, library
        default: return { binaryType, extra: null };
      }
    });
  }

  private members(meta: ClassMetadata, id: number): NrbfObject {
    const object: NrbfObject = { $class: meta.name };
    this.objects.set(id, object);
    meta.members.forEach((member, i) => {
      const { binaryType, extra } = meta.types[i];
      object[member] = binaryType === 0 ? this.primitive(extra as number) : this.record();
    });
    return object;
  }

  /** Array elements (records; primitives when the element type is primitive). */
  private elements(length: number, primitiveType: number | null): unknown[] {
    if (length < 0 || length > 1_000_000) throw new Error("bad array length");
    const items: unknown[] = [];
    while (items.length < length) {
      if (primitiveType !== null) { items.push(this.primitive(primitiveType)); continue; }
      const item = this.record();
      if (item instanceof Nulls) for (let k = 0; k < item.count; k++) items.push(null);
      else items.push(item);
    }
    return items;
  }

  /** One record; returns its value (a Ref for references, Nulls for null runs). */
  record(): unknown {
    const type = this.u8();
    switch (type) {
      case 0: this.skip(16); return this.record(); // SerializedStreamHeader
      case 12: this.i32(); this.string(); return this.record(); // BinaryLibrary (then the actual record)
      case 1: { // ClassWithId: an object of a class seen before
        const id = this.i32();
        const meta = this.metadata.get(this.i32());
        if (!meta) throw new Error("unknown class reference");
        return this.members(meta, id);
      }
      case 4: case 5: { // (System)ClassWithMembersAndTypes
        const { id, name, members } = this.classInfo();
        const meta: ClassMetadata = { name, members, types: this.memberTypes(members.length) };
        if (type === 5) this.i32(); // library id
        this.metadata.set(id, meta);
        return this.members(meta, id);
      }
      case 6: { const id = this.i32(); const s = this.string(); this.objects.set(id, s); return s; } // BinaryObjectString
      case 7: { // BinaryArray
        const id = this.i32();
        const arrayType = this.u8();
        const rank = this.i32();
        if (rank !== 1) throw new Error("multi-dimensional arrays aren't supported");
        const length = this.i32();
        if (arrayType >= 3) this.i32(); // lower bound
        const [{ binaryType, extra }] = this.memberTypes(1);
        const items = this.elements(length, binaryType === 0 ? (extra as number) : null);
        this.objects.set(id, items);
        return items;
      }
      case 8: return this.primitive(this.u8()); // MemberPrimitiveTyped
      case 9: return new Ref(this.i32()); // MemberReference
      case 10: return null; // ObjectNull
      case 13: return new Nulls(this.u8()); // ObjectNullMultiple256
      case 14: return new Nulls(this.i32()); // ObjectNullMultiple
      case 15: { const id = this.i32(); const length = this.i32(); const items = this.elements(length, this.u8()); this.objects.set(id, items); return items; }
      case 16: case 17: { const id = this.i32(); const items = this.elements(this.i32(), null); this.objects.set(id, items); return items; }
      default: throw new Error(`unsupported record type ${type}`);
    }
  }

  /** Reads every record up to MessageEnd. */
  readAll(): void {
    while (this.offset < this.bytes.length) {
      if (this.bytes[this.offset] === 11) return; // MessageEnd
      this.record();
    }
  }
}

/** Replaces references with what they point to; Lists become arrays. */
function resolve(value: unknown, objects: Map<number, unknown>, seen = new Set<unknown>()): unknown {
  if (value instanceof Ref) value = objects.get(value.id) ?? null;
  if (!value || typeof value !== "object" || seen.has(value)) return value;
  seen.add(value);
  if (Array.isArray(value)) return value.map((item) => resolve(item, objects, seen));
  const object = value as NrbfObject;
  if (object.$class.startsWith("System.Collections.Generic.List`1")) {
    const items = resolve(object._items, objects, seen);
    return Array.isArray(items) ? items.slice(0, Number(object._size) || 0) : [];
  }
  const result: NrbfObject = { $class: object.$class };
  for (const [key, field] of Object.entries(object)) if (key !== "$class") result[key] = resolve(field, objects, seen);
  return result;
}

/** The root object of a BinaryFormatter file. */
export function readNrbf(bytes: Uint8Array): unknown {
  if (bytes[0] !== 0) throw new Error("not a .NET binary file");
  const reader = new Reader(bytes);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const rootId = view.getInt32(1, true);
  reader.readAll();
  return resolve(new Ref(rootId), reader.objects);
}

// --- DMS customizations → looks ---

/** DMS's internal character names, as the game shows them. */
const CHARACTER_IDS: Record<string, SlugcatId> = {
  White: "white", Yellow: "yellow", Red: "red", Gourmand: "gourmand", Artificer: "artificer",
  Rivulet: "rivulet", Spear: "spearmaster", Saint: "saint", Inv: "inv", Watcher: "watcher",
};

/** The character an imported look was made for, from its id (dms:<DMS's name>:<player>); none for other looks. */
export function dmsLookCharacter(lookId: string): SlugcatId | undefined {
  const name = /^dms:([^:]+):/.exec(lookId)?.[1];
  return name ? CHARACTER_IDS[name] : undefined;
}

/** "#rrggbb" from DMS's ColorHex, or undefined for none (DMS treats black as none). */
function colorOf(hex: unknown): string | undefined {
  if (typeof hex !== "string") return undefined;
  const m = /^#?([0-9a-f]{6})/i.exec(hex.trim());
  if (!m || /^0{6}$/.test(m[1])) return undefined;
  return `#${m[1].toLowerCase()}`;
}

const DEFAULT_SHEET = "rainworld.default";

/**
 * The looks in DMS's customization.dat: one per character and player whose
 * outfit was changed (DMS keeps an entry for every one), named after the
 * character ("Hunter", or "Hunter (player 2)" for the other players).
 * Parts drawn from the game's sprites (DMS's "rainworld.default") with no color
 * are left out. Throws if the file isn't DMS's.
 */
export function looksFromDms(bytes: Uint8Array): Look[] {
  const root = readNrbf(bytes);
  if (!Array.isArray(root)) throw new Error("this isn't Dress My Slugcat's customization.dat");
  const looks: Look[] = [];
  for (const entry of root as NrbfObject[]) {
    if (!entry || !String(entry.$class).includes("Customization")) continue;
    const look: Look = { id: "", name: "", parts: {} };
    for (const sprite of (Array.isArray(entry.CustomSprites) ? entry.CustomSprites : []) as NrbfObject[]) {
      const part = typeof sprite?.Sprite === "string" ? sprite.Sprite.toUpperCase() : "";
      if (!PART_IDS.includes(part)) continue;
      const sheet = typeof sprite.SpriteSheetID === "string" ? sprite.SpriteSheetID : "";
      const color = COLOR_PARTS.includes(part) ? colorOf(sprite.ColorHex) : undefined;
      const skin = sheet && sheet !== DEFAULT_SHEET ? sheet : undefined;
      if (skin || color) look.parts[part] = { ...(skin ? { skin } : {}), ...(color ? { color } : {}) };
    }
    const tail = entry.CustomTail as NrbfObject | null;
    if (tail) {
      const tailColor = colorOf(tail.ColorHex);
      if (tailColor && !look.parts.TAIL?.color) look.parts.TAIL = { ...look.parts.TAIL, color: tailColor };
      if (tail.CustTailShape === true) {
        // (DMS keeps these as 32-bit floats: 1.6 is saved as 1.60000002…, so round.)
        const value = (n: unknown, fallback: number) => Math.round((Number(n) || fallback) * 1000) / 1000;
        const shape: TailShape = {
          length: value(tail.Length, 4), wideness: value(tail.Wideness, 1), roundness: value(tail.Roundness, 0.1),
        };
        look.tail = clampTail(shape);
      }
      if (tail.AsymTail === true) look.asymmetricTail = true;
    }
    if (Object.keys(look.parts).length === 0 && !look.tail && !look.asymmetricTail) continue;
    const slugcat = typeof entry.Slugcat === "string" ? entry.Slugcat : "Slugcat";
    const player = Number(entry.PlayerNumber) || 0;
    const id = CHARACTER_IDS[slugcat];
    const character = CHARACTERS.find(([c]) => c === id)?.[1] ?? slugcat; // (e.g. "Slugpup" as it is)
    look.name = player > 0 ? `${character} (player ${player + 1})` : character;
    look.id = `dms:${slugcat}:${player}`;
    looks.push(look);
  }
  return looks;
}
