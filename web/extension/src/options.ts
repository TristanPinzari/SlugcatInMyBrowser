// The options page (chrome://extensions -> Details -> Extension options, or
// the popup's "Skins" button): add Dress My Slugcat skins from a folder,
// see them, and remove them. Choosing a skin per Slugcat is in the popup.
import { listSkins, partName, readSkinFolder, removeSkin, saveSkins } from "./skins";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const picker = $<HTMLInputElement>("picker");
const list = $<HTMLUListElement>("list");
const empty = $<HTMLParagraphElement>("empty");
const removeAll = $<HTMLButtonElement>("removeAll");
const status = (text: string) => ($<HTMLParagraphElement>("status").textContent = text);

async function render(): Promise<void> {
  const skins = await listSkins();
  empty.hidden = skins.length > 0;
  removeAll.disabled = skins.length === 0;
  list.replaceChildren(...skins.map((skin) => {
    const item = document.createElement("li");
    const text = document.createElement("div");
    const name = document.createElement("strong");
    name.textContent = skin.name;
    const details = document.createElement("span");
    details.textContent = [
      skin.author && `by ${skin.author}`,
      skin.parts.map(partName).join(", "),
    ].filter(Boolean).join(" · ");
    text.append(name, details);
    const remove = document.createElement("button");
    remove.type = "button";
    remove.textContent = "Remove";
    remove.setAttribute("aria-label", `Remove ${skin.name}`);
    remove.addEventListener("click", async () => {
      await removeSkin(skin.id);
      status(`Removed ${skin.name}.`);
      await render();
    });
    item.append(text, remove);
    return item;
  }));
}

picker.addEventListener("change", async () => {
  const files = [...(picker.files ?? [])];
  picker.value = ""; // (so picking the same folder again works)
  if (files.length === 0) return;
  status("Reading…");
  try {
    const { skins, notes } = await readSkinFolder(files);
    if (skins.length > 0) await saveSkins(skins);
    const added = skins.length === 0 ? "" : skins.length === 1
      ? `Added ${skins[0].name}. Choose it for a Slugcat in the popup.`
      : `Added ${skins.length} skins. Choose them for your Slugcats in the popup.`;
    status([added, ...notes].filter(Boolean).join("\n"));
  } catch (error) {
    status(`Couldn't add the skins: ${error instanceof Error ? error.message : String(error)}`);
  }
  await render();
});

removeAll.addEventListener("click", async () => {
  await removeSkin(null);
  status("Removed all skins.");
  await render();
});

void render();
