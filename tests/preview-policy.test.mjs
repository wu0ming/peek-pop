import assert from "node:assert/strict";
import { test } from "node:test";
import {
  currentProfile,
  normalizeDomainPattern,
  normalizeProfileSettings,
  profileForUrl,
} from "../source_code/chromium/preview-policy.js";
import { openIsolatedPreview } from "../source_code/chromium/native-preview.js";

const settings = normalizeProfileSettings({
  defaultProfile: "light",
  rules: [
    { pattern: "*.Example.COM.", profile: "reading" },
    { pattern: "*.docs.example.com", profile: "translate" },
    { pattern: "billing.docs.example.com", profile: "current" },
    { pattern: "billing.docs.example.com", profile: "duplicate" },
    { pattern: "https://invalid.test/path", profile: "invalid" },
  ],
});

test("preview rules use the destination hostname and deterministic precedence", () => {
  assert.equal(settings.rules.length, 3);
  for (const [url, expected] of [
    ["https://EXAMPLE.com./", "reading"],
    ["https://sub.example.com/", "reading"],
    ["https://docs.example.com:8443/", "translate"],
    ["https://a.b.docs.example.com/?example.com", "translate"],
    ["https://billing.docs.example.com/", currentProfile],
    ["https://notexample.com/", "light"],
    ["https://example.com.evil.test/", "light"],
    ["file:///example.com", currentProfile],
  ]) {
    assert.equal(profileForUrl(new URL(url), settings), expected, url);
  }
  assert.equal(normalizeDomainPattern("*.例子.测试"), "*.xn--fsqu00a.xn--0zwm56d");
  for (const rejected of ["*", "*.*.example.com", "example.com/path", "example.com:99", "@example.com"]) {
    assert.equal(normalizeDomainPattern(rejected), null, rejected);
  }
  assert.equal(normalizeProfileSettings(null).defaultProfile, currentProfile);
});

test("private previews and profiles marked current stay in the browser", async () => {
  const browser = { runtime: { sendNativeMessage: () => assert.fail("must stay local") } };
  assert.equal(await openIsolatedPreview("https://example.com", settings, {
    tab: { incognito: true },
  }, browser), false);
  assert.equal(await openIsolatedPreview("https://billing.docs.example.com", settings, {}, browser), false);
});

test("only a validated absolute target and extension sender reach the companion", async () => {
  const sender = { id: "test-ext", origin: "https://source.test", tab: {} };
  const calls = [];
  const browser = {
    runtime: {
      id: "test-ext",
      getURL: () => "chrome-extension://test-ext/",
      sendNativeMessage: async (...args) => {
        calls.push(args);
        return { ok: true };
      },
    },
  };
  assert.equal(await openIsolatedPreview("https://example.com/a b", settings, sender, browser), true);
  assert.deepEqual(calls, [[
    "com.peekpop.profiles", { profile: "reading", url: "https://example.com/a%20b" },
  ]]);
  await assert.rejects(openIsolatedPreview("https://user:pass@example.com", settings, sender, browser));
  await assert.rejects(openIsolatedPreview("https://example.com/", settings, { ...sender, id: "other" }, browser));
  await assert.rejects(openIsolatedPreview("https://example.com/", settings, { ...sender, origin: "file:///tmp" }, browser));
  assert.equal(calls.length, 1);
  browser.runtime.sendNativeMessage = async () => ({ ok: false });
  await assert.rejects(openIsolatedPreview("https://example.com", settings, sender, browser));
});
