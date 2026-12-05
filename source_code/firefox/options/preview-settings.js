import { configs } from "../configs.js";

const form = document.getElementById("previewSettings");
const reuse = document.getElementById("previewReuseMinutes");
const status = document.getElementById("previewSettingsStatus");
const save = form.querySelector('[type="submit"]');

for (const item of form.parentElement.querySelectorAll("[data-preview-message]")) {
  item.textContent = browser.i18n.getMessage(item.dataset.previewMessage);
}

async function init() {
  save.disabled = true;
  try {
    const stored = await browser.storage.local.get("previewReuseMinutes");
    reuse.value = stored.previewReuseMinutes ?? configs.previewReuseMinutes;
  } catch {
    status.textContent = browser.i18n.getMessage("previewSettingsFailed");
    return;
  }
  save.disabled = false;
}

form.addEventListener("input", () => { status.textContent = ""; });
form.addEventListener("submit", async (event) => {
  event.preventDefault();
  save.disabled = true;
  try {
    await browser.storage.local.set({ previewReuseMinutes: reuse.valueAsNumber });
    status.textContent = browser.i18n.getMessage("previewSettingsSaved");
  } catch {
    status.textContent = browser.i18n.getMessage("previewSettingsFailed");
  } finally {
    save.disabled = false;
  }
});

void init();
