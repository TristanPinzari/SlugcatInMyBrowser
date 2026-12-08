"use client";

import { useEffect, useRef, useState } from "react";
import { startSlugcats, type KeyedSlugcat, type ReadyInfo, type SlugcatController } from "./engine";
import { asset } from "./paths";

export { TERRAIN_ATTRIBUTE, type SlugcatId, type SlugcatSize } from "./engine";

/** One Slugcat on the page. `key` identifies it across renders (like a React key). */
export type PetConfig = KeyedSlugcat;

interface Props {
  pets: PetConfig[];
  /** Slugcats bump into each other instead of passing through (default false). */
  collide?: boolean;
  /** Sound effects on or off; left out, "sound.enabled" in config.json decides (off by default). */
  sound?: boolean;
  /** Pixel grid mode: Rain World's even, chunky pixels (default false; see StartOptions.pixelGrid). */
  pixelGrid?: boolean;
  /** Called once the simulation is running, with what the loaded atlases allow. */
  onReady?: (info: ReadyInfo) => void;
}

/**
 * React wrapper around the Slugcat overlay (engine.ts): a full-viewport canvas
 * with Slugcats living on the page, one per entry in `pets` (up to
 * "maxSlugcats" from config.json). Adding, removing or editing entries spawns,
 * removes or changes the matching Slugcat.
 */
export default function SlugcatLayer({ pets, collide = false, sound, pixelGrid = false, onReady }: Props) {
  const controllerRef = useRef<SlugcatController | null>(null);
  const onReadyRef = useRef(onReady);
  useEffect(() => {
    onReadyRef.current = onReady;
  }, [onReady]);
  const [status, setStatus] = useState("");

  useEffect(() => {
    const controller = startSlugcats({
      baseUrl: new URL(asset("/slugcat/"), window.location.href).href,
      configUrl: asset("/config.json"),
      onStatus: setStatus,
    });
    controllerRef.current = controller;
    controller.ready.then((info) => onReadyRef.current?.(info), () => {});
    return () => {
      controller.destroy();
      controllerRef.current = null;
    };
  }, []);

  // These run after the effect above on mount, so the first list and the
  // collision setting reach the new controller too.
  useEffect(() => {
    controllerRef.current?.set(pets);
  }, [pets]);
  useEffect(() => {
    controllerRef.current?.setCollide(collide);
  }, [collide]);
  useEffect(() => {
    if (sound !== undefined) controllerRef.current?.setSound(sound);
  }, [sound]);
  useEffect(() => {
    controllerRef.current?.setPixelGrid(pixelGrid);
  }, [pixelGrid]);

  return status ? (
    <div role="status" style={{ position: "fixed", right: 12, bottom: 12, zIndex: 1001, font: "13px system-ui", opacity: 0.7 }}>
      {status}
    </div>
  ) : null;
}
