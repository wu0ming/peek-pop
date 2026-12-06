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
      create: async () => assert.fail("management must not create tabs in the main profile"),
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
  const active = await handleProfileEditor({ ...request, mode: "read" }, sender);
  assert.equal(active.host, "www.example.test");
  assert.equal(active.wildcardPattern, "*.example.test");
  assert.equal(active.currentProfile, "current");
  assert.ok(active.profiles.includes("light"));
  const saved = await handleProfileEditor({
    ...request, mode: "save", scope: "domain", pattern: active.wildcardPattern,
  }, sender);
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

test("management only sends isolated profiles to the helper", async () => {
  const { calls } = installMock();
  assert.deepEqual(await handleProfileEditor({ ...request, mode: "manage", profile: "current" }, sender), {
    ok: false, error: "previewIndependentOnly",
  });
  assert.deepEqual(await handleProfileEditor({ ...request, mode: "manage" }, sender), { ok: true });
  assert.deepEqual(calls, [
    ["com.peekpop.profiles", { profile: "light", action: "manage" }],
  ]);
});

test("management does not fall back to the main profile if helper access is missing", async () => {
  const { calls } = installMock({ hasPermission: false });
  assert.deepEqual(await handleProfileEditor({ ...request, mode: "manage" }, sender), {
    ok: false, error: "previewPermissionRequired",
  });
  assert.deepEqual(calls, []);
});
