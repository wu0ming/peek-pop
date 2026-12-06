import { currentProfile, defaultIsolatedProfile } from "../preview-policy.js";

const get = (id) => document.getElementById(id);
const translate = (key) => chrome.i18n.getMessage(key);
const section = get("site-settings");
const form = get("site-form");
const fields = form.querySelector("fieldset");
const profile = get("site-profile");
const scope = get("site-scope");
const pattern = get("site-pattern");
const patternField = get("site-pattern-field");
const status = get("action-status");
const nativePermission = { permissions: ["nativeMessaging"] };
const patterns = { exact: "", wildcard: "" };
let tabId;
let host;

function feedback(message, error = false) {
    status.textContent = message;
    status.toggleAttribute("data-error", error);
}

function profileLabel(value) {
    if (value === currentProfile) return translate("previewCurrentProfile");
    return value === defaultIsolatedProfile ? translate("previewLightProfile") : value;
}

function syncProfileHint() {
    get("site-profile-hint").textContent = translate(profile.value === currentProfile
        ? "previewInheritedManageHint"
        : "previewIsolatedManageHint");
}

async function ensureHelperAccess(selectedProfile) {
    if (selectedProfile === currentProfile || await chrome.permissions.request(nativePermission)) return true;
    feedback(translate("previewPermissionDenied"), true);
    return false;
}

function updateSummary(data) {
    get("site-domain").textContent = data.host;
    get("site-active").textContent = profileLabel(data.currentProfile);
    const matched = data.matchedPattern || translate("previewGlobalDefault");
    get("site-matched").textContent = profileLabel(data.matchedProfile) + " · " + matched;
}

function updatePattern() {
    const usePattern = scope.value !== "default";
    patternField.hidden = !usePattern;
    pattern.disabled = !usePattern;
    pattern.value = usePattern ? patterns[scope.value] : "";
    pattern.placeholder = scope.value === "wildcard" ? "*.example.com" : "example.com";
    pattern.setCustomValidity("");
}

async function request(mode, details = {}) {
    return chrome.runtime.sendMessage({
        action: "peekProfileEditor", mode, tabId, host, ...details,
    });
}

async function run(operation) {
    if (fields.disabled) return;
    fields.disabled = true;
    feedback("");
    try {
        await operation();
    } catch {
        feedback(translate("previewSettingsFailed"), true);
    } finally {
        fields.disabled = false;
    }
}

for (const element of document.querySelectorAll("[data-message]")) {
    element.textContent = translate(element.dataset.message);
}

get("open-options").addEventListener("click", async () => {
    try {
        await chrome.runtime.openOptionsPage();
        window.close();
    } catch {
        feedback(translate("previewSettingsFailed"), true);
    }
});

scope.addEventListener("change", updatePattern);
profile.addEventListener("change", syncProfileHint);
pattern.addEventListener("input", () => {
    patterns[scope.value] = pattern.value;
    pattern.setCustomValidity("");
});

form.addEventListener("submit", (event) => {
    event.preventDefault();
    const value = pattern.value.trim();
    if (scope.value !== "default" && (!value || value.startsWith("*.") !== (scope.value === "wildcard"))) {
        pattern.setCustomValidity(translate("previewInvalidDomain"));
        pattern.reportValidity();
        return;
    }
    const destination = {
        scope: scope.value === "default" ? "default" : "domain",
        pattern: value,
        profile: profile.value,
    };
    void run(async () => {
        if (!await ensureHelperAccess(destination.profile)) return;
        const result = await request("save", destination);
        if (result?.ok) {
            updateSummary(result);
            feedback(translate("previewSiteSaved"));
        } else {
            feedback(result?.error || translate("previewSettingsFailed"), true);
        }
    });
});

get("site-manage").addEventListener("click", () => {
    const selectedProfile = profile.value === currentProfile ? defaultIsolatedProfile : profile.value;
    profile.value = selectedProfile;
    syncProfileHint();
    void run(async () => {
        if (!await ensureHelperAccess(selectedProfile)) return;
        const result = await request("manage", { profile: selectedProfile });
        if (result?.ok) window.close();
        else feedback(result?.error || translate("previewHostFailed"), true);
    });
});

async function init() {
    try {
        const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
        if (!Number.isInteger(tab?.id)) return;
        tabId = tab.id;
        const data = await request("read");
        if (!data?.ok) return;
        host = data.host;
        updateSummary(data);
        profile.replaceChildren(...data.profiles.map((name) => new Option(profileLabel(name), name)));
        const isInherited = data.matchedProfile === currentProfile;
        profile.value = isInherited ? defaultIsolatedProfile : data.matchedProfile;
        const isWildcard = data.matchedPattern?.startsWith("*.");
        patterns.exact = isWildcard ? data.pattern : data.matchedPattern || data.pattern;
        patterns.wildcard = isWildcard ? data.matchedPattern : data.wildcardPattern || "";
        if (!isInherited && isWildcard) scope.value = "wildcard";
        if (!isInherited && !data.matchedPattern) scope.value = "default";
        scope.querySelector('[value="wildcard"]').disabled = !patterns.wildcard;
        updatePattern();
        syncProfileHint();
        section.hidden = false;
    } catch {
        feedback(translate("previewSettingsFailed"), true);
    }
}

void init();
