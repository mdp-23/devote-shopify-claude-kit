// The using-the-site walk's rules, without a browser: each fault it was written for, and its fix.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  sideways,
  applyAllow, cartCandidates, enginesToRun, errorPlace, headerChanges, inkShare, looseText, merged, realError, rowProblem, safariOnly, templatePages,
} from "../scripts/qa/use-walk.mjs";

const image = (width, height, paint) => {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) data.set([...paint(x, y), 255], (y * width + x) * 4);
  return { width, height, data };
};

test("every alternate template gets a page, and one nothing uses is named", () => {
  const files = ["index.json", "collection.json", "collection.artist.json", "product.gift.json", "page.old.json"];
  const listed = ["/", "/collections/all", "/products/tee"];
  const known = templatePages(files, { collection: { reef: "artist" }, product: { card: "gift" }, page: {} }, listed);
  assert.deepEqual(known.pages, ["/collections/reef", "/products/card"]);
  assert.deepEqual(known.notes, ["templates/page.old.json: no page uses it"]);
  const unread = templatePages(files, null, listed);
  assert.deepEqual(unread.pages, ["/collections/all?view=artist", "/products/tee?view=gift"]);
  assert.match(unread.notes[0], /no page page is listed|no page is listed/);
});

test("a button out of line with its field fails; level or centred ones pass", () => {
  assert.match(rowProblem([0, 100, 200, 46], [200, 102, 80, 52]), /out of line/);
  assert.equal(rowProblem([0, 100, 200, 46], [200, 100, 80, 46]), null);
  assert.equal(rowProblem([0, 100, 200, 46], [200, 108, 80, 30]), null);
});

test("a header that falls back to the theme's own look at tablet widths fails", () => {
  const look = (width, font) => ({ width, menu: true, font, weight: "700", colour: "rgb(0, 0, 0)", logo: "a.svg" });
  assert.match(headerChanges([look(760, "Inter"), look(900, "Inter"), look(1000, "Brand"), look(1440, "Brand")])[0], /font is Inter at 760px, 900px and Brand at 1440px/);
  assert.deepEqual(headerChanges([{ width: 760, menu: false }, look(1000, "Brand"), look(1440, "Brand")]), []);
});

test("a blank icon has no ink; a drawn one has", () => {
  assert.equal(inkShare(image(24, 24, () => [255, 255, 255]), [0, 0, 24, 24]), 0);
  assert.ok(inkShare(image(24, 24, (x) => (x < 4 ? [0, 0, 0] : [255, 255, 255])), [0, 0, 24, 24]) > 0.1);
});

test("a menu with nothing painted behind it fails; one with a panel passes", () => {
  const photo = image(200, 200, (x, y) => ((x + y) % 20 < 10 ? [10, 80, 120] : [200, 220, 240]));
  const panel = image(200, 200, () => [255, 255, 255]);
  const links = [[30, 30, 60, 14], [30, 60, 80, 14]];
  assert.equal(looseText(photo, photo, links), true);
  assert.equal(looseText(photo, panel, links), false);
});

test("the cart check starts with ordinary products: a bundle can be taken straight back out", () => {
  const v = (id) => [{ id, available: true, price: "20.00" }];
  const list = [{ title: "Christmas Bundle", variants: v(1) }, { title: "Gift Card", variants: v(2) }, { title: "Fins", variants: v(3) }, { title: "Sold Out", variants: [{ id: 4, available: false, price: "9" }] }];
  assert.deepEqual(cartCandidates(list), [3, 1, 2]);
  assert.deepEqual(cartCandidates(undefined), []);
});

test("a request cut short by leaving the page is not a script error", () => {
  assert.equal(realError("Fetch API cannot load https://x/cart.js due to access control checks."), false);
  assert.equal(realError("Illegal constructor"), true);
});

test("design/use.json accepts a check only with a reason, on the page it names", () => {
  const f = [{ check: "sort", page: "/collections/a", text: "x" }, { check: "sort", page: "/collections/b", text: "x" }];
  const r = applyAllow(f, [{ check: "sort", page: "/collections/a", why: "the app draws it" }]);
  assert.equal(r.fails.length, 1);
  assert.equal(r.accepted[0].why, "the app draws it");
  assert.throws(() => applyAllow(f, [{ check: "sort" }]), /needs a/);
  assert.throws(() => applyAllow(f, [{ check: "sorting", why: "x" }]), /needs a/);
});

test("one fault on many pages is one line", () => {
  const m = merged([{ check: "rows", text: "x", page: "/a", engine: "Chrome" }, { check: "rows", text: "x", page: "/b", engine: "Chrome" }, { check: "rows", text: "x", page: "/b", engine: "Chrome" }]);
  assert.equal(m.length, 1);
  assert.deepEqual(m[0].on, ["/a in Chrome", "/b in Chrome"]);
});

test("an unknown browser stops the walk instead of checking nothing", () => {
  assert.deepEqual(enginesToRun(""), ["chrome", "webkit", "safari-16"]);
  assert.deepEqual(enginesToRun("webkit"), ["webkit"]);
  assert.throws(() => enginesToRun("firefox"), /unknown browser/);
});

test("one fault both browsers hit, each in its own words, is not a Safari fault", () => {
  const err = (text, stack) => [stack, { text, place: errorPlace(stack), page: "/" }];
  const chrome = new Map([err("TypeError: Cannot read properties of null", "TypeError: x\n    at go (https://s.example/cdn/shop/t/1/assets/a.js?v=12:40:7)")]);
  const webkit = new Map([err("TypeError: null is not an object", "go@https://s.example/cdn/shop/t/1/assets/a.js?v=12:40:9"), err("TypeError: Illegal constructor", "go@https://s.example/cdn/shop/t/1/assets/b.js:3:1")]);
  assert.equal(errorPlace([...chrome.keys()][0]), "a.js:40");
  assert.deepEqual(safariOnly(webkit, chrome).map((e) => e.text), ["TypeError: Illegal constructor"]);
  assert.deepEqual(safariOnly(webkit, undefined), []);
});

test("a page that moves as the cart opens fails; a turning carousel or padding inside the page does not", () => {
  const was = [[0, 987], [40, 400], [600, 900]];
  assert.equal(sideways(was, [[0, 1000], [40, 400], [613, 913]]), 13);
  assert.equal(sideways(was, was), 0);
  assert.equal(sideways(was, [[0, 987], [-300, 60], [600, 900]]), 0, "only a slide moved");
  assert.equal(sideways(was, [[0, 1000], [40, 400], [600, 900]]), 0, "only the page's edge moved");
  assert.equal(sideways(was, [[0, 1000], null, [613, 913]]), 13, "something left the page meanwhile");
});
