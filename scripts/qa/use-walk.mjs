// Walk: use the site the way a QA tester does, on the preview itself, in Chrome and in Safari's engine.
// The other walks read pages at rest, mostly against live, so a fault live already has passes, and so
// does anything that only shows once a menu, drawer, search or sort is opened. This one opens them.
//
// Exists because in Dec 2026 a QA tester logged 14 findings on a rebuild that every walk had passed.
// Nearly all needed a click, an in-between width, or an older Safari. What it fails:
//
//   header    the main menu's font, weight or colour, or the logo, changes between 760px and 1440px
//             (a theme's own header showing through in a range the design does not cover)
//   menu      a menu opens as loose text over the page, with nothing painted behind it
//   icons     a header icon or button is blank, or Chrome shows it and Safari does not
//   search    result boxes with a line of text in an empty frame; arrows that are covered or move nothing
//   arrows    the same for every carousel on every page
//   drawer    opening the cart makes the page behind it narrower, or moves it sideways as the scrollbar goes
//   payment   an express checkout button is blank or takes no room, in the cart drawer or on the cart page
//   rows      a field and the button beside it do not line up
//   selects   a styled dropdown that still shows the browser's own control (glossy in Safari)
//   underline a hover underline on a flex or grid box, which Safari 17 and older never draw
//   video     a YouTube or Vimeo player made only on the click, which Safari makes people click twice
//             (the search arrows are also clicked the moment they show, with scripts slowed down)
//   sort      a sort reloads the page or throws the shopper up or down it,
//             or its open list is cut off on a phone
//   labels    a button's words are cut off on a phone once a longer sort is chosen
//   errors    a script error in Safari that Chrome does not have
//
//   PREVIEW_URL='https://<domain>/?preview_theme_id=<id>' npm run use
//
// Pages: design/seo-pages.json plus one page for every alternate template in templates/ (a fault on a
// template no list names is seen by no walk), or USE_PAGES (a comma list). Browsers: USE_ENGINES, a
// comma list of chrome, webkit and safari-16 (WebKit with the stylesheet and pop-up features Safari 16.3 and older
// lack taken away: Shopify's account icon and Shop Pay break there, and nothing newer shows it).
// design/use.json can accept a check for a reason: { "allow": [{ "check": "sort", "page": "/x", "why": "..." }] }.
//
// It puts one product in its own cart and empties it again. It never submits a form or opens checkout.
// What it cannot reach it prints as NOT CHECKED or as a note, never as a pass. Real Safari, the sound of
// a video and the checkout page itself are outside it.
//
// Needs playwright 1.64.0 (as npm run browsers), pngjs, and Chrome.
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { cookieHeader, landedElsewhere } from "./preview-session.mjs";
import { LOGIN_ONLY_EXIT, loginOnly, loginOnlyLine } from "./login-only.mjs";
import { withPreview } from "./seo-walk.mjs";
import { CATALOGUE_FILE } from "./catalogue.mjs";
import { pacedGoto } from "./pace.mjs";
import { pageList } from "./page-list.mjs";
import { isMain } from "../platform.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const OUT = join(ROOT, "parity", "use");
export const CHECKS = ["header", "menu", "icons", "search", "arrows", "drawer", "payment", "rows", "selects", "underline", "video", "sort", "labels", "errors"];
export const ENGINES = { chrome: "Chrome", webkit: "Safari's engine", "safari-16": "Safari 16.3 and older" };
export const MENU_WIDTHS = [760, 1000, 1200];
export const HEADER_WIDTHS = [760, 900, 1000, 1200, 1440];
export const DRAWER_WIDTHS = [800, 1000, 1200]; // a theme can scroll the document on a tablet and a box inside it on a computer

// ------------------------------------------------------------------------------ pure rules

/**
 * One page for every alternate template (product.x.json, collection.x.json, page.x.json): the page the
 * catalogue says uses it, else ?view=<suffix> on a listed page of that kind. { pages, notes }
 */
export function templatePages(files, templates, listed = []) {
  const pages = [], notes = [];
  const dir = { product: "products", collection: "collections", page: "pages" };
  for (const f of files) {
    const m = f.match(/^(product|collection|page)\.([^.]+)\.(json|liquid)$/);
    if (!m) continue;
    const [, kind, suffix] = m;
    const known = templates?.[kind];
    const handle = known && Object.keys(known).find((h) => known[h] === suffix);
    if (handle) { pages.push(`/${dir[kind]}/${handle}`); continue; }
    if (known) { notes.push(`templates/${f}: no ${kind} uses it`); continue; }
    const any = listed.find((p) => new RegExp(`^/${dir[kind]}/[^/?]+$`).test(p));
    if (any) pages.push(`${any}?view=${suffix}`); else notes.push(`templates/${f}: no ${kind} page is listed to open it on`);
  }
  return { pages: [...new Set(pages)].filter((p) => !listed.includes(p)), notes };
}

/** How a field and the button beside it sit, or null when they line up. Boxes are [x, y, w, h]. */
export function rowProblem(field, button, slack = 2) {
  const top = button[1] - field[1], bottom = button[1] + button[3] - (field[1] + field[3]);
  if (Math.abs(top) <= slack && Math.abs(bottom) <= slack) return null;
  // a smaller button centred on the field, or a field centred on a taller button, is a design
  if (Math.abs(top + bottom) <= slack) return null;
  return `the button is ${Math.round(button[3])}px tall beside a ${Math.round(field[3])}px field, ${Math.round(Math.abs(Math.abs(top) > Math.abs(bottom) ? top : bottom))}px out of line`;
}

/** What changes in the header between widths that show the same menu, measured against the widest. */
export function headerChanges(readings) {
  const shown = readings.filter((r) => r.menu);
  const ref = shown.at(-1);
  if (!ref) return [];
  const out = [];
  for (const key of ["font", "weight", "colour", "logo"]) {
    const off = shown.filter((r) => r[key] !== ref[key]);
    if (off.length) out.push(`${key === "logo" ? "the logo" : `the main menu's ${key}`} is ${off[0][key]} at ${off.map((r) => `${r.width}px`).join(", ")} and ${ref[key]} at ${ref.width}px`);
  }
  return out;
}

const at = (img, x, y) => { const i = (Math.max(0, Math.min(img.height - 1, Math.round(y))) * img.width + Math.max(0, Math.min(img.width - 1, Math.round(x)))) * 4; return [img.data[i], img.data[i + 1], img.data[i + 2]]; };
const far = (a, b, by) => Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1]), Math.abs(a[2] - b[2])) > by;

/** The share of a box's pixels that differ from its commonest colour: near nothing means blank. */
export function inkShare(img, [x, y, w, h]) {
  const seen = new Map(), px = [];
  for (let j = Math.max(0, Math.floor(y)); j < Math.min(img.height, y + h); j++) for (let i = Math.max(0, Math.floor(x)); i < Math.min(img.width, x + w); i++) {
    const c = at(img, i, j); px.push(c);
    const k = c.map((v) => v >> 3).join(); seen.set(k, (seen.get(k) || 0) + 1);
  }
  if (!px.length) return 0;
  const base = [...seen].sort((a, b) => b[1] - a[1])[0][0].split(",").map((v) => (+v << 3) + 4);
  return px.filter((c) => far(c, base, 24)).length / px.length;
}

/**
 * Whether links that appeared sit straight on the page: the pixels just round each one are what they
 * were before the menu opened, over a page that is not one flat colour there. boxes: text boxes.
 */
export function looseText(before, after, boxes) {
  const ring = ([x, y, w, h]) => [[x - 5, y + h / 2], [x - 5, y], [x - 5, y + h], [x + w + 5, y + h / 2], [x + w + 5, y], [x + w + 5, y + h], [x + w / 2, y - 3], [x + w / 2, y + h + 3]];
  const pts = boxes.flatMap(ring).filter(([x, y]) => x >= 0 && y >= 0 && x < after.width && y < after.height);
  if (!pts.length) return false;
  const was = pts.map(([x, y]) => at(before, x, y)), now = pts.map(([x, y]) => at(after, x, y));
  if (!was.some((c) => far(c, was[0], 24))) return false; // a flat colour behind: readable without a panel
  return was.filter((c, i) => !far(c, now[i], 8)).length / pts.length > 0.8;
}

/**
 * The products to try in the cart, ordinary ones first: a store's own script can take a bundle or a
 * free gift straight back out, and every cart check then passed over an empty cart.
 */
export function cartCandidates(products = [], limit = 4) {
  const odd = (x) => /bundle|gift|sample|deposit|warranty|protection/i.test(`${x.title} ${x.product_type || ""} ${[x.tags].flat().join(" ")}`);
  return [...products].sort((a, b) => odd(a) - odd(b)).map((x) => (x.variants || []).find((v) => v.available && +v.price > 0)?.id).filter(Boolean).slice(0, limit);
}

/** A script error worth reporting. A request cut short by leaving the page is not one. */
export const realError = (text) => !/access control checks|load failed|failed to fetch|networkerror|cancel|abort/i.test(text);

/** Where an error came from, "file.js:12": the same fault is worded differently by each browser. */
export function errorPlace(stack = "") {
  const m = String(stack).match(/([^/\s()@?:]*)(?:\?[^:\s)]*)?:(\d+):\d+/);
  return m ? `${m[1] || "page"}:${m[2]}` : "";
}

/** Errors Safari's engine has at a place where Chrome has none. None without a Chrome run to compare with. */
export function safariOnly(webkit, chrome) {
  if (!webkit || !chrome) return [];
  const places = new Set([...chrome.values()].map((e) => e.place));
  return [...webkit.values()].filter((e) => !e.place || !places.has(e.place));
}

/** Splits findings into those that fail and those design/use.json accepts, each with its reason. */
export function applyAllow(findings, allow = []) {
  for (const a of allow) if (!CHECKS.includes(a.check) || !String(a.why || "").trim()) throw new Error(`design/use.json: every "allow" entry needs a "check" (${CHECKS.join(", ")}) and a "why"`);
  const fails = [], accepted = [];
  for (const f of findings) {
    const a = allow.find((x) => x.check === f.check && (!x.page || x.page === f.page));
    if (a) accepted.push({ ...f, why: a.why }); else fails.push(f);
  }
  return { fails, accepted };
}

/** One line per finding, with every engine and page it was seen on. */
export function merged(findings) {
  const m = new Map();
  for (const f of findings) {
    const k = `${f.check}\0${f.text}`;
    if (!m.has(k)) m.set(k, { check: f.check, text: f.text, on: [], shots: [] });
    const g = m.get(k), on = `${f.page} in ${f.engine}`;
    if (!g.on.includes(on)) g.on.push(on);
    if (f.shot) g.shots.push(f.shot);
  }
  return [...m.values()];
}

export function enginesToRun(list = "") {
  const want = String(list || "").split(",").map((s) => s.trim()).filter(Boolean);
  const bad = want.filter((w) => !ENGINES[w]);
  if (bad.length) throw new Error(`unknown browser: ${bad.join(", ")} (one of ${Object.keys(ENGINES).join(", ")})`);
  return want.length ? want : Object.keys(ENGINES);
}

// ------------------------------------------------------------------------------ in the page

// Put on every page before its own scripts. Safe on any store: it only adds window.__use.
export function helpers() {
  const up = (e) => e.assignedSlot || e.parentElement || (e.getRootNode() instanceof ShadowRoot ? e.getRootNode().host : null);
  const seen = (e) => {
    const r = e.getBoundingClientRect();
    if (r.width < 2 || r.height < 2 || getComputedStyle(e).visibility !== "visible") return false;
    for (let x = e; x; x = up(x)) { const c = getComputedStyle(x); if (c.display === "none" || +c.opacity < 0.05) return false; }
    return true;
  };
  const all = (sel, root = document, out = []) => { // every match, inside open shadow roots too
    for (const e of root.querySelectorAll("*")) { if (e.matches(sel)) out.push(e); if (e.shadowRoot) all(sel, e.shadowRoot, out); }
    return out;
  };
  const box = (e) => { const r = e.getBoundingClientRect(); return [r.x, r.y, r.width, r.height]; };
  const words = (e) => (e.textContent || "").replace(/\s+/g, " ").trim();
  const textBox = (e) => {
    const w = document.createTreeWalker(e, NodeFilter.SHOW_TEXT); let l = 1e9, t = 1e9, r = -1e9, b = -1e9;
    for (let n = w.nextNode(); n; n = w.nextNode()) { if (!n.textContent.trim()) continue; const g = document.createRange(); g.selectNodeContents(n); for (const q of g.getClientRects()) { if (q.width < 1) continue; l = Math.min(l, q.left); t = Math.min(t, q.top); r = Math.max(r, q.right); b = Math.max(b, q.bottom); } }
    return l === 1e9 ? null : [l, t, r - l, b - t];
  };
  const name = (e) => (e.getAttribute("aria-label") || words(e) || e.id || e.localName).slice(0, 40);
  const header = () => document.querySelector("#header-component") || document.querySelector("header") || document.querySelector("[data-header]");
  window.__use = { up, seen, all, box, words, textBox, name, header };
}

// Safari 16.3 and older: no constructable stylesheets, no pop-ups.
export function oldSafari() {
  const Native = window.CSSStyleSheet;
  const Illegal = function CSSStyleSheet() { throw new TypeError("Illegal constructor"); };
  Illegal.prototype = Native.prototype;
  window.CSSStyleSheet = Illegal;
  delete Document.prototype.adoptedStyleSheets;
  delete ShadowRoot.prototype.adoptedStyleSheets;
  // no pop-ups either (they came in Safari 17): the theme then loads its own stand-in, which puts a <style> in every
  // component it cannot give a style sheet, and the Shop Pay button draws only into an empty one
  for (const k of ["popover", "showPopover", "hidePopover", "togglePopover"]) delete HTMLElement.prototype[k];
}

const inPage = {
  headerLook() {
    const { seen, header } = window.__use, h = header();
    const link = h && [...h.querySelectorAll("nav a, nav button")].find((e) => seen(e) && e.textContent.trim());
    if (!link) return { menu: false };
    const t = [...link.querySelectorAll("*")].find((e) => [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())) || link;
    const c = getComputedStyle(t), logo = [...h.querySelectorAll("img")].find(seen);
    return { menu: true, font: c.fontFamily.split(",")[0].replace(/"/g, ""), weight: c.fontWeight, colour: c.color, logo: logo ? (logo.currentSrc || logo.src).split("/").pop().split("?")[0].replace(/_(\d+x\d*|x\d+)(@\dx)?(?=\.)/, "") : "none" };
  },
  menuItems() { // the top-level things a pointer can rest on, and the links showing before any opens
    const { seen, box, header, name, all } = window.__use, h = header();
    if (!h) return [];
    window.__before = new Set(all("a, button", h).filter(seen));
    const tops = [...h.querySelectorAll("nav li")].filter((li) => seen(li) && !li.parentElement.closest("li")).map((li) => li.querySelector("a, button")).filter((e) => e && seen(e));
    return tops.map((e) => ({ name: name(e), box: box(e) }));
  },
  newLinks() { // text boxes of the links that came into view
    const { seen, textBox, header, all } = window.__use;
    return all("a", header()).filter((e) => seen(e) && !window.__before.has(e)).map(textBox).filter((b) => b && b[0] >= 0 && b[1] >= 0 && b[0] + b[2] <= innerWidth && b[1] + b[3] <= innerHeight);
  },
  headerIcons() {
    const { seen, all, box, words, header, name } = window.__use, h = header();
    if (!h) return [];
    return all("a, button, shopify-account", h).filter((e) => !e.parentElement?.closest("a, button, shopify-account") && !words(e) && !e.closest("nav"))
      .map((e) => ({ name: name(e), box: box(e), seen: seen(e) && box(e)[0] < innerWidth && box(e)[0] >= 0 })).filter((i) => i.box[2] <= 120 && (i.seen || i.name === "shopify-account"));
  },
  payButtons() {
    const { seen, all, box } = window.__use;
    const host = all("shopify-accelerated-checkout-cart").find(seen);
    if (!host) return [];
    host.scrollIntoView({ block: "center" });
    return all("*", host.shadowRoot || host).filter((e) => /-(wallet-)?button$/.test(e.localName) && /pay/.test(e.localName) && getComputedStyle(e).display !== "none")
      .map((e) => ({ name: e.localName.replace(/^shopify-|-(wallet-)?button$/g, "").replace(/-/g, " "), box: box(e) }));
  },
  rows() {
    const { seen, box, name } = window.__use, out = [];
    for (const f of document.querySelectorAll('input:not([type]), input[type="text"], input[type="email"], input[type="tel"]')) {
      if (!seen(f)) continue;
      const a = box(f);
      for (let p = f.parentElement, i = 0; p && i < 4; p = p.parentElement, i++) {
        const b = [...p.querySelectorAll('button, input[type="submit"]')].find((x) => { if (!seen(x)) return false; const r = box(x); return r[0] >= a[0] + a[2] - 1 && r[0] - a[0] - a[2] <= 24 && Math.min(r[1] + r[3], a[1] + a[3]) - Math.max(r[1], a[1]) > a[3] / 2; });
        if (b) { out.push({ field: f.placeholder || f.getAttribute("aria-label") || f.name || "a field", button: name(b), a, b: box(b) }); break; }
      }
    }
    return out;
  },
  selects() {
    const { seen, name } = window.__use, host = document.createElement("div");
    document.body.append(host);
    const bare = host.attachShadow({ mode: "open" }).appendChild(document.createElement("select")), b = getComputedStyle(bare);
    const plain = { bg: b.backgroundColor, bw: b.borderTopWidth, bc: b.borderTopColor };
    const out = [...document.querySelectorAll("select")].filter((s) => {
      const c = getComputedStyle(s);
      return seen(s) && (c.appearance || c.webkitAppearance) !== "none" && (c.backgroundColor !== plain.bg || c.borderTopWidth !== plain.bw || c.borderTopColor !== plain.bc);
    }).map((s) => s.name || name(s));
    host.remove();
    return out;
  },
  underlines() {
    const out = new Map();
    const walk = (rules) => {
      for (const r of rules) {
        if (r.cssRules?.length) walk(r.cssRules);
        if (!r.selectorText || !/:hover/.test(r.selectorText) || !/underline/.test(r.style.textDecorationLine || r.style.textDecoration || "")) continue;
        const sels = r.selectorText.split(/,(?![^(]*\))/).map((s) => s.trim());
        for (const s of sels) {
          let els = [];
          try { els = [...document.querySelectorAll(s.replace(/:hover|:focus-visible|:focus/g, ""))]; } catch { continue; }
          for (const e of els.slice(0, 300)) {
            if (!/flex|grid/.test(getComputedStyle(e).display)) continue;
            const kid = [...e.children].find((k) => k.textContent.trim() && k.localName !== "svg");
            // the same rule drawing it on the text inside as well is the fix
            if (!kid || sels.some((o) => { try { return o !== s && kid.matches(o.replace(/:hover|:focus-visible|:focus/g, "")); } catch { return false; } })) continue;
            if (!out.has(s)) out.set(s, e.textContent.replace(/\s+/g, " ").trim().slice(0, 40));
            break;
          }
        }
      }
    };
    for (const s of document.styleSheets) { try { walk(s.cssRules); } catch {} }
    return [...out].map(([selector, text]) => ({ selector, text }));
  },
  arrows(scope) { // the enabled "next" buttons, with what each would move
    const { seen, name } = window.__use, root = scope ? [...document.querySelectorAll(scope)].find(seen) : document;
    window.__arrows = [];
    if (!root) return [];
    const next = [...root.querySelectorAll("button")].filter((b) => seen(b) && !b.disabled && b.getAttribute("aria-disabled") !== "true" && /\bnext\b|next$|-next|next-|arrow-?right/i.test(`${b.getAttribute("aria-label") || ""} ${b.className} ${b.name}`));
    window.__arrows = next.slice(0, 6);
    return window.__arrows.map((b) => { const h = b.closest("section, [class*='section'], slideshow-component")?.querySelector("h2, h3, h4"); return `${name(b)}${h ? ` (${h.textContent.trim().slice(0, 40)})` : ""}`; });
  },
  arrowAt(i) {
    const { box } = window.__use, b = window.__arrows[i];
    b.scrollIntoView({ block: "center", behavior: "instant" });
    const r = box(b), x = r[0] + r[2] / 2, y = r[1] + r[3] / 2;
    let top = document.elementFromPoint(x, y);
    while (top?.shadowRoot?.elementFromPoint(x, y) && top.shadowRoot.elementFromPoint(x, y) !== top) top = top.shadowRoot.elementFromPoint(x, y);
    let within = false;
    for (let e = top; e; e = window.__use.up(e)) if (e === b) within = true;
    let area = b.parentElement;
    // up to the first box that holds what the arrow moves: pictures, or a row wider than its frame. A heading with links beside the arrow is not it.
    const moves = (a) => a.querySelectorAll("img").length > 1 || [...a.querySelectorAll("*")].some((e) => e.clientWidth > 200 && e.scrollWidth > e.clientWidth + 20 && getComputedStyle(e).overflowX !== "visible");
    while (area.parentElement && area !== document.body && !moves(area)) area = area.parentElement;
    window.__area = area;
    return { x, y, hit: within, by: within ? "" : `${top?.localName || "nothing"}${top?.classList?.[0] ? `.${top.classList[0]}` : ""}` };
  },
  areaState() { return [...window.__area.querySelectorAll("*")].slice(0, 400).map((e) => Math.round(e.getBoundingClientRect().x)).join() + window.__area.querySelectorAll("[aria-current], .is-active, .active").length + window.__area.textContent.length; },
  emptyCards(scope) { // null when the search has no panel showing results
    const { seen, box, textBox, all } = window.__use, out = [], root = [...document.querySelectorAll(scope)].find((e) => seen(e) && all("a", e).some(seen));
    if (!root) return null;
    for (const e of all("a, li, article, [class*='card']", root)) {
      if (!seen(e) || e.querySelector("img, svg, picture, video, a a")) continue;
      const c = getComputedStyle(e), b = box(e), t = textBox(e);
      const framed = (parseFloat(c.borderTopWidth) > 0 && parseFloat(c.borderLeftWidth) > 0 && !/, 0\)$|transparent/.test(c.borderTopColor)) || (!/, 0\)$|transparent/.test(c.backgroundColor));
      if (framed && t && b[3] >= 90 && b[2] >= 90 && t[3] < b[3] * 0.45 && c.backgroundImage === "none") out.push(e.textContent.replace(/\s+/g, " ").trim().slice(0, 30));
    }
    return [...new Set(out)];
  },
  sortReach(show) { // opens the sort list; the choices a finger cannot reach once scrolled to
    const main = document.querySelector("main") || document.body, { seen, words } = window.__use;
    const one = [...main.querySelectorAll('a[href*="sort_by="], input[name="sort_by"], [role="option"]')].find((e) => e.closest("details") && seen(e.closest("details")));
    const d = one?.closest("details");
    if (!d) return [];
    if (show) { if (!d.open) d.querySelector("summary").click(); return []; }
    const out = [];
    for (const i of d.querySelectorAll('li, label, [role="option"]')) {
      if (i.querySelector("li, label") || !words(i)) continue;
      // the page only: scrollIntoView would also scroll a clipped box, which a finger cannot
      scrollBy({ top: i.getBoundingClientRect().y - innerHeight / 2, behavior: "instant" });
      const r = i.getBoundingClientRect(), hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
      if (!hit || !d.contains(hit)) out.push(words(i).slice(0, 30));
    }
    return out;
  },
  cutLabels() { // buttons whose words run past the box that clips them
    const { seen, textBox, box, words, all } = window.__use;
    return [...new Set(all("main button, main summary, main .button").filter((e) => {
      if (!seen(e) || !/hidden|clip/.test(getComputedStyle(e).overflowX) || getComputedStyle(e).textOverflow === "ellipsis") return false;
      const t = textBox(e), b = box(e);
      return t && t[2] > 2 && b[2] > 24 && (t[0] < b[0] - 1 || t[0] + t[2] > b[0] + b[2] + 1);
    }).map((e) => words(e).slice(0, 40)))];
  },
  checkoutShows() { const { seen, all, words, box } = window.__use; return all('button, a, input[type="submit"]').some((e) => seen(e) && /check ?out/i.test(`${words(e)} ${e.value || ""} ${e.name || ""}`) && box(e)[0] < innerWidth && box(e)[0] + box(e)[2] > 0); },
  pageWidth() { return (document.querySelector("main") || document.body).getBoundingClientRect().width; },
  // the room the scrollbar takes, on the document or on a box the theme scrolls the page in
  scrollbar() {
    let room = innerWidth - document.documentElement.clientWidth;
    for (let e = document.querySelector("main"); e && e !== document.documentElement; e = e.parentElement) if (/auto|scroll/.test(getComputedStyle(e).overflowY)) room += e.offsetWidth - e.clientWidth;
    return room;
  },
  // the left and right edges of the page and of what sits still in it; elements are kept, so the same ones are read twice
  edges() {
    const { seen, all } = window.__use;
    const main = document.querySelector("main") || document.body;
    window.__edges ||= [main, ...all("h1, h2, h3, p, form, button, img").filter((e) => main.contains(e) && seen(e))];
    return window.__edges.map((e) => { const b = e.getBoundingClientRect(); return e.isConnected ? [b.left, b.right] : null; });
  },
  pauseAll() { for (const v of document.querySelectorAll("video")) v.pause(); const s = document.createElement("style"); s.textContent = "#PBarNextFrameWrapper,#preview-bar-iframe{display:none!important}"; document.head.append(s); },
  poster() { // the first thing that looks like a film waiting for a click
    const { seen, box, name } = window.__use;
    const b = [...document.querySelectorAll('button, deferred-media, [role="button"]')].find((e) => seen(e) && /play/i.test(`${e.getAttribute("aria-label") || ""} ${e.className}`) && e.querySelector("img, svg") && box(e)[2] >= 160 && !/pause/i.test(e.className));
    if (!b) return null;
    b.scrollIntoView({ block: "center", behavior: "instant" });
    return { name: name(b) };
  },
  players() { return [...document.querySelectorAll("iframe")].filter((f) => /youtu|vimeo/.test(f.src)).length; },
  posterBox(label) { const { seen, box, name } = window.__use; const b = [...document.querySelectorAll('button, deferred-media, [role="button"]')].find((e) => seen(e) && name(e) === label); return b ? box(b) : null; },
  sort() { // asks for a different order the way the page offers it; null when it offers none
    const main = document.querySelector("main") || document.body, { seen, name } = window.__use;
    const select = main.querySelector('select[name="sort_by"]'), radio = [...main.querySelectorAll('input[name="sort_by"]')], links = [...main.querySelectorAll('a[href*="sort_by="]')];
    const opener = (e) => { const d = e.closest("details"); if (d) return d.querySelector("summary"); const p = e.closest("[id]"); for (let x = p; x; x = x.parentElement) { if (x.id) { const o = document.querySelector(`[aria-controls="${CSS.escape(x.id)}"]`); if (o) return o; } } return e; };
    const want = /price/;
    let el = links.find((a) => want.test(a.href) && !a.getAttribute("aria-current")) || radio.find((r) => want.test(r.value) && !r.checked) || select;
    if (!el) return null;
    const anchor = opener(el);
    anchor.scrollIntoView({ block: "center", behavior: "instant" });
    window.__sort = { anchor: anchor.id ? `#${CSS.escape(anchor.id)}` : null, el: anchor, y: anchor.getBoundingClientRect().y, worst: 0 };
    const track = () => { let a = window.__sort.el; if (!a.isConnected && window.__sort.anchor) a = document.querySelector(window.__sort.anchor); if (a?.isConnected && seen(a)) window.__sort.worst = Math.max(window.__sort.worst, Math.abs(a.getBoundingClientRect().y - window.__sort.y)); requestAnimationFrame(track); };
    track();
    const by = name(anchor);
    if (el === select) { const o = [...select.options].find((x) => want.test(x.value) && !x.selected); if (!o) return null; select.value = o.value; select.dispatchEvent(new Event("input", { bubbles: true })); select.dispatchEvent(new Event("change", { bubbles: true })); }
    else el.click();
    return by;
  },
};

// How far the page moved sideways between two readings of `edges`, 0 when it held still. The page's own
// edges and something in it must both move: a carousel turning moves only its slides, and a theme that
// holds the scrollbar's room with padding inside the page moves only the page's edge.
export function sideways(was, now) {
  const gap = (i) => (was[i] && now[i] ? Math.max(Math.abs(was[i][0] - now[i][0]), Math.abs(was[i][1] - now[i][1])) : 0);
  const inside = was.slice(1).reduce((most, _, i) => Math.max(most, gap(i + 1)), 0);
  return gap(0) > 1 && inside > 1 ? gap(0) : 0;
}

// ------------------------------------------------------------------------------ the walk

const TRACKERS = /google-analytics|googletagmanager|doubleclick|googleadservices|facebook|tiktok|pinterest|clarity\.ms|hotjar|klaviyo|bat\.bing|monorail|\/api\/collect/;
const wait = (p, ms) => p.waitForTimeout(ms);

async function walkEngine(id, { base, pages, find, miss, note, PNG }) {
  const pw = await import("playwright");
  const { chromium, webkit } = pw.chromium ? pw : pw.default;
  const browser = id === "chrome" ? await chromium.launch({ channel: "chrome", ignoreDefaultArgs: ["--hide-scrollbars"] }) /* a scrollbar that takes up room, as on Windows or a Mac with a mouse: hidden, a page that nudges when it goes looks still */ : await webkit.launch();
  const label = ENGINES[id], old = id === "safari-16";
  const errors = new Map(), unanswered = new Set(); // pages where the store turned a request away: a script that stops there is not the theme's fault
  try {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    await ctx.addInitScript(helpers);
    if (old) await ctx.addInitScript(oldSafari);
    // test clicks must not reach the store's analytics or ad accounts
    await ctx.route((u) => TRACKERS.test(u.hostname + u.pathname), (route) => route.abort());
    const raw = cookieHeader();
    if (raw) await ctx.addCookies(raw.split(/;\s*/).filter((c) => c.includes("=")).map((c) => ({ name: c.slice(0, c.indexOf("=")), value: c.slice(c.indexOf("=") + 1), url: base.origin })));
    const p = await ctx.newPage();
    let page = "/";
    p.on("pageerror", (e) => { const at = `${e.stack || ""}`; if (realError(e.message) && (/\/cdn\/shop\/t\/|\/assets\//.test(at) || at.includes(base.host))) { const text = `${e.name}: ${e.message}`.slice(0, 140), place = errorPlace(at); errors.set(`${place} ${text}`, { text, place, page }); } });
    p.on("response", (res) => { const st = res.status(); if ((st === 429 || st >= 500) && res.url().startsWith(base.origin)) unanswered.add(page); });
    const add = (check, text, shot) => find.push({ check, text, page, engine: label, shot });
    const png = async () => PNG.sync.read(await p.screenshot({ scale: "css" }));
    const picture = async (what) => { const f = join(OUT, `${what}-${page.replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "") || "home"}-${id}.png`); await p.screenshot({ path: f }).catch(() => {}); return f.slice(ROOT.length + 1); };
    const run = (name, arg) => p.evaluate(inPage[name], arg);
    const open = async (path, width = 1440) => {
      page = path;
      try {
        await p.setViewportSize({ width, height: 900 });
        const res = await pacedGoto(p, withPreview(path, base), { waitUntil: "load", timeout: 90000 });
        const other = landedElsewhere(path, p.url());
        if (other) throw new Error(other);
        if (res && res.status() >= 400) throw new Error(`the page gave ${res.status()}`);
        await wait(p, 2500);
        await run("pauseAll");
        return true;
      } catch (e) { miss.push({ path, engine: label, reason: String(e.message).split("\n")[0] }); console.log(`NOT CHECKED ${path} in ${label}: ${String(e.message).split("\n")[0]}`); return false; }
    };
    // one check failing to run is that check NOT CHECKED, not the end of the walk
    const step = async (what, fn) => { try { return await fn(); } catch (e) { miss.push({ path: page, engine: label, reason: `${what}: ${String(e.message).split("\n")[0]}` }); console.log(`NOT CHECKED ${page} in ${label}, ${what}: ${String(e.message).split("\n")[0]}`); return null; } };
    const blank = async (what, boxes, check) => {
      if (!boxes.length) return;
      const img = await png(), drawn = (walkEngine.drawn ??= new Map());
      for (const b of boxes) {
        const key = `${what} ${b.name}`, size = b.box[2] >= 4 && b.box[3] >= 4;
        if (id === "chrome") drawn.set(key, size);
        // a wallet this computer cannot use takes no room in Chrome either
        if (!size && check === "payment" && !drawn.get(key)) continue;
        if (!size) { add(check, `${what} "${b.name}" takes no room`); continue; }
        if (b.box[1] < 0 || b.box[1] + b.box[3] > img.height) continue;
        // 2px in from its edge: a box that ends part way through a pixel takes in a row of whatever sits beside it
        const inner = [b.box[0] + 2, b.box[1] + 2, Math.max(1, b.box[2] - 4), Math.max(1, b.box[3] - 4)];
        if (inkShare(img, inner) < 0.004) add(check, `${what} "${b.name}" is blank (${Math.round(b.box[2])}x${Math.round(b.box[3])})`, await picture(`${check}-blank`));
      }
    };
    const arrows = async (scope) => {
      const list = await run("arrows", scope);
      for (let i = 0; i < list.length; i++) {
        // twice before it fails: a page still settling (sections sizing themselves as they come into view) moves the arrow from under the click
        let fault = "";
        for (const pause of [250, 1500]) {
          await run("arrowAt", i);
          await wait(p, pause);
          const { x, y, hit, by } = await run("arrowAt", i);
          if (!hit) { fault = `the arrow "${list[i]}" is covered by ${by}, so a click never reaches it`; continue; }
          const was = await run("areaState"), from = new URL(p.url()).pathname;
          await p.mouse.click(x, y);
          await wait(p, 900);
          const now = new URL(p.url()).pathname;
          if (now !== from) { add("arrows", `the arrow "${list[i]}" leaves the page for ${now}: give it type="button"`); return false; }
          fault = (await run("areaState")) === was ? `the arrow "${list[i]}" moves nothing` : "";
          if (!fault) break;
        }
        if (fault) add("arrows", fault);
      }
      return true;
    };

    // the homepage: header, menus, search
    if (await open("/")) {
      await step("header icons", async () => {
        const icons = await run("headerIcons");
        await blank("header button", icons.filter((i) => i.seen || i.name === "shopify-account"), "icons");
        walkEngine.icons ??= new Map();
        walkEngine.icons.set(id, icons.filter((i) => i.seen).length);
        const chrome = walkEngine.icons.get("chrome");
        if (chrome !== undefined && icons.filter((i) => i.seen).length < chrome) add("icons", `${icons.filter((i) => i.seen).length} header icons show, ${chrome} in Chrome`, await picture("icons"));
      });
      if (!old) {
        await step("header at every width", async () => {
          const r = [];
          for (const width of HEADER_WIDTHS) { await p.setViewportSize({ width, height: 900 }); await wait(p, 500); r.push({ width, ...(await run("headerLook")) }); }
          for (const c of headerChanges(r)) add("header", c);
        });
        for (const width of MENU_WIDTHS) await step(`menus at ${width}px`, async () => {
          await p.setViewportSize({ width, height: 900 });
          await wait(p, 600);
          await run("pauseAll");
          for (const item of await run("menuItems")) {
            await p.mouse.move(2, 890); await wait(p, 450);
            const before = await png();
            await run("menuItems");
            await p.mouse.move(item.box[0] + item.box[2] / 2, item.box[1] + item.box[3] / 2, { steps: 3 });
            await wait(p, 650);
            const boxes = await run("newLinks");
            if (boxes.length < 2) continue;
            if (looseText(before, await png(), boxes)) add("menu", `the "${item.name}" menu opens as loose text on the page at ${width}px, with nothing behind it`, await picture(`menu-${width}`));
          }
          await p.mouse.move(2, 890);
        });
        await p.setViewportSize({ width: 1440, height: 900 });
        const scope = "dialog[open], predictive-search-component, predictive-search, [id*='predictive-search']";
        const search = async () => { // opens the header search and puts the cursor in it
          const opener = p.locator('header button[aria-label*="search" i], header [class*="search"] button, header a[href*="/search"], header summary[aria-label*="search" i], header details:has(input[type="search"], input[name="q"]) > summary').locator("visible=true").first();
          if (!(await opener.count())) return false;
          await opener.click({ timeout: 5000 });
          await wait(p, 900);
          if (!(await p.evaluate(() => document.activeElement?.matches("input")))) await p.locator('input[type="search"], input[name="q"]').locator("visible=true").first().click({ timeout: 4000 });
          return true;
        };
        const opened = await step("search", async () => {
          if (!(await search())) { note(`${label}: no search button found in the header, so search was not used`); return false; }
          await p.keyboard.type("a", { delay: 60 });
          await wait(p, 4000);
          const empty = await run("emptyCards", scope);
          if (!empty) { note(`${label}: typing in the search showed no results panel, so its results were not checked`); return false; }
          if (empty.length) add("search", `${empty.length} search results are empty boxes with a line of text ("${empty.slice(0, 2).join('", "')}")`, await picture("search"));
          await arrows(scope);
          return true;
        });
        // a slow connection: every script asked for once the page is up arrives late, and the arrow is clicked the moment it shows
        if (opened) await step("search on a slow connection", async () => {
          if (!(await open("/"))) return;
          const script = /\.js(\?|$)/, late = async (route) => { await new Promise((ok) => setTimeout(ok, 1500)); await route.fallback().catch(() => {}); };
          await p.route(script, late);
          try {
            if (!(await search())) return;
            await p.keyboard.type("a", { delay: 60 });
            const from = new URL(p.url()).pathname;
            let first = [];
            for (let i = 0; i < 80 && !first.length; i++) { await wait(p, 100); first = await run("arrows", scope); }
            if (!first.length) return;
            const a = await run("arrowAt", 0), was = await run("areaState");
            if (!a.hit) return; // said above
            await p.mouse.click(a.x, a.y);
            await wait(p, 2500);
            const now = new URL(p.url()).pathname;
            if (now !== from) add("arrows", `the search arrow "${first[0]}", clicked as soon as it shows on a slow connection, leaves for ${now}: give it type="button" and show it only once its script has loaded`);
            else if ((await run("areaState")) === was) add("arrows", `the search arrow "${first[0]}" does nothing when clicked as soon as it shows on a slow connection: show it only once its script has loaded`);
          } finally { await p.unroute(script, late); }
        });
      }
    }

    // the cart: drawer, payment buttons, field rows
    await step("cart", async () => {
      if (!(await open("/"))) return;
      const list = await p.evaluate(() => fetch("/products.json?limit=100").then((x) => (x.ok ? x.json() : null)).catch(() => null));
      const count = () => p.evaluate(() => fetch("/cart.js").then((x) => x.json()).then((c) => c.item_count).catch(() => 0));
      const candidates = cartCandidates(list?.products);
      if (!candidates.length) { note(`${label}: /products.json gave nothing to buy, so the cart drawer, its payment buttons and the cart page were not checked`); return; }
      let kept = false;
      for (const id of candidates) {
        await p.evaluate(async (v) => {
          await fetch("/cart/clear.js", { method: "POST" });
          await fetch("/cart/add.js", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ items: [{ id: v, quantity: 1 }] }) });
        }, id);
        if (!(await open("/"))) return;
        if (await count()) { kept = true; break; }
      }
      if (!kept) throw new Error("no product would stay in the cart");
      try {
        for (const width of old ? [1200] : DRAWER_WIDTHS) {
          await p.evaluate(() => sessionStorage.clear()); // a drawer remembered as open is open again on the next page
          if (!(await open("/", width))) return;
          const was = await run("pageWidth"), still = await run("edges");
          const opener = p.locator('header [data-testid*="cart"], header button[aria-label*="cart" i], header a[href$="/cart"], header [class*="cart"] button').locator("visible=true").first();
          if (!(await opener.count())) { note(`${label}: no cart button found in the header at ${width}px, so the cart drawer was not checked there`); continue; }
          if (id === "chrome" && (await run("scrollbar")) < 1) note(`${label}: no scrollbar takes up room at ${width}px, so whether the page moves sideways as it goes was not checked there`);
          await opener.click({ timeout: 5000 });
          await wait(p, 4500);
          if (new URL(p.url()).pathname.endsWith("/cart")) { note(`${label}: the cart icon opens the cart page, so there is no drawer to check`); break; }
          if (!(await count())) throw new Error("the cart emptied itself, so its drawer was not checked");
          if (!(await run("checkoutShows"))) { note(`${label}: the cart button opened nothing with a checkout button at ${width}px, so the cart drawer was not checked there`); continue; }
          const now = await run("pageWidth");
          const nudge = sideways(still, await run("edges"));
          if (Math.abs(now - was) > 20) add("drawer", `opening the cart squeezes the page from ${Math.round(was)}px to ${Math.round(now)}px wide in a ${width}px window`, await picture(`drawer-${width}`));
          else if (nudge) add("drawer", `opening the cart moves the page ${Math.round(nudge)}px sideways in a ${width}px window, because its scrollbar goes: hold the scrollbar's room open while the page is locked`);
          const pay = await run("payButtons"); await wait(p, 500);
          if (!pay.length) note(`${label}: no express checkout buttons in the cart drawer`);
          await blank("the cart drawer's express button", pay.length ? await run("payButtons") : [], "payment");
          for (const r of await run("rows")) { const bad = rowProblem(r.a, r.b); if (bad) add("rows", `"${r.button}" beside "${r.field}" in the cart drawer: ${bad}`, await picture("rows-drawer")); }
        }
        if (await open("/cart")) {
          await wait(p, 4000);
          if (!(await count())) throw new Error("the cart emptied itself, so the cart page was not checked");
          await run("payButtons"); await wait(p, 600);
          const pay = await run("payButtons");
          if (!pay.length) note(`${label}: no express checkout buttons on the cart page`);
          await blank("the cart page's express button", pay, "payment");
          for (const r of await run("rows")) { const bad = rowProblem(r.a, r.b); if (bad) add("rows", `"${r.button}" beside "${r.field}" on the cart page: ${bad}`, await picture("rows-cart")); }
        }
      } finally { await p.evaluate(() => fetch("/cart/clear.js", { method: "POST" })).catch(() => {}); }
    });

    // every page: what shows without opening anything, then its arrows, film and sort
    if (!old) for (const path of pages) {
      if (/FILL-IN/.test(path)) { miss.push({ path, engine: label, reason: "fill in a real URL in design/seo-pages.json" }); console.log(`NOT CHECKED ${path}: fill in a real URL in design/seo-pages.json`); continue; }
      const had = find.length;
      if (!(await open(path))) continue;
      await step("dropdowns", async () => { for (const s of await run("selects")) add("selects", `the "${s}" dropdown is styled but keeps the browser's own control: set appearance: none and draw its arrow`); });
      await step("hover underlines", async () => { for (const u of await run("underlines")) add("underline", `"${u.text}" is a flex or grid link, so Safari 17 and older draw no underline on hover: put it on the text inside too (${u.selector})`); });
      await step("field rows", async () => { for (const r of await run("rows")) { const bad = rowProblem(r.a, r.b); if (bad) add("rows", `"${r.button}" beside "${r.field}": ${bad}`); } });
      if ((await step("arrows", () => arrows(null))) !== true && !(await open(path))) continue;
      if (id === "webkit") await step("video", async () => {
        const film = await run("poster");
        if (!film) return;
        await wait(p, 4000);
        const before = await run("players"), b = await run("posterBox", film.name);
        if (!b) return;
        await p.mouse.click(b[0] + b[2] / 2, b[1] + b[3] / 2);
        await wait(p, 1500);
        if ((await run("players")) > before) add("video", `"${film.name}" makes its player only on the click, so Safari asks for a second click to play it: build the player as it comes into view`);
      });
      await step("sort", async () => {
        if (!/^\/collections\//.test(path)) return;
        await p.evaluate(() => { window.__same = true; });
        const by = await run("sort").catch((e) => { if (/destroyed|navigat/i.test(e.message)) return "sort"; throw e; });
        if (!by) return;
        await wait(p, 4000);
        const after = await p.evaluate(() => ({ same: window.__same === true, worst: window.__sort?.worst || 0 }));
        if (!after.same) add("sort", "a new sort reloads the whole page, so the products flash away and the page jumps: swap the grid in place");
        else if (after.worst > 40) add("sort", `a new sort throws the page ${Math.round(after.worst)}px up or down`);
        for (const width of [375, 320]) {
          await p.setViewportSize({ width, height: 740 });
          await wait(p, 500);
          const cut = await run("cutLabels");
          if (cut.length) { add("labels", `the words on "${cut.join('", "')}" are cut off at ${width}px once the sort is changed`, await picture(`labels-${width}`)); break; }
        }
        await p.setViewportSize({ width: 375, height: 740 });
        await run("sortReach", true);
        await wait(p, 500);
        const lost = await run("sortReach", false);
        if (lost.length) add("sort", `the open sort list is cut off on a phone: "${lost.join('", "')}" cannot be tapped (a section with content-visibility or overflow clips it)`, await picture("sort-list"));
        await p.setViewportSize({ width: 1440, height: 900 });
      });
      console.log(find.length > had ? `FAIL ${path} in ${label}: ${find.length - had} finding(s)` : `ok   ${path} in ${label}`);
    }
  } finally { await browser.close().catch(() => {}); }
  for (const [k, e] of errors) if (unanswered.has(e.page)) { errors.delete(k); note(`${label}: "${e.text}" on ${e.page} was not counted: the store turned a request away on that page. Run it again`); }
  return errors;
}

async function main() {
  const RAW = process.env.PREVIEW_URL || process.argv.find((a) => a.startsWith("http"));
  if (!RAW) { console.log("Nothing checked. Give it the preview URL:\n  PREVIEW_URL='https://<domain>/?preview_theme_id=<id>' npm run use"); process.exit(1); }
  let PNG;
  try { await import("playwright"); ({ PNG } = await import("pngjs").then((m) => (m.PNG ? m : m.default))); }
  catch { console.log("NOT CHECKED: run npm i -D playwright@1.64.0 pngjs"); process.exit(1); }
  const cfgFile = join(ROOT, "design", "use.json");
  let engines, allow;
  try { engines = enginesToRun(process.env.USE_ENGINES); allow = existsSync(cfgFile) ? JSON.parse(readFileSync(cfgFile, "utf8")).allow || [] : []; applyAllow([], allow); }
  catch (e) { console.log(e.message); process.exit(1); }
  mkdirSync(OUT, { recursive: true });
  const listed = pageList("USE_PAGES", { states: false });
  const notes = [], note = (t) => { if (!notes.includes(t)) notes.push(t); };
  let pages = listed;
  if (!process.env.USE_PAGES && existsSync(join(ROOT, "templates"))) {
    let templates = null;
    try { templates = JSON.parse(readFileSync(CATALOGUE_FILE, "utf8")).templates || null; } catch {}
    const extra = templatePages(readdirSync(join(ROOT, "templates")), templates, listed);
    pages = [...listed, ...extra.pages]; extra.notes.forEach(note);
  }
  const find = [], miss = [], errors = {};
  for (const id of engines) {
    try { errors[id] = await walkEngine(id, { base: new URL(RAW), pages, find, miss, note, PNG }); }
    catch (e) { miss.push({ path: "every page", engine: ENGINES[id], reason: e.message.split("\n")[0] }); console.log(`NOT CHECKED in ${ENGINES[id]}: ${e.message.split("\n")[0]}`); }
  }
  for (const e of safariOnly(errors.webkit, errors.chrome)) find.push({ check: "errors", text: `a script stops in Safari with "${e.text}"${/\.m?js:/.test(e.place) ? ` (${e.place})` : ""}`, page: e.page, engine: ENGINES.webkit });
  if (errors.webkit?.size && !errors.chrome) note("script errors in Safari were not compared: Chrome did not run");
  const { fails, accepted } = applyAllow(find, allow);
  const lines = merged(fails);
  const md = ["# Using the Site", "", `Preview: ${RAW}`, `Run: ${new Date().toISOString()}`, ""];
  console.log("");
  for (const c of CHECKS) for (const l of lines.filter((x) => x.check === c)) {
    const on = `${l.on.slice(0, 3).join("; ")}${l.on.length > 3 ? ` and ${l.on.length - 3} more` : ""}`;
    console.log(`FAIL ${c}: ${l.text}\n     on ${on}${l.shots.length ? `\n     look: ${l.shots[0]}` : ""}`);
    md.push(`- FAIL ${c}: ${l.text} (${l.on.join("; ")})${l.shots.length ? ` ${l.shots[0]}` : ""}`);
  }
  for (const a of merged(accepted)) { console.log(`accepted (design/use.json) ${a.check}: ${a.text}`); md.push(`- Accepted ${a.check}: ${a.text}`); }
  for (const n of notes) { console.log(`note: ${n}`); md.push(`- Note: ${n}`); }
  for (const m of miss) md.push(`- NOT CHECKED ${m.path} in ${m.engine}: ${m.reason}`);
  writeFileSync(join(OUT, "report.md"), md.join("\n") + "\n");
  console.log(`\n${lines.length} FAIL, ${miss.length} not checked, on ${pages.length} pages in ${engines.map((e) => ENGINES[e]).join(", ")}. Full report: parity/use/report.md`);
  if (loginOnly(miss, { failed: lines.length, checked: pages.length * engines.length - miss.length })) { console.log(loginOnlyLine("using the site", miss)); process.exit(LOGIN_ONLY_EXIT); }
  process.exit(lines.length || miss.length ? 1 : 0);
}

if (isMain(import.meta.url)) main();
