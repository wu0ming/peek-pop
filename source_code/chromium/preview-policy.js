export const currentProfile = "current";
export const defaultIsolatedProfile = "light";
export const maxProfileRules = 100;

export function normalizeProfile(value) {
  if (typeof value !== "string") return null;
  const profile = value.trim();
  return /^[a-z0-9][a-z0-9-]{0,31}$/.test(profile) ? profile : null;
}

export function normalizeDomainPattern(value) {
  if (typeof value !== "string") return null;
  const pattern = value.trim();
  const wildcard = pattern.startsWith("*.");
  const name = wildcard ? pattern.slice(2) : pattern;
  if (!name || /[\s*/:@?#%\\]/u.test(name)) return null;
  try {
    const host = new URL("https://" + name).hostname.replace(/\.$/, "");
    const labels = host.split(".");
    if (host.length > 253 || labels.some((label) =>
      !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label)
    )) return null;
    if (wildcard && (labels.length < 2 || /^\d+\.\d+\.\d+\.\d+$/.test(host))) {
      return null;
    }
    return wildcard ? "*." + host : host;
  } catch {
    return null;
  }
}

export function normalizeProfileSettings(value) {
  const defaultProfile = normalizeProfile(value?.defaultProfile) ?? currentProfile;
  const sourceRules = Array.isArray(value?.rules) ? value.rules : [];
  const rules = [];
  const patterns = new Set();
  for (const rule of sourceRules.slice(0, maxProfileRules)) {
    const pattern = normalizeDomainPattern(rule?.pattern);
    const profile = normalizeProfile(rule?.profile);
    if (!pattern || !profile || patterns.has(pattern)) continue;
    patterns.add(pattern);
    rules.push({ pattern, profile });
  }
  return { defaultProfile, rules };
}

export function ruleForUrl(url, settings) {
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  const host = url.hostname.replace(/\.$/, "");
  let match = null;
  for (const rule of settings.rules) {
    if (rule.pattern === host) return rule;
    if (!rule.pattern.startsWith("*.")) continue;
    const suffix = rule.pattern.slice(1);
    if ((!match || rule.pattern.length > match.pattern.length) &&
        (host === suffix.slice(1) || host.endsWith(suffix))) {
      match = rule;
    }
  }
  return match;
}

export function profileForUrl(url, settings) {
  if (url.protocol !== "http:" && url.protocol !== "https:") return currentProfile;
  return ruleForUrl(url, settings)?.profile ?? settings.defaultProfile;
}
