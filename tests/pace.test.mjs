// Walks pace their requests and stop when a store limits this computer (scripts/qa/pace.mjs).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, utimesSync, existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CATALOGUE_THROTTLE_FILE, THROTTLE_FILE, isBotCheck, isCatalogue, noteThrottle, pace, slot, throttled } from "../scripts/qa/pace.mjs";

test("requests to one host are spaced; other hosts are not held up", () => {
  const book = new Map();
  assert.equal(slot("a.com", 1000, 1500, book), 0);
  assert.equal(slot("a.com", 1000, 1500, book), 1500);
  assert.equal(slot("a.com", 1200, 1500, book), 2800);
  assert.equal(slot("b.com", 1200, 1500, book), 0);
  assert.equal(slot("a.com", 9000, 1500, book), 0);
});

test("a 429 or Shopify's bot check counts as being limited", () => {
  assert.equal(isBotCheck(429), true);
  assert.equal(isBotCheck(200, "Just a moment..."), true);
  assert.equal(isBotCheck(503, "Just a moment..."), true);
  assert.equal(isBotCheck(403, "Verifying your connection..."), true);
  assert.equal(isBotCheck(200, "Fishing Lures | A store"), false);
  assert.equal(isBotCheck(503, "Maintenance"), false);
});

test("being limited is remembered for 30 minutes, then forgotten", () => {
  const file = join(mkdtempSync(join(tmpdir(), "pace-")), ".shopify-throttled");
  assert.equal(throttled({ file }), null);
  noteThrottle("https://example.com/collections/all", "429", { file });
  assert.equal(throttled({ file }).why, "429");
  const old = (Date.now() - 31 * 60000) / 1000;
  utimesSync(file, old, old);
  assert.equal(throttled({ file }), null);
  assert.equal(existsSync(file), false);
});

test("product data reads are told apart from pages", () => {
  for (const u of ["https://a.com/products.json?limit=250&page=2", "https://a.com/collections.json", "https://a.com/collections/all/products.json?limit=1", "/products/a-handle.js", "https://a.com/products/a-handle.json"])
    assert.equal(isCatalogue(u), true, u);
  for (const u of ["https://a.com/", "https://a.com/products/a-handle", "https://a.com/collections/all", "https://a.com/search?q=x", "https://a.com/cart.js", "https://a.com/assets/theme.js"])
    assert.equal(isCatalogue(u), false, u);
});

// On 4 Dec 2026 a store refused products.json within minutes of every run while its pages loaded
// fine, and the one shared limit stopped every walk for 30 minutes, so QA could never pass.
test("a limit on products.json stops product data reads only; pages still load", async () => {
  const saved = [THROTTLE_FILE, CATALOGUE_THROTTLE_FILE].map((f) => [f, existsSync(f) ? readFileSync(f) : null]);
  try {
    for (const [f] of saved) rmSync(f, { force: true });
    noteThrottle("https://a.com/products.json?limit=250&page=1", "429");
    assert.equal(throttled(), null, "pages are not limited");
    assert.equal(existsSync(CATALOGUE_THROTTLE_FILE), true);
    await pace("https://a.com/collections/all");
    await assert.rejects(pace("https://a.com/products.json?limit=250"), (e) => e.throttled && e.catalogue);
    noteThrottle("https://a.com/collections/all", "429");
    await assert.rejects(pace("https://a.com/"), (e) => e.throttled && !e.catalogue);
  } finally {
    for (const [f, body] of saved) body == null ? rmSync(f, { force: true }) : writeFileSync(f, body);
  }
});
