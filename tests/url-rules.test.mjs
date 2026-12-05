import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { runInNewContext } from "node:vm";

for (const platform of ["chromium", "firefox"]) {
  test(platform + ": link rules preserve exact, wildcard, regex and allowlist decisions", () => {
    const path = new URL("../source_code/" + platform + "/content.js", import.meta.url);
    const contentScript = readFileSync(path, "utf8");
    const start = contentScript.indexOf("const compiledUrlRules");
    const end = contentScript.indexOf("async function checkUrlAndToggleListeners()", start);
    assert(start >= 0 && end > start);
    const matches = runInNewContext(contentScript.slice(start, end) + "\nisUrlDisabled");
    const rules = [
      "https://example.test/exact",
      "https://example.test/private/*",
      "/[.]pdf$/",
      "https://*.example.net/*",
    ];
    for (const [url, expected] of [
      ["https://example.test/exact", true],
      ["https://example.test/private/nested/item", true],
      ["https://example.test/files/item.pdf", true],
      ["https://example.test/files/item.PDF", false],
      ["https://a.example.net/other", true],
      ["https://unrelated.test/ordinary", false],
    ]) {
      assert.equal(matches(url, rules), expected, url);
    }
    const allowlist = [
      "NOT:https://example.test/allowed/*",
      "https://example.test/allowed/specific",
    ];
    assert.equal(matches("https://example.test/allowed/specific", allowlist), false);
    assert.equal(matches("https://example.test/elsewhere", allowlist), true);
    assert.equal(matches("https://example.test/elsewhere", ["https://example.test/*["]), false);
    assert.equal(matches("https://example.test/elsewhere", ["/[broken/"]), false);
    assert.equal(matches("https://example.test/exact", []), false);
    assert.equal(matches("https://example.test/exact", null), false);
  });
}
