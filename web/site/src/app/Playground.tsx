"use client";

import { useState } from "react";
import SlugcatLayer, {
  type PetConfig,
  type SlugcatId,
  type SlugcatSize,
} from "@/slugcat/SlugcatLayer";
import { DEFAULT_MAX_PETS } from "@/slugcat/runtime";
import styles from "./page.module.css";

const CHARACTERS: Array<[SlugcatId, string]> = [
  ["white", "Survivor"],
  ["yellow", "Monk"],
  ["red", "Hunter"],
  ["gourmand", "Gourmand"],
  ["artificer", "Artificer"],
  ["spearmaster", "Spearmaster"],
  ["rivulet", "Rivulet"],
  ["saint", "Saint"],
  ["inv", "Inv"],
  ["watcher", "Watcher"],
];

const SIZES: SlugcatSize[] = ["Small", "Normal", "Large"];

let nextKey = 1;
const newPet = (copy?: PetConfig): PetConfig => ({
  key: `pet-${nextKey++}`,
  slugcat: copy?.slugcat ?? "white",
  size: copy?.size ?? "Large",
  pup: copy?.pup ?? false,
});

/** The pet list (one row per Slugcat) plus the overlay; terrain cards are in page.tsx. */
export default function Playground() {
  // Start with one of each character, all Normal size.
  const [pets, setPets] = useState<PetConfig[]>(() =>
    CHARACTERS.map(([slugcat]) =>
      newPet({ key: "", slugcat, size: "Normal", pup: false }),
    ),
  );
  const [pupAvailable, setPupAvailable] = useState(false);
  const [maxPets, setMaxPets] = useState(DEFAULT_MAX_PETS);
  const [collide, setCollide] = useState(false);
  // Off by default: the sound clips are only downloaded once this is ticked.
  const [sound, setSound] = useState(false);
  const [pixelGrid, setPixelGrid] = useState(false);

  const update = (key: string, change: Partial<PetConfig>) =>
    setPets((list) =>
      list.map((pet) => (pet.key === key ? { ...pet, ...change } : pet)),
    );
  const remove = (key: string) =>
    setPets((list) => list.filter((pet) => pet.key !== key));
  // A new Slugcat copies the last one's settings, so "same kind" is one click.
  const add = () => setPets((list) => [...list, newPet(list.at(-1))]);

  return (
    <div className={styles.controls} data-slugcat-terrain>
      <div className={`${styles.petRow} ${styles.fullRow}`}>
        <button type="button" onClick={add} disabled={pets.length >= maxPets}>
          {pets.length >= maxPets
            ? `Maximum ${maxPets} Slugcats`
            : "Add Slugcat"}
        </button>
        <button type="button" onClick={() => setPets([])}>
          {`Remove all (${pets.length})`}
        </button>
      </div>
      <div className={`${styles.petRow} ${styles.fullRow}`}>
        <button
          type="button"
          aria-pressed={collide}
          onClick={() => setCollide((on) => !on)}
        >
          {`Collide: ${collide ? "On" : "Off"}`}
        </button>
        <button
          type="button"
          aria-pressed={sound}
          onClick={() => setSound((on) => !on)}
        >
          {`Sound: ${sound ? "On" : "Off"}`}
        </button>
      </div>
      <div className={`${styles.petRow} ${styles.fullRow}`}>
        <button
          type="button"
          aria-pressed={pixelGrid}
          onClick={() => setPixelGrid((on) => !on)}
          title="Crisp: Rain World's even pixel grid (sizes snap to whole pixels)"
        >
          {`Pixels: ${pixelGrid ? "Crisp" : "Smooth"}`}
        </button>
      </div>
      <div className={styles.petList}>
        {pets.map((pet, index) => (
          <div key={pet.key} className={styles.petRow}>
            <span className={styles.petNumber}>{index + 1}</span>
            <select
              aria-label="Character"
              value={pet.slugcat}
              onChange={(e) =>
                update(pet.key, { slugcat: e.target.value as SlugcatId })
              }
            >
              {CHARACTERS.map(([id, name]) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
            </select>
            <select
              aria-label="Size"
              value={pet.size}
              onChange={(e) =>
                update(pet.key, { size: e.target.value as SlugcatSize })
              }
            >
              {SIZES.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
            <label
              title={
                pupAvailable ? "Slugpup look" : "Needs the More Slugcats atlas"
              }
            >
              <input
                type="checkbox"
                checked={pet.pup}
                disabled={!pupAvailable}
                onChange={(e) => update(pet.key, { pup: e.target.checked })}
              />{" "}
              Pup
            </label>
            <button
              type="button"
              onClick={() => remove(pet.key)}
              aria-label={`Remove Slugcat ${index + 1}`}
            >
              Remove
            </button>
          </div>
        ))}
      </div>
      <SlugcatLayer
        pets={pets}
        collide={collide}
        sound={sound}
        pixelGrid={pixelGrid}
        onReady={({ pupAvailable, maxSlugcats }) => {
          setPupAvailable(pupAvailable);
          setMaxPets(maxSlugcats);
        }}
      />
    </div>
  );
}
