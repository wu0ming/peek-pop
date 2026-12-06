import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { handleProfileEditor } from "../source_code/chromium/profile-editor.js";

const page = "chrome-extension://peek-pop/action/action.html";
const sender = { id: "peek-pop", url: page };
const tab = { id: 1, windowId: 5, active: true, incognito: false, url: "https://www.example.test/jobs" };
const request = { tabId: 1, host: "www.example.test", profile: "light" };

function installMock({ activeTab = tab, hasPermission = true } = {}) {
  const data = { previewProfiles: { defaultProfile: "current", rules: [] } };
  const calls = [];
  globalThis.chrome = {
    runtime: {
      id: sender.id,
      getURL: () => page,
      getPlatformInfo: async () => ({ os: "win" }),
      sendNativeMessage: async (...args) => {
        calls.push(args);
        return { ok: true };
      },
    },
    i18n: { getMessage: (key) => key },
    permissions: { contains: async () => hasPermission },
    tabs: {
      get: async () => activeTab,
      create: async (details) => calls.push(details),
    },
    windows: {
      getAll: async () => [{ id: 6, incognito: true }, { id: 8, incognito: false }],
    },
    storage: { local: {
      get: async () => data,
      set: async (patch) => Object.assign(data, patch),
    } },
  };
  return { data, calls };
}

afterEach(() => { delete globalThis.chrome; });

test("the toolbar loads the active site's profile and saves a wildcard rule", async () => {
  const { data } = installMock();
  const lookup = () => assert.fail("rule edits should not need window bookkeeping");
  const active = await handleProfileEditor({ ...request, mode: "read" }, sender, lookup);
  assert.equal(active.host, "www.example.test");
  assert.equal(active.wildcardPattern, "*.example.test");
  assert.equal(active.currentProfile, "current");
  const saved = await handleProfileEditor({
    ...request, mode: "save", scope: "domain", pattern: active.wildcardPattern,
  }, sender, lookup);
  assert.equal(saved.matchedProfile, "light");
  assert.deepEqual(data.previewProfiles.rules, [{ pattern: "*.example.test", profile: "light" }]);
});

test("the toolbar rejects stale domains and ordinary page senders", async () => {
  const { data } = installMock();
  const edit = { ...request, mode: "save", scope: "default" };
  assert.deepEqual(await handleProfileEditor(edit, { ...sender, url: tab.url }), { ok: false });
  assert.deepEqual(await handleProfileEditor({ ...edit, host: "other.test" }, sender), {
    ok: false, error: "previewDomainChanged",
  });
  assert.equal(data.previewProfiles.defaultProfile, "current");
  installMock({ activeTab: { ...tab, incognito: true } });
  assert.deepEqual(await handleProfileEditor({ ...request, mode: "read" }, sender), { ok: false });
});

test("management sends named profiles to the helper and current to the source browser window", async () => {
  const { calls } = installMock();
  await handleProfileEditor({ ...request, mode: "manage" }, sender);
  await handleProfileEditor({ ...request, mode: "manage", profile: "current" }, sender,
    async () => ({ originWindowId: 8 }));
  assert.deepEqual(calls, [
    ["com.peekpop.profiles", { profile: "light", action: "manage" }],
    { windowId: 8, url: "chrome://extensions/" },
  ]);
});
