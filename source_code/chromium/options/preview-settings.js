import { configs } from "../configs.js";
import {
  currentProfile,
  maxProfileRules,
  normalizeDomainPattern,
  normalizeProfile,
  normalizeProfileSettings,
} from "../preview-policy.js";

const byId = (id) => document.getElementById(id);
const message = (key) => chrome.i18n.getMessage(key);
const form = byId("previewSettings");
const reuse = byId("previewReuseMinutes");
const defaultProfile = byId("previewDefaultProfile");
const status = byId("previewSettingsStatus");
const panel = byId("previewProfilePanel");
const rules = byId("previewRules");
const addRule = byId("previewAddRule");
const grantHelper = byId("previewGrantHelper");
const save = form.querySelector('[type="submit"]');
const permission = { permissions: ["nativeMessaging"] };

function showStatus(key) {
  status.textContent = key ? message(key) : "";
}

async function grantHelperAccess() {
  const allowed = await chrome.permissions.request(permission);
  grantHelper.hidden = allowed;
  return allowed;
}

function addRuleRow(rule = {}, focus = false) {
  if (rules.children.length >= maxProfileRules) return;
  const row = document.createElement("div");
  row.className = "preview-rule";
  const pattern = document.createElement("input");
  pattern.required = true;
  pattern.maxLength = 255;
  pattern.spellcheck = false;
  pattern.placeholder = "*.example.com";
  pattern.setAttribute("aria-label", message("previewRuleDomain"));
  pattern.value = rule.pattern ?? "";
  const profile = document.createElement("input");
  profile.required = true;
  profile.maxLength = 32;
  profile.spellcheck = false;
  profile.placeholder = currentProfile;
  profile.setAttribute("aria-label", message("previewRuleProfile"));
  profile.value = rule.profile ?? "";
  const remove = document.createElement("button");
  remove.type = "button";
  remove.textContent = message("previewRemoveRule");
  remove.addEventListener("click", () => {
    row.remove();
    addRule.disabled = false;
    addRule.focus();
    showStatus("");
  });
  row.append(pattern, profile, remove);
  rules.append(row);
  addRule.disabled = rules.children.length >= maxProfileRules;
  if (focus) pattern.focus();
}

function readProfileSettings() {
  const profile = normalizeProfile(defaultProfile.value);
  if (!profile) {
    showStatus("previewInvalidProfile");
    defaultProfile.focus();
    return null;
  }
  const profiles = { defaultProfile: profile, rules: [] };
  const seen = new Set();
  for (const row of rules.children) {
    const [patternInput, profileInput] = row.querySelectorAll("input");
    const pattern = normalizeDomainPattern(patternInput.value);
    const ruleProfile = normalizeProfile(profileInput.value);
    if (!pattern || seen.has(pattern)) {
      showStatus(pattern ? "previewDuplicateDomain" : "previewInvalidDomain");
      patternInput.focus();
      return null;
    }
    if (!ruleProfile) {
      showStatus("previewInvalidProfile");
      profileInput.focus();
      return null;
    }
    seen.add(pattern);
    profiles.rules.push({ pattern, profile: ruleProfile });
  }
  return profiles;
}

async function init() {
  for (const item of form.parentElement.querySelectorAll("[data-preview-message]")) {
    item.textContent = message(item.dataset.previewMessage);
  }
  save.disabled = true;
  try {
    const [stored, platform] = await Promise.all([
      chrome.storage.local.get(["previewReuseMinutes", "previewProfiles"]),
      chrome.runtime.getPlatformInfo(),
    ]);
    reuse.value = stored.previewReuseMinutes ?? configs.previewReuseMinutes;
    if (platform.os === "win") {
      const profileSettings = normalizeProfileSettings(stored.previewProfiles);
      defaultProfile.value = profileSettings.defaultProfile;
      profileSettings.rules.forEach((rule) => addRuleRow(rule));
      grantHelper.hidden = await chrome.permissions.contains(permission);
      panel.hidden = false;
    } else {
      // Hidden controls must not participate in form validation.
      defaultProfile.disabled = true;
    }
  } catch {
    showStatus("previewSettingsFailed");
    return;
  }
  save.disabled = false;

  addRule.addEventListener("click", () => addRuleRow({}, true));
  grantHelper.addEventListener("click", async () => {
    try {
      showStatus(await grantHelperAccess() ? "previewHelperAllowed" : "previewPermissionDenied");
    } catch {
      showStatus("previewSettingsFailed");
    }
  });
  form.addEventListener("input", () => showStatus(""));
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const update = { previewReuseMinutes: reuse.valueAsNumber };
    if (!panel.hidden) {
      update.previewProfiles = readProfileSettings();
      if (!update.previewProfiles) return;
    }

    save.disabled = true;
    try {
      const profiles = update.previewProfiles;
      if (profiles && (profiles.defaultProfile !== currentProfile ||
          profiles.rules.some((rule) => rule.profile !== currentProfile))) {
        if (!(await grantHelperAccess())) {
          showStatus("previewPermissionDenied");
          return;
        }
      }
      await chrome.storage.local.set(update);
      showStatus("previewSettingsSaved");
    } catch {
      showStatus("previewSettingsFailed");
    } finally {
      save.disabled = false;
    }
  });
}

void init();
