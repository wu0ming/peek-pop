import assert from "node:assert/strict";
import test from "node:test";
import * as chromium from "../source_code/chromium/window-reuse.js";
import * as firefox from "../source_code/firefox/window-reuse.js";

const target = "https://example.test/first";
const next = "https://example.test/second";
const clone = structuredClone;

function browserFixture(createWindowReuse, firefox) {
  const settings = { closedByEsc: true, closeWhenScrollingInitialWindow: true };
  const session = {};
  const alarms = new Map();
  const windows = new Map();
  const events = [];
  const operations = [];
  let nextId = 1;

  function event() {
    const listeners = new Set();
    events.push(listeners);
    return {
      addListener: (fn) => listeners.add(fn),
      emit: (...args) => [...listeners].forEach((fn) => fn(...args)),
    };
  }

  function addWindow({ url, cookieStoreId, focused = true, incognito = false, type = "normal", ...bounds }) {
    const id = nextId++;
    const window = { id, focused: false, incognito, type, state: "normal", ...bounds, tabs: [] };
    windows.set(id, window);
    for (const value of [url].flat()) addTab(window, value, cookieStoreId);
    if (focused) focus(window);
    return window;
  }

  function focus(window) {
    for (const value of windows.values()) value.focused = value === window;
    api.windows.onFocusChanged.emit(window.id);
  }

  function addTab(window, url, cookieStoreId) {
    const id = nextId++;
    const tab = { id, url, windowId: window.id, active: window.tabs.length === 0, incognito: window.incognito };
    if (firefox) tab.cookieStoreId = cookieStoreId || (window.incognito ? "firefox-private" : "firefox-default");
    window.tabs.push(tab);
    return tab;
  }

  function findTab(id) {
    for (const window of windows.values()) {
      const tab = window.tabs.find((tab) => tab.id === id);
      if (tab) return [tab, window];
    }
    throw new Error("Tab gone");
  }

  function storage(values) {
    return {
      get: async (key) => ({ [key]: clone(values[key]) }),
      set: async (entries) => Object.assign(values, clone(entries)),
    };
  }

  const api = {
    storage: { local: storage(settings), session: storage(session), onChanged: event() },
    alarms: {
      onAlarm: event(),
      get: async (name) => alarms.get(name),
      create: async (name, { when }) => alarms.set(name, { name, scheduledTime: when }),
      clear: async (name) => alarms.delete(name),
    },
    windows: {
      onRemoved: event(),
      onFocusChanged: event(),
      get: async (id) => {
        if (!windows.has(id)) throw new Error("Window gone");
        return clone(windows.get(id));
      },
      getLastFocused: async () => clone([...windows.values()].find((window) => window.focused)),
      create: async (data) => {
        operations.push(["create", data]);
        return clone(addWindow(data));
      },
      update: async (id, data) => {
        operations.push(["window update", id, data]);
        if (!windows.has(id)) throw new Error("Window gone");
        const window = windows.get(id);
        Object.assign(window, data);
        if (data.state === "minimized" && window.focused) focus(source);
        if (data.focused) focus(window);
        return clone(window);
      },
    },
    tabs: {
      onRemoved: event(),
      onDetached: event(),
      onUpdated: event(),
      update: async (id, data) => {
        operations.push(["tab update", id, data]);
        const [tab] = findTab(id);
        if (data.url) tab.url = data.url;
        api.tabs.onUpdated.emit(id, { url: tab.url }, clone(tab));
        return clone(tab);
      },
      remove: async (id) => {
        operations.push(["remove", id]);
        const [tab, window] = findTab(id);
        window.tabs.splice(window.tabs.indexOf(tab), 1);
        api.tabs.onRemoved.emit(id, { windowId: window.id });
        if (window.tabs.length === 0) {
          windows.delete(window.id);
          api.windows.onRemoved.emit(window.id);
          if (window.focused) focus(source);
        }
      },
      create: async ({ windowId, url, cookieStoreId }) => clone(addTab(windows.get(windowId), url, cookieStoreId)),
    },
  };
  const source = addWindow({ url: "https://source.test/" });
  const sourceTab = source.tabs[0];
  let reuse = createWindowReuse(api, { firefox });

  return {
    api, source, sourceTab, operations, alarms, windows, focus, addWindow, addTab,
    get reuse() { return reuse; },
    restart() {
      for (const listeners of events) listeners.clear();
      reuse = createWindowReuse(api, { firefox });
    },
    open(url = target, overrides = {}, tab = sourceTab) {
      return reuse.open({ url, type: "popup", focused: true, incognito: false,
        left: 1, top: 2, width: 800, height: 600, ...overrides }, tab);
    },
    async parkByFocus() {
      focus(source);
      await reuse.sourceFocused(sourceTab);
    },
    async changeMinutes(value) {
      settings.previewReuseMinutes = value;
      api.storage.onChanged.emit({ previewReuseMinutes: { newValue: value } }, "local");
      await reuse.previewFor(null);
    },
    async fireAlarm() {
      const [alarm] = alarms.values();
      alarms.delete(alarm.name);
      api.alarms.onAlarm.emit(alarm);
      await reuse.previewFor(null);
    },
  };
}

for (const [platform, module] of Object.entries({ chromium, firefox })) {
  const fixture = () => browserFixture(module.createWindowReuse, platform === "firefox");

  test(`${platform}: reuse survives worker eviction, restores bounds and rebinds the source`, async () => {
    const browser = fixture();
    const first = await browser.open();
    await browser.parkByFocus();
    assert.equal(browser.windows.get(first.id).state, "minimized");
    assert.match(browser.windows.get(first.id).tabs[0].url, /^about:blank#peek-pop-/);
    assert.equal(await browser.reuse.previewFor(first.tabs[0]), undefined);
    assert.equal(browser.alarms.size, 1);

    const other = browser.addWindow({ url: "https://other-source.test/" });
    browser.alarms.clear();
    browser.restart();
    await browser.reuse.previewFor(null);
    assert.equal(browser.alarms.size, 1);
    const [second, concurrent] = await Promise.all([
      browser.open(next, { left: -20, height: 520 }, other.tabs[0]),
      browser.open("https://example.test/third", {}, other.tabs[0]),
    ]);
    assert.equal(second.id, first.id);
    assert.equal(second.tabs[0].id, first.tabs[0].id);
    assert.equal(second.tabs[0].url, next);
    assert.equal(second.left, -20);
    assert.equal(second.height, 520);
    assert.notEqual(concurrent.id, second.id);
    assert.equal((await browser.reuse.previewFor(second.tabs[0])).originWindowId, other.id);
    await browser.parkByFocus();
    assert.equal(browser.windows.get(second.id).state, "normal");
  });

  test(`${platform}: alarm expires the parked window and zero disables reuse`, async (t) => {
    let now = 100_000;
    t.mock.method(Date, "now", () => now);
    const browser = fixture();
    const first = await browser.open();
    await browser.parkByFocus();
    assert.equal([...browser.alarms.values()][0].scheduledTime, now + 5 * 60_000);
    await browser.changeMinutes(2);
    assert.equal([...browser.alarms.values()][0].scheduledTime, now + 2 * 60_000);
    now += 2 * 60_000;
    await browser.fireAlarm();
    assert.equal(browser.windows.has(first.id), false);

    const second = await browser.open();
    await browser.parkByFocus();
    await browser.changeMinutes(0);
    assert.equal(browser.windows.has(second.id), false);
    const third = await browser.open();
    await browser.parkByFocus();
    assert.equal(browser.windows.has(third.id), false);
    assert.equal(browser.alarms.size, 0);
    for (const [value, result] of [[undefined, 5], [0, 0], [60, 60], [61, 5], [2.5, 5], ["0", 5]]) {
      assert.equal(module.previewReuseMinutes(value), result);
    }
  });

  test(`${platform}: protects user tabs and never pools native-X, private, or normal windows`, async () => {
    const browser = fixture();
    const unrelated = browser.addWindow({ type: "popup", url: target });
    await browser.reuse.closeFromTab(unrelated.tabs[0], true);
    assert.equal(browser.windows.has(unrelated.id), true);
    const first = await browser.open();
    const userTab = browser.addTab(browser.windows.get(first.id), "https://user.test/");
    await browser.parkByFocus();
    assert.equal(browser.windows.get(first.id).tabs.length, 2);
    browser.focus(browser.windows.get(first.id));
    await browser.reuse.closeFromTab(first.tabs[0], true);
    assert.deepEqual(browser.windows.get(first.id).tabs.map((tab) => tab.id), [userTab.id]);

    const closedWithX = await browser.open();
    await browser.api.tabs.remove(closedWithX.tabs[0].id);
    assert.equal(await browser.reuse.previewFor(closedWithX.tabs[0]), undefined);
    assert.equal(browser.alarms.size, 0);

    const privateSource = browser.addWindow({ incognito: true, url: target });
    const privatePreview = await browser.open(next, { incognito: true }, privateSource.tabs[0]);
    await browser.reuse.closeFromTab(privatePreview.tabs[0], true);
    assert.equal(browser.windows.has(privatePreview.id), false);
    const normal = await browser.open(target, { type: "normal" });
    await browser.reuse.closeFromTab(normal.tabs[0], true);
    assert.equal(browser.windows.has(normal.id), false);
    assert.equal(browser.alarms.size, 0);
  });

  test(`${platform}: misses another origin or background request, and abandons a changed parked tab`, async () => {
    const browser = fixture();
    const first = await browser.open();
    await browser.parkByFocus();
    const background = await browser.open(next, { focused: false });
    assert.notEqual(background.id, first.id);
    assert.equal(browser.source.focused, true);
    const otherSite = await browser.open("https://elsewhere.test/");
    assert.notEqual(otherSite.id, first.id);
    await browser.reuse.closeFromTab(otherSite.tabs[0], true);
    assert.equal(browser.windows.has(first.id), false);
    assert.equal(browser.alarms.size, 1);

    const live = browser.windows.get(otherSite.id);
    const extra = browser.addTab(live, "https://user.test/");
    await browser.changeMinutes(0);
    assert.equal(live.tabs.some((tab) => tab.id === extra.id), true);
    assert.equal(browser.alarms.size, 0);
  });

  test(`${platform}: send back keeps the source window and a failed restore falls back to create`, async () => {
    const browser = fixture();
    const first = await browser.open();
    await browser.reuse.sendBack(first.tabs[0]);
    assert.equal(browser.source.tabs.at(-1).url, target);
    assert.equal(browser.windows.get(first.id).state, "minimized");

    const updateWindow = browser.api.windows.update;
    browser.api.windows.update = async (id, data) => {
      if (id === first.id && data.focused) throw new Error("Focus denied");
      return updateWindow(id, data);
    };
    const second = await browser.open(next);
    assert.notEqual(second.id, first.id);
    assert.equal(browser.windows.has(first.id), false);
    assert.equal(second.tabs[0].url, next);
  });
}

test("firefox: checkout requires the exact cookie store, and unknown stores bypass pooling", async () => {
  const browser = browserFixture(firefox.createWindowReuse, true);
  const work = browser.addWindow({ url: target, cookieStoreId: "firefox-container-2" });
  const named = await browser.open(target, { cookieStoreId: work.tabs[0].cookieStoreId }, work.tabs[0]);
  await browser.reuse.closeFromTab(named.tabs[0], true);
  assert.equal(browser.windows.get(named.id).state, "minimized");
  const normal = await browser.open(next);
  assert.notEqual(normal.id, named.id);
  const restored = await browser.open(next, { cookieStoreId: work.tabs[0].cookieStoreId }, work.tabs[0]);
  assert.equal(restored.id, named.id);
  assert.equal(restored.tabs[0].cookieStoreId, "firefox-container-2");

  const unknown = { ...browser.sourceTab, cookieStoreId: undefined };
  const fresh = await browser.open(next, {}, unknown);
  await browser.reuse.closeFromTab(fresh.tabs[0], true);
  assert.equal(browser.windows.has(fresh.id), false);
});
