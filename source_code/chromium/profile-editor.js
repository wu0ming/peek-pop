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
  const tab = sender.tab;
  if (sender.id !== chrome.runtime.id || sender.frameId !== 0 || !tab?.url || tab.incognito) {
    return { ok: false };
  }
  const url = new URL(tab.url);
  if (url.protocol !== "http:" && url.protocol !== "https:") return { ok: false };

  const preview = await lookupPreview(tab);
  if (preview?.type !== "popup" || (await chrome.runtime.getPlatformInfo()).os !== "win") {
    return { ok: false };
  }
  const { previewProfiles } = await chrome.storage.local.get("previewProfiles");
  const settings = normalizeProfileSettings(previewProfiles);
  if (request.mode === "read") return describeSettings(url, settings);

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
      await chrome.tabs.create({ windowId: preview.originWindowId, url: "chrome://extensions/" });
    } else {
      const response = await talkToProfileHost({ profile, action: "manage" });
      if (response?.ok !== true) return failure("previewHostFailed");
    }
    return { ok: true };
  }
  return { ok: false };
}
