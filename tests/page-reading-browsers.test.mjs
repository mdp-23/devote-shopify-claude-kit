// What the widths and browsers walks read off a page, in real Chrome and Safari's engine: each thing
// that is fine on a real shop passes, and the fault beside it is still found. Needs the browsers:
//   USE_WALK_MODULES=<a brand repo>/node_modules node --test tests/page-reading-browsers.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { join } from "node:path";
import { asTouchScreen, layoutBoxes } from "../scripts/qa/browsers-walk.mjs";
import { textBoxes, textOverlaps, wrappedButtons } from "../scripts/qa/widths-walk.mjs";

const MODULES = process.env.USE_WALK_MODULES;
const skip = !MODULES ? "set USE_WALK_MODULES to a node_modules with playwright" : false;
const inPage = (page, fn, ...args) => page.evaluate(`(${fn})(...${JSON.stringify(args)})`);

async function each(t, options, run) {
  const pw = createRequire(join(MODULES, "x.js"))("playwright");
  for (const [name, type, opts] of [["Chrome", pw.chromium, { channel: "chrome" }], ["Safari", pw.webkit, {}]]) {
    const b = await type.launch(opts);
    t.after(() => b.close());
    const ctx = await b.newContext({ viewport: { width: 360, height: 600 }, ...options });
    await run(await ctx.newPage(), name, ctx);
  }
}

test("an accordion question may take two lines; a button label and a header link may not", { skip }, async (t) => {
  await each(t, {}, async (page, name) => {
    await page.setContent(`<style>button { width: 130px; font: 16px Arial }</style>
      <header><button aria-expanded="false" style="text-align: left">Menu item long enough to wrap</button></header>
      <main><button aria-expanded="false" style="text-align: left">Fitting the parts to your new kit</button>
      <button>Add this one to the cart</button></main>`);
    assert.deepEqual(await inPage(page, wrappedButtons, "button"), ["Menu item long enough to wrap", "Add this one to the cart"], name);
  });
});

test("a solid bar stuck to the bottom covers the page; text showing through a clear one is a clash", { skip }, async (t) => {
  await each(t, {}, async (page, name) => {
    const shop = (colour) => `<style>body { margin: 0; font: 16px/20px Arial } .bar { position: sticky; bottom: 0; background: ${colour} }</style>
      <form>${Array.from({ length: 60 }, (_, i) => `<p style="margin: 0">Line number ${i} of the page</p>`).join("")}<div class="bar"><b>Total for the bundle</b></div></form>`;
    await page.setContent(shop("#fff"));
    assert.deepEqual(textOverlaps((await inPage(page, textBoxes, [])).texts), [], name);
    assert.equal(await page.evaluate(() => { const cs = getComputedStyle(document.querySelector(".bar")); return `${cs.position} ${cs.bottom}`; }), "sticky 0px", `${name}: the bar is put back`);
    await page.setContent(shop("transparent"));
    assert.ok(textOverlaps((await inPage(page, textBoxes, [])).texts).length, `${name}: a clear bar over text is found`);
  });
});

test("a heading with a tight line height is not out of its box; one in a box too short is", { skip }, async (t) => {
  await each(t, {}, async (page, name) => {
    await page.setContent(`<h1 style="font: 60px/0.95 Georgia; margin: 40px 0">Tight</h1><h2 style="font: 40px/40px Georgia; height: 20px; margin: 40px 0">Short</h2>`);
    const { items } = await inPage(page, layoutBoxes);
    assert.deepEqual(items.map((i) => [i.t, i.over]), [["Tight", false], ["Short", true]], name);
  });
});

test("a touch screen says so the way a real iPad does, before the page's own scripts run", { skip }, async (t) => {
  await each(t, { hasTouch: true }, async (page, name, ctx) => {
    await ctx.addInitScript(asTouchScreen);
    await page.goto("data:text/html,<script>document.title = String('ontouchstart' in window && navigator.maxTouchPoints > 0)</script>");
    assert.equal(await page.title(), "true", name);
  });
});
