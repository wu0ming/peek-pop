import { talkToProfileHost } from "./native-preview.js";
import {
  currentProfile,
  maxProfileRules,
  normalizeDomainPattern,
  normalizeProfile,
  normalizeProfileSettings,
  ruleForUrl,
} from "./preview-policy.js";

const nativePermission = { permissions: ["nativeMessaging"] };
let pendingEdit = Promise.resolve();

function failure(key) {
  return { ok: false, error: chrome.i18n.getMessage(key) };
}

function describeSettings(url, settings) {
  const host = normalizeDomainPattern(url.hostname);
  const rule = ruleForUrl(url, settings);
  return {
    ok: true,
    host,
    pattern: host,
    wildcardPattern: host && host.includes(".")
      ? normalizeDomainPattern("*." + host.replace(/^www\./, ""))
      : null,
    currentProfile,
    matchedProfile: rule?.profile ?? settings.defaultProfile,
    matchedPattern: rule?.pattern ?? null,
    profiles: [...new Set([
      currentProfile,
      settings.defaultProfile,
      ...settings.rules.map((item) => item.profile),
    ])],
  };
}

async function updateSettings(request, profile, url) {
  const stored = await chrome.storage.local.get("previewProfiles");
  const settings = normalizeProfileSettings(stored.previewProfiles);
  if (request.scope === "default") {
    settings.defaultProfile = profile;
  } else if (request.scope === "domain") {
    const pattern = normalizeDomainPattern(request.pattern);
    if (!pattern) return failure("previewInvalidDomain");
    const existing = settings.rules.find((item) => item.pattern === pattern);
    if (existing) {
      existing.profile = profile;
    } else {
      if (settings.rules.length >= maxProfileRules) return failure("previewRulesLimit");
      settings.rules.push({ pattern, profile });
    }
  } else {
    return failure("previewSettingsFailed");
  }
  await chrome.storage.local.set({ previewProfiles: settings });
  return describeSettings(url, settings);
}

export async function handleProfileEditor(request, sender, lookupPreview) {
  if (sender.id !== chrome.runtime.id ||
      sender.url !== chrome.runtime.getURL("action/action.html") ||
      !Number.isInteger(request.tabId)) {
    return { ok: false };
  }
  const tab = await chrome.tabs.get(request.tabId);
  if (!tab?.active || !tab.url || tab.incognito) return { ok: false };
  const url = new URL(tab.url);
  if (url.protocol !== "http:" && url.protocol !== "https:") return { ok: false };

  const host = normalizeDomainPattern(url.hostname);
  if (!host || (await chrome.runtime.getPlatformInfo()).os !== "win") {
    return { ok: false };
  }
  const { previewProfiles } = await chrome.storage.local.get("previewProfiles");
  const settings = normalizeProfileSettings(previewProfiles);
  if (request.mode === "read") return describeSettings(url, settings);
  if (request.host !== host) return failure("previewDomainChanged");

  const profile = normalizeProfile(request.profile);
  if (!profile) return failure("previewInvalidProfile");
  if (profile !== currentProfile && !(await chrome.permissions.contains(nativePermission))) {
    return failure("previewPermissionRequired");
  }
  if (request.mode === "save") {
    const task = pendingEdit.then(() => updateSettings(request, profile, url));
    pendingEdit = task.catch(() => {});
    return task;
  }
  if (request.mode === "manage") {
    if (profile === currentProfile) {
      const preview = await lookupPreview(tab);
      const windows = await chrome.windows.getAll({ windowTypes: ["normal"] });
      const sameProfile = windows.filter((window) => !window.incognito);
      const owner = sameProfile.find((window) =>
        window.id === (preview?.originWindowId ?? tab.windowId),
      ) || sameProfile[0];
      const extensionsUrl = "chrome://extensions/";
      if (owner) await chrome.tabs.create({ windowId: owner.id, url: extensionsUrl });
      else await chrome.windows.create({ type: "normal", url: extensionsUrl });
    } else {
      const response = await talkToProfileHost({ profile, action: "manage" });
      if (response?.ok !== true) return failure("previewHostFailed");
    }
    return { ok: true };
  }
  return { ok: false };
}
