import { configs } from "./configs.js";
import { openIsolatedPreview } from "./native-preview.js";
import { handleProfileEditor } from "./profile-editor.js";
import { createWindowReuse } from "./window-reuse.js";

let openPopups = [];
let activePopupCount = 0;
let lastContextX, lastContextY;
let theme, previewMode, previewModeEnable;

const previewApi = chrome;
const macPopupListeners = new Map();
const previewWindows = createWindowReuse(previewApi, {
  onClose(tabId) {
    macPopupListeners.get(tabId)?.();
    if (!openPopups.includes(tabId)) return;
    openPopups = openPopups.filter((id) => id !== tabId);
    activePopupCount = 0;
    for (const id of openPopups) {
      previewApi.tabs.sendMessage(id, { action: "REMOVE_BLUR" }).catch(() => {});
    }
  },
});

async function rememberPreviewBounds(window, domain) {
  const settings = await previewApi.storage.local.get([
    "popupWindowsInfo",
    "rememberPopupSizeAndPosition",
    "rememberPopupSizeAndPositionForDomain",
    "maximizeToSendPageBack",
  ]);
  if (window.state === "minimized" ||
      (window.state === "maximized" && settings.maximizeToSendPageBack)) return;

  const { rememberPopupSizeAndPosition, rememberPopupSizeAndPositionForDomain } = settings;
  if (!rememberPopupSizeAndPosition && !rememberPopupSizeAndPositionForDomain) return;
  const savedPositionAndSize = settings.popupWindowsInfo?.savedPositionAndSize || {};
  const { left, top, width, height } = window;
  const bounds = { left, top, width, height };
  if (Object.values(bounds).some((value) => !Number.isInteger(value))) return;
  if (rememberPopupSizeAndPosition) Object.assign(savedPositionAndSize, bounds);
  if (rememberPopupSizeAndPositionForDomain && domain) savedPositionAndSize[domain] = bounds;
  await previewApi.storage.local.set({ popupWindowsInfo: { savedPositionAndSize } });
}

function initMacPopup(tab, sourceTab) {
  if (!tab || !sourceTab) return;
  if (!openPopups.includes(sourceTab.id)) openPopups.push(sourceTab.id);
  if (!openPopups.includes(tab.id)) openPopups.push(tab.id);

  function cleanup() {
    chrome.tabs.onUpdated.removeListener(onUpdated);
    macPopupListeners.delete(tab.id);
  }

  function onUpdated(tabId, info, liveTab) {
    if (tabId !== tab.id || info.status !== "complete" || !liveTab.url ||
        liveTab.url.startsWith("about:blank")) return;
    cleanup();
    previewApi.tabs.sendMessage(tab.id, {
      action: "INIT_POPUP_LISTENER",
      originalTabId: sourceTab.id,
    }).catch(() => {});
  }

  macPopupListeners.get(tab.id)?.();
  macPopupListeners.set(tab.id, cleanup);
  chrome.tabs.onUpdated.addListener(onUpdated);
  previewApi.tabs.get(tab.id)
    .then((liveTab) => {
      if (macPopupListeners.get(tab.id) === cleanup) onUpdated(tab.id, liveTab, liveTab);
    })
    .catch(() => {
      if (macPopupListeners.get(tab.id) === cleanup) cleanup();
    });
}

chrome.windows.onBoundsChanged.addListener((window) => {
  if (window.state === "minimized") return;
  previewWindows.withPreviewWindow(window.id, rememberPreviewBounds).catch(console.error);
});

// Load user configurations from storage
async function loadUserConfigs() {
  return new Promise((resolve) => {
    chrome.storage.local.get(Object.keys(configs), (storedConfigs) => {
      const mergedConfigs = { ...configs, ...storedConfigs };
      Object.assign(configs, mergedConfigs);
      resolve(mergedConfigs);
    });
  });
}

// Initialize the extension
chrome.runtime.onInstalled.addListener(async (details) => {
  try {
    const storedConfigs = await chrome.storage.local.get(Object.keys(configs));
    const mergedConfigs = { ...configs, ...storedConfigs };
    Object.assign(configs, mergedConfigs);

    if (chrome.runtime.getBrowserInfo) {
      const browserInfo = await new Promise((resolve) =>
        chrome.runtime.getBrowserInfo(resolve),
      );
      configs.isFirefox = browserInfo.name === "Firefox";
    }

    if (chrome.runtime.getPlatformInfo) {
      const platformInfo = await new Promise((resolve) =>
        chrome.runtime.getPlatformInfo(resolve),
      );
      configs.isMac = platformInfo.os === "mac";
    }

    const keysToSave = Object.keys(configs).filter(
      (k) =>
        storedConfigs[k] === undefined || k === "isFirefox" || k === "isMac",
    );
    if (keysToSave.length > 0) {
      const defaultsToSave = {};
      for (const key of keysToSave) defaultsToSave[key] = configs[key];

      if (
        keysToSave.includes("dbclickToPreview") &&
        details.reason === "update"
      ) {
        defaultsToSave["dbclickToPreview"] = false;
      }

      await chrome.storage.local.set(defaultsToSave);
    }

    if (details.reason === "install") {
      chrome.tabs.create({ url: "options/options.html" });
    }

    chrome.contextMenus.removeAll();
    chrome.contextMenus.create({
      id: "showContextMenuItem",
      title: chrome.i18n.getMessage("previewItem"),
      contexts: ["link"],
    });
    chrome.contextMenus.create({
      id: "sendPageBack",
      title: chrome.i18n.getMessage("sendPageBack"),
      contexts: ["page"],
    });
  } catch (err) {
    console.error("Error during installation setup:", err);
  }
});

// Handle incoming messages
chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  handleMessage(request, sender).then(sendResponse).catch((error) => {
    console.error("Error in background script:", error);
    const message = error.message || String(error);
    sendResponse(request.action === "getZoomFactor"
      ? { error: message }
      : { status: "error", message });
  });
  return true;
});

async function handleMessage(request, sender) {
  const senderTab = sender.tab;
  switch (request.action) {
    case "peekProfileEditor":
      return handleProfileEditor(request, sender, previewWindows.previewFor).catch(() => ({
        ok: false,
        error: chrome.i18n.getMessage(request.mode === "manage" ? "previewHostFailed" : "previewSettingsFailed"),
      }));

    case "closeCurrentTab":
      await previewWindows.closeFromTab(senderTab, request.isEscDown === true);
      return { status: "close handled" };

    case "windowRegainedFocus":
      await previewWindows.sourceFocused(senderTab);
      if (request.handlePopupSizeAndPosition && senderTab) {
        await previewWindows.withPreviewWindow(senderTab.windowId, rememberPreviewBounds, senderTab.id);
      }
      if (senderTab) {
        const isPreview = Boolean(await previewWindows.previewFor(senderTab));
        chrome.contextMenus.update("sendPageBack", { visible: isPreview });
      }
      return { status: "window focus handled" };

    case "getWindowState": {
      const preview = await previewWindows.previewFor(senderTab);
      const window = senderTab
        ? await previewApi.windows.get(senderTab.windowId)
        : await previewApi.windows.getCurrent();
      return {
        status: "Window type sent",
        windowType: window.type,
        isMaximize: window.state === "maximized",
        isPreviewWindow: Boolean(preview),
      };
    }

    case "sendPageBack":
      await previewWindows.sendBack(senderTab);
      return { status: "send Page Back handled" };
  }

  if (request.handlePopupSizeAndPosition && senderTab) {
    await previewWindows.withPreviewWindow(senderTab.windowId, rememberPreviewBounds, senderTab.id);
    return { status: "item added" };
  }

  const userConfigs = await loadUserConfigs();
  if (!request.linkUrl) {
    if (userConfigs.showContextMenuItem && request.lastClientX !== undefined) {
      lastContextX = request.lastClientX;
      lastContextY = request.lastClientY;
    }
    chrome.contextMenus.update("showContextMenuItem", { visible: userConfigs.showContextMenuItem });
    if (senderTab) {
      const isPreview = Boolean(await previewWindows.previewFor(senderTab));
      chrome.contextMenus.update("sendPageBack", { visible: isPreview });
    }
  }

  if (request.action === "updateIcon") {
    theme = request.theme;
    previewMode = request.previewMode;
    previewModeEnable = userConfigs.previewModeEnable;
    updateIcon();
    return { status: "Icon update handled" };
  }

  if (request.action === "updateBadge") {
    const validLinks = userConfigs.collection
      .flatMap((item) => item.links || []) // Flatten links from all items
      .filter((link) => link.label !== "+" && link.label !== "↗️"); // Exclude specific labels

    // Update the toolbar badge with the count of valid links
    const linkCount = validLinks.length;
    const action = chrome.action || chrome.browserAction;
    if (linkCount !== 0) {
      action.setBadgeText({ text: linkCount.toString() });
      action.setBadgeBackgroundColor({ color: "#666666" });
    } else {
      action.setBadgeText({ text: "" });
    }
    return { status: "Badge updated" };
  }

  if (request.action === "addblur" || request.action === "removeblur") {
    const add = request.action === "addblur";
    activePopupCount = Math.max(0, activePopupCount + (add ? 1 : -1));
    if (add || activePopupCount === 0) {
      const action = add ? "ADD_BLUR" : "REMOVE_BLUR";
      for (const id of openPopups.slice(0, -1)) {
        previewApi.tabs.sendMessage(id, { action }).catch(() => {});
      }
    }
    return { status: "blur handled" };
  }

  const isGroup = request.action === "group" && request.links?.length > 0;
  const needsTab = request.linkUrl || isGroup || request.action === "getZoomFactor";
  const tab = senderTab || (needsTab
    ? (await previewApi.tabs.query({ active: true, currentWindow: true }))[0]
    : undefined);
  const zoom = request.action === "getZoomFactor" && tab ? await previewApi.tabs.getZoom(tab.id) : 1;
  if (request.action === "getZoomFactor") {
    if (!tab) throw new Error("No active tab found");
    return { zoom };
  }

  const updates = {};
  for (const [key, value] of Object.entries({
    lastClientX: request.lastClientX,
    lastClientY: request.lastClientY,
    lastScreenTop: request.top,
    lastScreenLeft: request.left,
    lastScreenWidth: request.width,
    lastScreenHeight: request.height,
  })) {
    if (value !== undefined) updates[key] = value * zoom;
  }
  if (Object.keys(updates).length) {
    await previewApi.storage.local.set(updates);
    Object.assign(userConfigs, updates);
  }

  if (!tab) return { status: "message processed" };
  if (request.trigger === "drag" && isUrlDisabled(tab.url, userConfigs.disabledUrls)) {
    return { status: "url disabled" };
  }

  let windowType;
  switch (request.trigger) {
    case "drag":
      windowType = userConfigs.windowType || "popup";
      break;
    case "hover":
      windowType = userConfigs.hoverWindowType || "popup";
      break;
    case "click":
      windowType = userConfigs.previewModeWindowType || "popup";
      break;
    case "tooltips":
      windowType = userConfigs.searchWindowType || "normal";
      break;
  }

  if (request.linkUrl) {
    try {
      if (!tab.incognito && await openIsolatedPreview(request.linkUrl, userConfigs.previewProfiles, sender)) {
        return { status: "link handled" };
      }
    } catch {
      const message = chrome.i18n.getMessage("previewHostFailed");
      await chrome.tabs.sendMessage(tab.id, { action: "peekProfileError", error: message }, { frameId: 0 })
        .catch(() => {});
      return { status: "error", message };
    }
    openLinkPreview(request.linkUrl, windowType);
    return { status: "link handled" };
  }
  if (isGroup) openLinkPreview(request.links.map((link) => link.url), "normal");
  return { status: "message processed" };

  function openLinkPreview(url, type) {
    previewApi.windows.get(tab.windowId).then((window) =>
      handleLinkInPopup(userConfigs, request.trigger, url, tab, window, type),
    ).catch(console.error);
  }
}

// Use the same requested bounds for native creation and restored popups.
async function handleLinkInPopup(settings, trigger, linkUrl, tab, sourceWindow, windowType) {
  if (!isValidUrl(linkUrl)) throw new Error("Invalid preview URL");
  const domain = new URL(Array.isArray(linkUrl) ? linkUrl[0] : linkUrl).hostname;
  const saved = settings.popupWindowsInfo?.savedPositionAndSize;
  let bounds = settings.rememberPopupSizeAndPositionForDomain && saved?.[domain];
  if (!bounds && settings.rememberPopupSizeAndPosition &&
      ["top", "left", "width", "height"].every((key) => Number.isFinite(Number(saved?.[key])))) {
    bounds = saved;
  }
  bounds ||= defaultPreviewBounds(settings, sourceWindow);

  const createData = {
    url: linkUrl,
    type: windowType,
    top: parseInt(bounds.top, 10),
    left: parseInt(bounds.left, 10),
    width: parseInt(bounds.width, 10),
    height: parseInt(bounds.height, 10),
    focused: !popupOpensInBackground(settings, trigger),
    incognito: tab.incognito ?? false,
  };

  await previewWindows.open(createData, tab, async (newWindow) => {
    if (settings.isMac) initMacPopup(newWindow.tabs?.[0], tab);
    await rememberPreviewBounds(newWindow, domain);
  });
}

function defaultPreviewBounds(settings, sourceWindow) {
  function dimension(value, percentage, sourceSize, fallback) {
    const percent = parseFloat(percentage);
    return percent > 0
      ? Math.round(sourceSize * Math.min(percent, 100) / 100)
      : parseInt(value, 10) || fallback;
  }

  const width = dimension(settings.popupWidth, settings.popupWidthInPercentage, sourceWindow.width, 1000);
  const height = dimension(settings.popupHeight, settings.popupHeightInPercentage, sourceWindow.height, 800);
  const screenWidth = settings.lastScreenWidth || sourceWindow.width;
  const screenHeight = settings.lastScreenHeight || sourceWindow.height;
  const screenLeft = settings.lastScreenLeft ?? sourceWindow.left ?? 0;
  const screenTop = settings.lastScreenTop ?? sourceWindow.top ?? 0;
  const centerX = screenLeft + (screenWidth - width) / 2;
  const centerY = screenTop + (screenHeight - height) / 2;
  const left = settings.tryOpenAtMousePosition ? settings.lastClientX ?? centerX : centerX;
  const top = settings.tryOpenAtMousePosition ? settings.lastClientY ?? centerY : centerY;

  return {
    left: Math.max(screenLeft, Math.min(left, screenLeft + screenWidth - width)),
    top: Math.max(screenTop, Math.min(top, screenTop + screenHeight - height)),
    width,
    height,
  };
}

function popupOpensInBackground(settings, trigger) {
  if (trigger === "drag") return settings.popupInBackground;
  if (trigger === "hover" || trigger === "tooltips") return settings.hoverPopupInBackground;
  if (trigger === "click") return settings.previewModePopupInBackground;
  return false;
}

// Function to handle URL validation
function isValidUrl(url) {
  if (Array.isArray(url)) return url.length > 0 && url.every(isValidUrl);
  try {
    new URL(url);
    return true;
  } catch (_) {
    return false;
  }
}

// Function to handle disabled URL checking
function isUrlDisabled(url, disabledUrls) {
  return disabledUrls.some((disabledUrl) => {
    // Check if the pattern is a regex
    if (disabledUrl.startsWith("/") && disabledUrl.endsWith("/")) {
      const regexPattern = disabledUrl.slice(1, -1); // Remove leading and trailing slashes
      try {
        const regex = new RegExp(regexPattern);
        return regex.test(url);
      } catch (e) {
        console.error("Invalid regex pattern:", regexPattern);
        return false;
      }
    }
    // Check if the pattern is a wildcard pattern
    else if (disabledUrl.includes("*")) {
      const regexPattern = disabledUrl
        .replace(/\\./g, "\\\\.") // Escape dots
        .replace(/\*/g, ".*"); // Replace wildcards with regex equivalent
      try {
        const regex = new RegExp(`^${regexPattern}$`);
        return regex.test(url);
      } catch (e) {
        console.error("Invalid wildcard pattern:", regexPattern);
        return false;
      }
    }
    // Check if the pattern is plain text
    else {
      return url === disabledUrl;
    }
  });
}

// Handle context menu item click
function onMenuItemClicked(info, tab) {
  if (info.menuItemId === "sendPageBack") {
    previewWindows.sendBack(tab).catch(console.error);
  }
  if (info.menuItemId === "showContextMenuItem") {
    // Send message to content script to handle preview
    chrome.tabs.sendMessage(tab.id, {
      linkUrl: info.linkUrl,
      trigger: "contextMenu",
      x: lastContextX,
      y: lastContextY,
    });
  }
}

chrome.contextMenus.onClicked.addListener(onMenuItemClicked);

chrome.commands.onCommand.addListener((command) => {
  if (command === "clickModeToggle") {
    chrome.storage.local.get("previewModeEnable", (data) => {
      const currentValue = data.previewModeEnable;
      const newValue = !currentValue;
      previewModeEnable = newValue;

      chrome.storage.local.set({ previewModeEnable: newValue }, () => {
        updateIcon();
      });
    });
  }
});

function updateIcon() {

  const iconPath = getIconPath({ theme, previewModeEnable, previewMode });

  chrome.action.setIcon({ path: { 128: iconPath } });
}

function getIconPath({ theme, previewModeEnable, previewMode }) {
  const isDark = theme === "dark";

  if (!previewModeEnable) {
    return isDark
      ? "action/icon-dark.png"
      : "action/icon.png";
  }

  // previewModeEnable === true
  if (previewMode !== undefined && !previewMode) {
    return isDark
      ? "action/non-inclickmode-dark.png"
      : "action/non-inclickmode.png";
  }

  return isDark
    ? "action/inclickmode-dark.png"
    : "action/inclickmode.png";
}
