// The using-the-site walk, run for real in Chrome and Safari's engine against a small local shop:
// every fault it exists for is found on the broken one, and the fixed one passes. Takes about three
// minutes, so it runs only when asked, after any change to scripts/qa/use-walk.mjs:
//   USE_WALK_MODULES=<a brand repo>/node_modules node --test tests/use-walk-browsers.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const KIT = join(dirname(fileURLToPath(import.meta.url)), "..");
const MODULES = process.env.USE_WALK_MODULES;
const inKit = existsSync(join(KIT, "tests", "fixtures", "use", "shop.mjs"));
const skip = !inKit ? "runs in the kit only" : !MODULES ? "set USE_WALK_MODULES to a node_modules with playwright and pngjs" : false;

async function walk(t, bad, { nudge = false, only = {} } = {}) {
  const { shop } = await import("./fixtures/use/shop.mjs");
  const site = await shop(bad, nudge), repo = mkdtempSync(join(tmpdir(), "use-walk-"));
  t.after(() => { site.close(); rmSync(repo, { recursive: true, force: true }); });
  cpSync(join(KIT, "scripts"), join(repo, "scripts"), { recursive: true });
  symlinkSync(MODULES, join(repo, "node_modules"));
  mkdirSync(join(repo, "design"));
  writeFileSync(join(repo, "design", "seo-pages.json"), JSON.stringify({ pages: ["/", "/collections/all"] }));
  const env = { ...process.env, PREVIEW_URL: `${site.url}?preview_theme_id=2`, WALK_PACE_MS: "0" };
  for (const k of ["USE_PAGES", "USE_ENGINES", "NODE_TEST_CONTEXT", "PREVIEW_COOKIE"]) delete env[k];
  Object.assign(env, only);
  const out = await new Promise((ok) => {
    const child = spawn(process.execPath, [join(repo, "scripts", "qa", "use-walk.mjs")], { cwd: repo, env });
    let text = ""; child.stdout.on("data", (d) => (text += d)); child.stderr.on("data", (d) => (text += d));
    child.on("close", (status) => ok({ status, text }));
  });
  return { ...out, report: existsSync(join(repo, "parity", "use", "report.md")) ? readFileSync(join(repo, "parity", "use", "report.md"), "utf8") : "" };
}

test("every fault is found on the broken shop", { skip }, async (t) => {
  const r = await walk(t, true);
  assert.equal(r.status, 1, r.text);
  assert.match(r.text, / 0 not checked/, r.text);
  for (const [what, line] of [
    ["header", /FAIL header: the main menu's weight is 400 at 760px, 900px/],
    ["menu", /FAIL menu: the "More" menu opens as loose text/],
    ["icons", /FAIL icons: header button "shopify-account" is blank/],
    ["search boxes", /FAIL search: 2 search results are empty boxes/],
    ["search arrow clicked early", /FAIL arrows: the search arrow "Next", clicked as soon as it shows on a slow connection, leaves for \/search/],
    ["search arrow submits", /FAIL arrows: the arrow "Next" leaves the page for \/search/],
    ["covered arrow", /FAIL arrows: the arrow "Next" is covered/],
    ["dead arrow", /FAIL arrows: the arrow "Next review" moves nothing\n.*on \/ in Chrome; \/ in Safari's engine/],
    ["drawer", /FAIL drawer: opening the cart squeezes the page from 1000px to 580px/],
    ["payment in the drawer", /FAIL payment: the cart drawer's express button "shop pay" is blank/],
    ["payment on the cart page", /FAIL payment: the cart page's express button "shop pay" is blank/],
    ["rows", /FAIL rows: "Apply" beside "Membership number" in the cart drawer: the button is 58px tall beside a 46px field/],
    ["selects", /FAIL selects: the "country" dropdown/],
    ["underline", /FAIL underline: "About us"/],
    ["video", /FAIL video: "Play the film" makes its player only on the click/],
    ["sort reload", /FAIL sort: a new sort reloads the whole page/],
    ["sort list", /FAIL sort: the open sort list is cut off on a phone: .*created-descending/],
    ["labels", /FAIL labels: the words on "Sort: Price, low to high" are cut off at 375px/],
    ["errors", /FAIL errors: a script stops in Safari with ".*notInSafari/],
  ]) assert.match(r.text, line, `${what} was not found:\n${r.text}`);
});

test("the same shop with every fault fixed passes", { skip }, async (t) => {
  const r = await walk(t, false);
  assert.equal(r.status, 0, r.text);
});

test("a page that only nudges sideways when its scrollbar goes fails, and nothing else does", { skip }, async (t) => {
  const r = await walk(t, false, { nudge: true, only: { USE_PAGES: "/", USE_ENGINES: "chrome" } });
  assert.equal(r.status, 1, r.text);
  assert.match(r.text, /FAIL drawer: opening the cart moves the page \d+px sideways in a 1000px window/, r.text);
  assert.doesNotMatch(r.text, /FAIL (?!drawer|\/)\w+:/, r.text);
});
