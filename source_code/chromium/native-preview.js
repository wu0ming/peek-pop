import {
  currentProfile,
  normalizeProfileSettings,
  profileForUrl,
} from "./preview-policy.js";

const host = "com.peekpop.profiles";

export function talkToProfileHost(request, browserApi = chrome) {
  return browserApi.runtime.sendNativeMessage(host, request);
}

function parseUrl(value) {
  try {
    return new URL(value);
  } catch {
    return null;
  }
}

export async function openIsolatedPreview(value, settings, sender, browserApi = chrome) {
  if (typeof value !== "string" || sender?.tab?.incognito) return false;
  const url = parseUrl(value);
  if (!url) return false;
  const profile = profileForUrl(url, normalizeProfileSettings(settings));
  if (profile === currentProfile) return false;

  const source = parseUrl(sender?.origin || sender?.url);
  const extensionUrl = new URL(browserApi.runtime.getURL("/"));
  const trustedSource = source && (
    (source.protocol === extensionUrl.protocol && source.host === extensionUrl.host) ||
    (sender.tab && (source.protocol === "http:" || source.protocol === "https:")));
  if (sender?.id !== browserApi.runtime.id || !trustedSource ||
      url.username || url.password || url.href.length > 8192) {
    throw new Error("Invalid isolated preview request");
  }

  const response = await talkToProfileHost({
    profile,
    url: url.href,
  }, browserApi);
  if (response?.ok !== true) {
    throw new Error("Could not open the local preview profile");
  }
  return true;
}
