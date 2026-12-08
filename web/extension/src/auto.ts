// "Follow tabs": registered by the popup to run on every page (it needs the
// all-sites permission you grant when turning it on). It starts the Slugcats
// with your saved list once the page is actually visible, so background tabs
// don't each load the runtime, unless this site is skipped or the list is
// empty. From there, content.ts and handoff.ts carry on as usual: the Slugcats
// pick up from where they were in the tab you came from.
import { run } from "./content";
import { extensionAlive, loadSettings } from "./settings";

async function follow(): Promise<void> {
  if (window !== window.top) return; // the page itself, not its iframes
  if (globalThis.slugcatExtension) return; // already started (by the popup)
  const settings = await loadSettings();
  if (!settings.follow || settings.slugcats.length === 0) return;
  if (settings.excludedSites.includes(location.hostname)) return;

  if (document.visibilityState !== "visible") {
    await new Promise<void>((resolve) => {
      const onVisible = () => {
        if (document.visibilityState !== "visible") return;
        document.removeEventListener("visibilitychange", onVisible);
        resolve();
      };
      document.addEventListener("visibilitychange", onVisible);
    });
  }
  if (globalThis.slugcatExtension) return;
  // While it waited, the extension may have been reloaded or removed: then this
  // copy is left over and can't start anything (the new one takes over).
  if (!extensionAlive()) return;
  // Sound always starts off (the browser won't play it before you click the page).
  run({ action: "start", slugcats: settings.slugcats, collide: settings.collide, sound: false });
}

// (Quietly gives up if the extension is reloaded or removed while it waits.)
follow().catch(() => {});
