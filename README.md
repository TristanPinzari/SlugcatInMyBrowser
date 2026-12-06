# Slugcat In My Website

**Live: [tristanpinzari.github.io/SlugcatInMyWebsite](https://tristanpinzari.github.io/SlugcatInMyWebsite/)**

![Eight Slugcats walking, climbing and jumping between the ledges of the playground page](morescugsboingboing.gif)

Rain World's Slugcats living on a web page. A C# simulation (AI, movement,
physics, procedural animation) is compiled to WebAssembly and drawn on a canvas
over a Next.js page. Page elements marked as terrain become ledges and walls the
Slugcats walk, climb and jump between.

Based on the desktop pet [SlugcatInMyMonitor](https://github.com/leesiuuuu/Slugcat-In-My-Monitor),
reduced to the shared simulation plus a browser host. This is an unofficial fan
project, not affiliated with Videocult or Akupara Games.

## Requirements

- Windows with a purchased, locally installed copy of **Rain World**, only to
  (re-)extract the sprites; the extracted ones are committed in assets/ingested
- [.NET 9 SDK](https://dotnet.microsoft.com/download)
- Node.js 20 or later

## Getting started

```powershell
# 1. Extract the Slugcat sprites from your Rain World install (once).
#    Finds the game through Steam; otherwise pass --rain-world "<game folder>".
dotnet run --project tools/Ingest

# 2. Install and run the site. The first run also builds the WebAssembly bundle.
cd web/site
npm install
npm run dev
```

Open http://localhost:3000.

## When to rebuild

| You changed                                  | Do this                                                                       |
| -------------------------------------------- | ----------------------------------------------------------------------------- |
| `web/site/src` (TypeScript, React, CSS)      | Nothing; `npm run dev` hot-reloads it (`npm run embed` rebuilds `slugcat.js`) |
| `web/site/public/config.json`                | Reload the page                                                               |
| C# in `src/SlugcatCore` or `web/SlugcatWasm` | `npm run wasm` in `web/site`, then fully reload the page                      |
| The Rain World install                       | `dotnet run --project tools/Ingest`, then `npm run wasm`                      |

The .NET runtime loads once per page, so C# changes need a full reload (Ctrl+R);
hot reload alone keeps the old simulation running.

## Adding Slugcats to your own site

Works on any site: plain HTML, React, Vue, WordPress and so on.

1. **Get the `slugcat/` folder.** `npm run wasm` in `web/site` builds it into
   `web/site/public/slugcat/`: `slugcat.js`, the .NET runtime (`_framework/`),
   the sprites (`atlas/`) and the settings (`config.json`).
2. **Put it where your site serves static files**: next to your `index.html`,
   or in `public/` (Next.js, Vite, Astro) or `static/` (SvelteKit, Hugo).
3. **Add the script once**, in a layout shared by every page:

   ```html
   <script
     src="/slugcat/slugcat.js"
     data-slugcats="survivor saint:large rivulet:small:pup"
     defer
   ></script>
   ```

4. **Mark what they can walk on** with an attribute on any element:

   ```html
   <nav data-slugcat-terrain>…</nav>
   <img data-slugcat-terrain="circle" src="avatar.png" />
   ```

5. **Optional: change the settings** in `slugcat/config.json`: the Slugcat cap,
   how often they use their abilities, and how readily each character hops off
   ledges (see [Settings](#settings-configjson)). Just reload the page after
   editing; nothing needs rebuilding.

The script draws a full-window canvas on top of the page; clicks pass through
it, except on a Slugcat, which you can pick up and throw. It finds
`_framework/`, `atlas/` and `config.json` next to itself, so the folder works
at any path.

When you update to a newer `slugcat/` folder, its `config.json` has the
default values again: copy your edited one back over it, or keep your settings
outside the folder and point `data-config` at them.

### Script options

| Attribute       | Meaning                                                                                                                                                                                                                                    |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `data-slugcats` | Slugcats to start with, separated by spaces: `name[:size][:pup]`. Names: `survivor` (or `white`), `monk` (`yellow`), `hunter` (`red`), `gourmand`, `artificer`, `spearmaster`, `rivulet`, `saint`, `inv`, `watcher`. Default: one Survivor |
| `data-size`     | Default size: `small`, `normal` (default), `large`                                                                                                                                                                                         |
| `data-collide`  | Slugcats bump into each other                                                                                                                                                                                                              |
| `data-config`   | URL of the settings file (default: `config.json` next to `slugcat.js`; see [Settings](#settings-configjson))                                                                                                                               |
| `data-z-index`  | z-index of the canvas (default 1000)                                                                                                                                                                                                       |

### Terrain

- `data-slugcat-terrain`: the element's top is a ledge and its sides are walls.
- `data-slugcat-terrain="circle"` (or `"ellipse"`): they walk over the round outline.
- The bottom of the window is the floor. Ledges stay put while the page scrolls.
- Elements are re-measured every frame, so terrain added later (or by a
  single-page app's navigation) works automatically.

### From code

The script exposes `window.Slugcats`:

```js
const key = Slugcats.add("artificer", { size: "Large", pup: false }); // null at the cap
Slugcats.update(key, { slugcat: "saint" });
Slugcats.remove(key);
Slugcats.removeAll();
Slugcats.list(); // [{ key, slugcat, size, pup }, ...]
Slugcats.setCollide(true);
await Slugcats.ready; // { pupAvailable, maxSlugcats }
Slugcats.destroy(); // remove the overlay
```

### In this repo's React code

The demo page uses the same engine through a React component:

```tsx
import SlugcatLayer from "@/slugcat/SlugcatLayer";

<SlugcatLayer
  pets={[{ key: "a", slugcat: "saint", size: "Large", pup: false }]}
  collide
/>;
```

The sprites are Rain World's: keep it to personal, non-commercial sites, and
credit the game and this project.

## Settings (`config.json`)

On your own site, this is `slugcat/config.json` (or whatever `data-config`
points to). On this repo's demo site, it's `web/site/public/config.json`.
Either way, reload the page after editing it. The file explains each setting
in `"// ..."` keys: JSON has no comments, so keys starting with `//` are notes
that the loader skips, and you can add your own.

```json
{
  "maxSlugcats": 8,
  "abilityRest": {
    "default": { "minSeconds": 20, "maxSeconds": 45 },
    "artificer": { "minSeconds": 20, "maxSeconds": 45 },
    "saint": { "minSeconds": 20, "maxSeconds": 45 },
    "spearmaster": { "minSeconds": 20, "maxSeconds": 45 }
  },
  "dropOff": {
    "default": { "minSeconds": 5, "maxSeconds": 11, "eagerness": 1 },
    "monk": { "eagerness": 0.5 },
    "rivulet": { "eagerness": 2 }
  }
}
```

- `maxSlugcats`: how many Slugcats can be active at once.
- `abilityRest`: after an explosive jump, tongue shot, spear throw or (Watcher)
  vanishing, a Slugcat waits a random time in this range before using its
  ability again. `0`/`0` disables the rest.
- `dropOff`: how readily a Slugcat hops off the edge of the element it's on.
  - `minSeconds`/`maxSeconds`: the wait between hops (default 5–11).
  - `eagerness`: `1` is the default, `0` means never. Higher values make hopping
    more tempting and also let less confident Slugcats do it, and above `1` a
    Slugcat in the middle of an element sometimes walks to the nearer edge just
    to hop off (bold characters like Artificer and Rivulet already hop more than
    cautious ones like Monk).
  - Every field is optional: character entries fill gaps from `default`.
- Character keys: `default`, `survivor`, `monk`, `hunter`, `gourmand`,
  `artificer`, `spearmaster`, `rivulet`, `saint`, `inv`, `watcher`.

Problems in the file are reported in the browser console and fall back to defaults.

## Deploying to GitHub Pages

`.github/workflows/deploy.yml` builds and publishes the site on every push to
`main`, at `https://<user>.github.io/<repo>/`.

1. On GitHub: **Settings → Pages → Build and deployment → Source: GitHub Actions**.
2. Commit the extracted sprites in `assets/ingested/` (the build server has no
   Rain World install to extract them from) and push.

Note that this makes Rain World's sprites public, in the repository and on the
site.

To try the exact Pages build locally: `$env:PAGES_BASE_PATH="/<repo>"; npm run build`
in `web/site` produces `web/site/out/`, which expects to be served under `/<repo>/`.

## Layout

| Path                   | What                                                                                                                                                                            |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/SlugcatCore`      | The simulation: AI, movement, physics, collision, pose, draw order                                                                                                              |
| `web/SlugcatWasm`      | Browser host: compiles SlugcatCore to WebAssembly, exposes a JavaScript API                                                                                                     |
| `web/site`             | Next.js demo site                                                                                                                                                               |
| `web/site/src/slugcat` | The overlay: `engine.ts` (loads the runtime, measures terrain, replays draw commands on a canvas), `embed.ts` (the standalone `slugcat.js`), `SlugcatLayer.tsx` (React wrapper) |
| `tools/Ingest`         | One-time sprite extraction from Rain World's `resources.assets`                                                                                                                 |
| `assets/ingested`      | Extracted sprites (`*.simmatlas`), committed for the Pages build                                                                                                                |

Rain World and related names and assets belong to their respective owners. Only
use sprites extracted from a copy of the game you own.
