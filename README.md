# Slugcat In My Website

**Live: [tristanpinzari.github.io/SlugcatInMyWebsite](https://tristanpinzari.github.io/SlugcatInMyWebsite/)**

![Eight Slugcats walking, climbing and jumping between the ledges of the playground page](slugcatsmessingaround.gif)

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

| You changed | Do this |
|---|---|
| `web/site/src` (TypeScript, React, CSS) | Nothing; `npm run dev` hot-reloads it |
| `web/site/public/config.json` | Reload the page |
| C# in `src/SlugcatCore` or `web/SlugcatWasm` | `npm run wasm` in `web/site`, then fully reload the page |
| The Rain World install | `dotnet run --project tools/Ingest`, then `npm run wasm` |

The .NET runtime loads once per page, so C# changes need a full reload (Ctrl+R);
hot reload alone keeps the old simulation running.

## Using it on a page

```tsx
import SlugcatLayer from "@/slugcat/SlugcatLayer";

<div data-slugcat-terrain>A ledge</div>
<div data-slugcat-terrain="circle" style={{ borderRadius: "50%" }}>Round</div>

<SlugcatLayer pets={[{ key: "a", slugcat: "saint", size: "Large", pup: false }]} collide />
```

- `data-slugcat-terrain`: the element's top is a ledge and its sides are walls.
  Use `"circle"` or `"ellipse"` for round elements.
- Characters: `white`, `yellow`, `red`, `gourmand`, `artificer`, `spearmaster`,
  `rivulet`, `saint`. Sizes: `Small`, `Normal`, `Large`. `pup` gives the Slugpup
  look.
- Drag a Slugcat to pick it up and throw it.

## Settings: `web/site/public/config.json`

```json
{
  "maxSlugcats": 8,
  "abilityRest": {
    "default":     { "minSeconds": 20, "maxSeconds": 45 },
    "artificer":   { "minSeconds": 20, "maxSeconds": 45 },
    "saint":       { "minSeconds": 20, "maxSeconds": 45 },
    "spearmaster": { "minSeconds": 20, "maxSeconds": 45 }
  }
}
```

- `maxSlugcats`: how many Slugcats can be active at once.
- `abilityRest`: after an explosive jump, tongue shot or spear throw, a Slugcat
  waits a random time in this range before using its ability again. `0`/`0`
  disables the rest.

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

| Path | What |
|---|---|
| `src/SlugcatCore` | The simulation: AI, movement, physics, collision, pose, draw order |
| `web/SlugcatWasm` | Browser host: compiles SlugcatCore to WebAssembly, exposes a JavaScript API |
| `web/site` | Next.js app: loads the runtime, measures terrain, replays draw commands on a canvas |
| `tools/Ingest` | One-time sprite extraction from Rain World's `resources.assets` |
| `assets/ingested` | Extracted sprites (`*.simmatlas`), committed for the Pages build |

Rain World and related names and assets belong to their respective owners. Only
use sprites extracted from a copy of the game you own.
