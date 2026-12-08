// Background script: keeps "Follow tabs" working when the popup isn't open.
// The browser can drop the registered auto.js when the extension is updated
// or reloaded, so it registers it again on install, update and browser start
// (and starts it in the tabs already open). If you take the all-sites
// permission back in the browser's settings, Follow tabs turns off.
import { ALL_SITES, loadSettings, saveSettings, setFollowScript } from "./settings";

async function restore(): Promise<void> {
  const settings = await loadSettings();
  if (!settings.follow) return;
  if (!(await chrome.permissions.contains(ALL_SITES))) {
    settings.follow = false;
    await saveSettings(settings);
    await setFollowScript(false);
    return;
  }
  await setFollowScript(true);
}

chrome.runtime.onInstalled.addListener(() => void restore());
chrome.runtime.onStartup.addListener(() => void restore());
chrome.permissions.onRemoved.addListener(() => void restore());
