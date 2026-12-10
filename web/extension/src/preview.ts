// The look editor's dresser view: one Slugcat in a box, drawn by the same
// simulation frame (frame.html) the extension lays over web pages, fed by this
// instead of the content script. The box's bottom is the floor and a ledge in
// it is terrain to climb; the Slugcat can be picked up. It wears what
// show() says, or a look given to tryLook (the one being edited, or an
// option being hovered), so edits show straight away. Messages sent before
// the frame has loaded wait in the channel and arrive in order.
import type { KeyedSlugcat } from "../../site/src/slugcat/engine";
import type { FromFrame, ToFrame } from "./protocol";
import type { Look } from "./skins";

export interface Preview {
  /** The Slugcat to show (character, size, pup look, and skin or look). */
  show(slugcat: Omit<KeyedSlugcat, "key">): void;
  /** Holds it in place: it still looks around and can be picked up. */
  setStill(still: boolean): void;
  /** T-poses it: arms held straight out (they're usually tucked out of sight). */
  setTPose(raised: boolean): void;
  /** Wears this look in place of the saved one with its id (null: the saved ones); nothing is saved. */
  tryLook(look: Look | null): void;
}

/** How much bigger than on a page the Slugcat is drawn, to see its sprites. */
const ZOOM = 2;

export function createPreview(stage: HTMLElement, ledge: HTMLElement): Preview {
  const frameUrl = chrome.runtime.getURL("frame.html");
  const iframe = document.createElement("iframe");
  iframe.src = frameUrl;
  iframe.title = "Preview";
  iframe.tabIndex = -1;
  // The frame runs at 1/ZOOM of the box's size, scaled up: the simulation
  // works in the frame's own pixels, so everything below divides by ZOOM.
  // (color-scheme as in content.ts: the frame is drawn transparent only when they match.)
  iframe.style.cssText = [
    "position:absolute", "left:0", "top:0", `width:${100 / ZOOM}%`, `height:${100 / ZOOM}%`,
    `transform:scale(${ZOOM})`, "transform-origin:0 0", "border:0", "background:transparent",
    "pointer-events:none", "color-scheme:light",
  ].join(";");
  stage.append(iframe);

  const channel = new MessageChannel();
  const port = channel.port1;
  const send = (message: ToFrame) => port.postMessage(message);
  let hits: number[] = [];
  let shown = false;
  port.onmessage = (event: MessageEvent<FromFrame>) => {
    if (event.data.type === "tick") hits = event.data.hits;
    else console.warn(`The preview failed to start: ${event.data.message}`);
  };
  iframe.addEventListener("load", () => {
    // Scaled up as crisp pixels, as in the game. (The frame is this extension's own page.)
    const canvas = iframe.contentDocument?.querySelector("canvas");
    if (canvas) canvas.style.imageRendering = "pixelated";
    iframe.contentWindow?.postMessage({ type: "connect" }, new URL(frameUrl).origin, [channel.port2]);
  }, { once: true });
  send({ type: "collide", enabled: false });

  // Pointer, in the frame's pixels: the Slugcat looks at it, and a press on it picks it up.
  let pointerX = -1000, pointerY = -1000, buttons = 0, pressed = false, dragging = false;
  const local = (e: PointerEvent) => {
    const r = stage.getBoundingClientRect();
    pointerX = (e.clientX - r.left) / ZOOM;
    pointerY = (e.clientY - r.top) / ZOOM;
    buttons = e.buttons;
  };
  window.addEventListener("pointermove", local);
  stage.addEventListener("pointerdown", (e) => {
    local(e);
    pressed = true;
    if (e.button !== 0) return;
    for (let k = 0; k + 2 < hits.length; k += 3) {
      if (Math.hypot(pointerX - hits[k], pointerY - hits[k + 1]) > hits[k + 2]) continue;
      dragging = true;
      e.preventDefault();
      send({ type: "pointerdown", x: pointerX, y: pointerY });
      break;
    }
  });
  const release = (e: PointerEvent) => {
    local(e);
    if (dragging) send({ type: "pointerup" });
    dragging = false;
  };
  window.addEventListener("pointerup", release);
  window.addEventListener("pointercancel", release);

  // Every frame: the box's size, the ledge and the pointer.
  const tick = () => {
    const box = stage.getBoundingClientRect(), l = ledge.getBoundingClientRect();
    if (box.width < 1 || box.height < 1) { // hidden (the editor is closed): nothing to show
      requestAnimationFrame(tick);
      return;
    }
    const x = (l.left - box.left) / ZOOM, y = (l.top - box.top) / ZOOM, w = l.width / ZOOM, h = l.height / ZOOM;
    send({
      type: "input",
      terrain: [1, Math.round(x), Math.round(y), Math.round(w), Math.round(h)],
      rects: [x, y, w, h],
      scrollX: 0, scrollY: 0,
      width: Math.round(box.width / ZOOM), height: Math.round(box.height / ZOOM),
      pointerX, pointerY, buttons, pressed,
    });
    pressed = false;
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);

  return {
    show(slugcat) {
      if (!shown) {
        shown = true;
        // The first time: standing in the middle of the ledge, facing right
        // (SlugcatWeb.SetPetMotion's layout: chest, hips, their velocities,
        // facing). Otherwise a new Slugcat drops in somewhere at random.
        const box = stage.getBoundingClientRect(), l = ledge.getBoundingClientRect();
        const x = (l.left + l.width / 2 - box.left) / ZOOM, top = (l.top - box.top) / ZOOM;
        send({ type: "place", motions: { preview: [x + 2, top - 30, x - 2, top - 14, 0, 0, 0, 0, 1] } });
      }
      send({ type: "slugcats", slugcats: [{ key: "preview", ...slugcat }] });
    },
    setStill(on) {
      send({ type: "still", enabled: on });
    },
    setTPose(on) {
      send({ type: "tPose", enabled: on });
    },
    tryLook(look) {
      send({ type: "tryLook", look });
    },
  };
}
