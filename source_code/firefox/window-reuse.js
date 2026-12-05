const SESSION_KEY = "peekPopPreviewWindows";
const EXPIRY_ALARM = "peekPopPreviewExpiry";
const MINUTE = 60_000;
const DEFAULT_MINUTES = 5;

export function previewReuseMinutes(value) {
  return Number.isInteger(value) && value >= 0 && value <= 60
    ? value
    : DEFAULT_MINUTES;
}

function webOrigin(url) {
  try {
    const parsed = new URL(url);
    if (["http:", "https:"].includes(parsed.protocol) && !parsed.username && !parsed.password) {
      return parsed.origin;
    }
  } catch {
    // Unsupported navigation targets still use the native creation path.
  }
  return null;
}

export function createWindowReuse(api, { firefox = false, onClose = () => {} } = {}) {
  const session = api.storage.session;
  const alarms = api.alarms;
  const sessionKey = api.extension?.inIncognitoContext ? `${SESSION_KEY}Private` : SESSION_KEY;
  let canPark = Boolean(session && alarms && !api.extension?.inIncognitoContext);
  let state;
  let queue = Promise.resolve();

  // Browser events and messages can overlap, including when the same window ID
  // is assigned to a new preview. Perform lifecycle changes in arrival order.
  function run(task) {
    const result = queue.then(async () => {
      if (!state) {
        try {
          state = (await session?.get(sessionKey))?.[sessionKey];
        } catch {
          canPark = false;
        }
        state ??= { active: {}, parked: null };
      }
      return task();
    });
    queue = result.catch(() => {});
    return result;
  }

  function handle(task) {
    run(task).catch((error) => console.warn("Peek Pop preview lifecycle:", error));
  }

  async function save() {
    try {
      await session?.set({ [sessionKey]: state });
      return Boolean(session);
    } catch {
      canPark = false;
      return false;
    }
  }

  async function getWindow(windowId) {
    if (!Number.isInteger(windowId)) return null;
    try {
      return await api.windows.get(windowId, { populate: true });
    } catch {
      return null;
    }
  }

  function ownsTab(record, window, tabId) {
    return window?.id === record.windowId && window.type === record.type &&
      window.incognito === record.incognito && record.tabIds.includes(tabId) &&
      window.tabs?.some((tab) => tab.id === tabId && tab.windowId === window.id &&
        (!firefox || tab.cookieStoreId === record.cookieStoreId));
  }

  function isBlank(record, window) {
    const tab = window?.tabs?.[0];
    return window?.tabs?.length === 1 && ownsTab(record, window, tab.id) &&
      tab.url === record.blankUrl && (!tab.pendingUrl || tab.pendingUrl === tab.url);
  }

  async function minutes() {
    const settings = await api.storage.local.get("previewReuseMinutes");
    return previewReuseMinutes(settings.previewReuseMinutes);
  }

  async function clearParked() {
    state.parked = null;
    await save();
    await alarms?.clear(EXPIRY_ALARM).catch(() => {});
  }

  async function removeParked(parked) {
    const window = await getWindow(parked.windowId);
    if (isBlank(parked, window) && window.state === "minimized" && !window.focused) {
      // Remove only the owned tab. Even a tab added after validation survives.
      await api.tabs.remove(parked.tabIds[0]);
    }
    await clearParked();
  }

  async function reconcile() {
    const parked = state.parked;
    if (!parked) return null;
    const window = await getWindow(parked.windowId);
    if (!isBlank(parked, window) || window.state !== "minimized" || window.focused) {
      await clearParked();
      return null;
    }
    const ttl = canPark ? await minutes() : 0;
    const expiresAt = parked.parkedAt + ttl * MINUTE;
    if (!ttl || Date.now() >= expiresAt) {
      try {
        await removeParked(parked);
      } catch (error) {
        if (isBlank(parked, await getWindow(parked.windowId))) {
          await alarms.create(EXPIRY_ALARM, { when: Date.now() + MINUTE });
          throw error;
        }
      }
      if (state.parked) await clearParked();
      return null;
    }
    const alarm = await alarms.get(EXPIRY_ALARM);
    if (alarm?.scheduledTime !== expiresAt) {
      await alarms.create(EXPIRY_ALARM, { when: expiresAt });
    }
    return parked;
  }

  async function park(record, window, tab, ttl) {
    const parked = {
      ...record,
      parkedAt: Date.now(),
      blankUrl: `about:blank#peek-pop-${crypto.randomUUID()}`,
    };
    await alarms.create(EXPIRY_ALARM, { when: parked.parkedAt + ttl * MINUTE });
    state.parked = parked;
    if (!await save()) throw new Error("Could not save the parked preview identity");

    const current = await getWindow(window.id);
    if (current?.tabs?.length !== 1 || !ownsTab(record, current, tab.id) ||
        (current.tabs[0].pendingUrl || current.tabs[0].url) !== (tab.pendingUrl || tab.url)) return false;
    await api.tabs.update(tab.id, { url: parked.blankUrl, ...(firefox && { loadReplace: true }) });
    // tabs.update can finish before the navigation commits.
    for (let attempt = 0; attempt < 20; attempt++) {
      const live = await getWindow(window.id);
      if (live?.tabs?.length !== 1 || !ownsTab(record, live, tab.id)) break;
      if (isBlank(parked, live)) {
        await api.windows.update(window.id, { state: "minimized" });
        if (await reconcile()) return true;
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    return false;
  }

  function unlink(record) {
    delete state.active[record.windowId];
    for (const child of Object.values(state.active)) {
      if (child.originWindowId === record.windowId) child.originWindowId = record.originWindowId;
    }
  }

  async function dismiss(record, window, tab, onlyTab = false) {
    const live = await getWindow(window.id);
    if (!ownsTab(record, live, tab.id) || (onlyTab && live.tabs.length !== 1)) return;
    window = live;
    tab = live.tabs.find((item) => item.id === tab.id);
    if (record.tabIds.length === 1) unlink(record);
    else state.active[record.windowId] = { ...record, tabIds: record.tabIds.filter((id) => id !== tab.id) };
    onClose(tab.id);
    const currentUrl = tab.pendingUrl || tab.url;

    try {
      if (canPark && record.origin && webOrigin(currentUrl) === record.origin &&
          window.type === "popup" && window.state === "normal" && window.tabs.length === 1 &&
          !window.incognito && (!firefox || record.cookieStoreId)) {
        const ttl = await minutes();
        const parked = await reconcile();
        if (ttl && (!parked || parked.origin !== record.origin || parked.cookieStoreId !== record.cookieStoreId)) {
          if (parked) await removeParked(parked);
          if (await park(record, window, tab, ttl)) return;
        }
      }
    } catch (error) {
      console.warn("Peek Pop could not park the preview:", error);
    }

    if (state.parked?.windowId === window.id) await clearParked();
    await save();
    const beforeRemove = await getWindow(window.id);
    if (ownsTab(record, beforeRemove, tab.id) && (!onlyTab || beforeRemove.tabs.length === 1)) {
      await api.tabs.remove(tab.id);
    }
  }

  function makeRecord(window, sourceTab, origin, requestedStore) {
    const tabIds = (window.tabs || []).map((tab) => tab.id).filter(Number.isInteger);
    if (!tabIds.length || !Number.isInteger(sourceTab?.windowId)) return null;
    const actualStore = firefox ? window.tabs[0].cookieStoreId : undefined;
    const knownSource = sourceTab.incognito === false && (!firefox || sourceTab.cookieStoreId);
    return {
      windowId: window.id,
      originWindowId: sourceTab.windowId,
      type: window.type,
      incognito: window.incognito,
      tabIds,
      ...(firefox && { cookieStoreId: actualStore }),
      origin: knownSource && actualStore === requestedStore ? origin : null,
      domain: origin ? new URL(origin).hostname : undefined,
    };
  }

  function open(createData, sourceTab, prepareWindow) {
    return run(async () => {
      const origin = typeof createData.url === "string" && webOrigin(createData.url);
      const cookieStoreId = firefox ? createData.cookieStoreId || "firefox-default" : undefined;
      const { left, top, width, height } = createData;
      let window;

      if (canPark && origin && createData.type === "popup" && createData.focused === true &&
          createData.incognito === false && Number.isInteger(sourceTab?.windowId) &&
          sourceTab.incognito === false && (!firefox || sourceTab.cookieStoreId) &&
          [left, top, width, height].every(Number.isInteger)) {
        let parked;
        let claimed = false;
        try {
          parked = await reconcile();
          if (parked?.origin === origin && parked.cookieStoreId === cookieStoreId &&
              parked.windowId !== sourceTab.windowId) {
            claimed = true;
            const tabId = parked.tabIds[0];
            await api.windows.update(parked.windowId, { state: "normal" });
            const restored = await getWindow(parked.windowId);
            if (!isBlank(parked, restored) || restored.state !== "normal") {
              throw new Error("Parked preview changed during restore");
            }
            await api.windows.update(parked.windowId, { left, top, width, height, focused: true });
            const positioned = await getWindow(parked.windowId);
            if (!isBlank(parked, positioned) || !positioned.focused) {
              throw new Error("Parked preview changed during positioning");
            }
            state.active[parked.windowId] = makeRecord(positioned, sourceTab, origin, cookieStoreId);
            await clearParked();
            const tab = await api.tabs.update(tabId, {
              url: createData.url,
              ...(firefox && { loadReplace: true }),
            });
            if (tab.windowId !== parked.windowId) throw new Error("Preview tab moved");
            window = { ...positioned, tabs: [tab] };
          }
        } catch (error) {
          if (claimed) {
            delete state.active[parked.windowId];
            const live = await getWindow(parked.windowId);
            if (isBlank(parked, live)) await api.tabs.remove(parked.tabIds[0]).catch(() => {});
            if (state.parked?.windowId === parked.windowId) await clearParked();
            else await save();
          }
          console.warn("Peek Pop could not reuse the preview:", error);
        }
      }

      if (!window) {
        window = await api.windows.create(createData);
        if (!window) return;
        const record = makeRecord(window, sourceTab, origin, cookieStoreId);
        if (record) {
          state.active[window.id] = record;
          await save();
        }
      }
      await prepareWindow?.(window);
      return window;
    });
  }

  function forTab(tab) {
    const record = state.active[tab?.windowId];
    return record?.tabIds.includes(tab?.id) ? record : undefined;
  }

  function previewFor(tab) {
    return run(async () => {
      const record = forTab(tab);
      if (record && ownsTab(record, await getWindow(record.windowId), tab.id)) return { ...record };
    });
  }

  function withPreviewWindow(windowId, callback, tabId) {
    return run(async () => {
      const record = state.active[windowId];
      const window = record && await getWindow(windowId);
      if (window && window.state !== "minimized" && ownsTab(record, window, tabId ?? record.tabIds[0])) {
        await callback(window, record.domain);
      }
    });
  }

  function closeFromTab(tab, escape) {
    const observed = state && { ...state.active };
    return run(async () => {
      if (!tab) return;
      const key = escape ? "closedByEsc" : "closeWhenScrollingInitialWindow";
      if (!(await api.storage.local.get(key))[key]) return;
      if (escape) {
        const record = forTab(tab);
        if (!record || (observed && record !== observed[record.windowId])) return;
        const window = record && await getWindow(record.windowId);
        const activeTab = window?.tabs?.find((item) => item.id === tab.id && item.active);
        if (window?.focused && activeTab && activeTab.url === tab.url) await dismiss(record, window, activeTab);
        return;
      }

      const focused = await api.windows.getLastFocused({ populate: true });
      const record = state.active[focused.id];
      if (focused.focused && record?.originWindowId === tab.windowId &&
          (!observed || record === observed[record.windowId]) &&
          record.incognito === tab.incognito && focused.tabs?.length === 1) {
        await dismiss(record, focused, focused.tabs[0], true);
      }
    });
  }

  function sourceFocused(tab) {
    const observed = state && { ...state.active };
    return run(async () => {
      if ((await api.storage.local.get("closeWhenFocusedInitialWindow")).closeWhenFocusedInitialWindow === false) return;
      const source = await getWindow(tab?.windowId);
      if (!source?.focused || !source.tabs?.some((item) => item.id === tab.id && item.active)) return;
      const visited = new Set([source.id]);
      const descendants = [];
      function collect(originId) {
        for (const record of Object.values(state.active)) {
          if (record.originWindowId !== originId || visited.has(record.windowId)) continue;
          visited.add(record.windowId);
          collect(record.windowId);
          descendants.push(record);
        }
      }
      collect(source.id);
      for (const record of descendants) {
        if (record.incognito !== source.incognito || (observed && record !== observed[record.windowId])) continue;
        const window = await getWindow(record.windowId);
        if (window?.tabs?.length === 1 && !window.focused) {
          if (!(await getWindow(source.id))?.focused) break;
          await dismiss(record, window, window.tabs[0], true);
        }
      }
    });
  }

  function sendBack(tab) {
    const observed = state && forTab(tab);
    const loaded = Boolean(state);
    return run(async () => {
      const record = forTab(tab);
      if (!record || (loaded && record !== observed)) return;
      const window = await getWindow(record.windowId);
      if (!ownsTab(record, window, tab.id)) return;
      const liveTab = window.tabs.find((item) => item.id === tab.id);
      if (!liveTab.url || liveTab.url !== tab.url) return;

      // A Chromium popup cannot accept a newly created tab. Follow the chain
      // of owned previews back to its original tabbed window.
      let sourceId = record.originWindowId;
      const visited = new Set([record.windowId]);
      while (state.active[sourceId] && !visited.has(sourceId)) {
        visited.add(sourceId);
        sourceId = state.active[sourceId].originWindowId;
      }
      const source = !visited.has(sourceId) && await getWindow(sourceId);
      if (source?.type !== "normal" || source.incognito !== record.incognito) return;
      const identifyContainer = firefox && (await api.storage.local.get("enableContainerIdentify")).enableContainerIdentify !== false;
      const newTab = await api.tabs.create({
        windowId: sourceId,
        url: liveTab.url,
        ...(firefox && identifyContainer && liveTab.cookieStoreId &&
          liveTab.cookieStoreId !== "firefox-default" && { cookieStoreId: liveTab.cookieStoreId }),
      });
      if (newTab.windowId === sourceId) await dismiss(record, window, liveTab);
    });
  }

  function forgetTab(tabId, windowId) {
    handle(async () => {
      const record = state.active[windowId];
      if (record?.tabIds.includes(tabId)) {
        if (record.tabIds.length === 1) unlink(record);
        else record.tabIds = record.tabIds.filter((id) => id !== tabId);
        onClose(tabId);
        await save();
      }
      if (state.parked?.tabIds[0] === tabId) await clearParked();
    });
  }

  api.tabs.onRemoved.addListener((tabId, { windowId }) => forgetTab(tabId, windowId));
  api.tabs.onDetached.addListener((tabId, { oldWindowId }) => forgetTab(tabId, oldWindowId));
  api.windows.onRemoved.addListener((windowId) => handle(async () => {
    const record = state.active[windowId];
    if (record) {
      unlink(record);
      record.tabIds.forEach(onClose);
      await save();
    }
    if (state.parked?.windowId === windowId) await clearParked();
  }));
  api.windows.onFocusChanged.addListener((windowId) => handle(async () => {
    if (state.parked?.windowId === windowId) await reconcile();
  }));
  api.tabs.onUpdated.addListener((tabId, change, tab) => {
    if (!change.url) return;
    handle(async () => {
      if (state.parked?.tabIds[0] === tabId) await reconcile();
      const record = forTab(tab);
      if (record?.origin && !change.url.startsWith("about:blank") && webOrigin(change.url) !== record.origin) {
        record.origin = null;
        await save();
      }
    });
  });
  alarms?.onAlarm.addListener(({ name }) => {
    if (name === EXPIRY_ALARM) handle(reconcile);
  });
  api.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && changes.previewReuseMinutes) handle(reconcile);
  });
  handle(reconcile);

  return { open, previewFor, withPreviewWindow, closeFromTab, sourceFocused, sendBack };
}
