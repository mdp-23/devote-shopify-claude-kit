// The store's own testing signature: read from .crawler-signature, sent to the store's domain only.
// The two browser tests need playwright and puppeteer-core, which the kit's own checkout does not have:
//   USE_WALK_MODULES=<a brand repo>/node_modules node --test tests/crawler-signature.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadSignature, parseSignature, signPage, signatureFor, signedHost } from "../scripts/qa/crawler-signature.mjs";

const now = Date.UTC(2026, 11, 15), soon = now / 1000 + 86400;
const FILE = `Signature-Input: sig1=("@authority" "signature-agent");keyid="k";expires=${soon}\nSignature: sig1=:abc=:\nSignature-Agent: "https://shopify.com"\n`;
const PKG = JSON.stringify({ scripts: { deploy: "node scripts/deploy.mjs --store example.myshopify.com --theme 1 --domain www.acme.com.au" } });

test("the two values from the admin become the three headers Shopify asks for", () => {
  const s = parseSignature(FILE, now);
  assert.deepEqual(s.headers, { "signature-input": `sig1=("@authority" "signature-agent");keyid="k";expires=${soon}`, signature: "sig1=:abc=:", "signature-agent": '"https://shopify.com"' });
  assert.equal(parseSignature("", now), null);
  assert.match(parseSignature("sig1=:abc=:", now).problem, /needs a "Signature-Input/);
});

test("a signature past its date is not sent, and the reason says what to do", () => {
  const s = parseSignature(FILE, now + 2 * 86400000);
  assert.equal(s.headers, undefined);
  assert.match(s.problem, /ran out on 2026-12-16: make a crawler access signature/);
  assert.deepEqual(signatureFor("https://www.acme.com.au/", s), {});
});

test("only the store's own domain over https gets it", () => {
  const root = mkdtempSync(join(tmpdir(), "sig-"));
  assert.equal(loadSignature(root, now), null);
  writeFileSync(join(root, ".crawler-signature"), FILE);
  assert.match(loadSignature(root, now).problem, /no --domain/);
  writeFileSync(join(root, "package.json"), PKG);
  const s = loadSignature(root, now);
  assert.equal(signedHost(PKG), "www.acme.com.au");
  assert.equal(signatureFor("https://www.acme.com.au/cart.js", s).signature, "sig1=:abc=:");
  for (const u of ["https://cdn.example.com/a.js", "https://www.acme.com.au.example.com/", "http://www.acme.com.au/", "https://example.myshopify.com/", "nonsense"]) assert.deepEqual(signatureFor(u, s), {}, u);
});

const MODULES = process.env.USE_WALK_MODULES;
const skip = MODULES ? false : "set USE_WALK_MODULES to a brand repo's node_modules";

// A pretend store that turns away anything unsigned, and another host that must never see the signature.
async function shop(t) {
  const seen = { store: [], other: [] };
  const serve = (list, html) => createServer((q, s) => {
    list.push({ url: q.url, signed: q.headers.signature === "sig1=:abc=:", cookie: q.headers.cookie || "" });
    s.writeHead(list === seen.store && !q.headers.signature ? 429 : 200, { "content-type": "text/html", "access-control-allow-origin": "*", "set-cookie": "a=1" });
    s.end(q.url === "/" ? html() : "ok");
  });
  const listen = (srv) => new Promise((ok) => srv.listen(0, "127.0.0.1", () => ok(srv.address().port)));
  const other = serve(seen.other, () => ""), otherPort = await listen(other);
  const store = serve(seen.store, () => `<title>Shop</title><script>fetch("/cart.js").then(()=>fetch("http://localhost:${otherPort}/pixel")).then(()=>{document.title="done"})</script>`);
  const port = await listen(store);
  t.after(() => { store.close(); other.close(); });
  return { seen, url: `http://127.0.0.1:${port}/`, sig: { headers: parseSignature(FILE, now).headers, host: `127.0.0.1:${port}`, insecure: true } };
}
async function visit(page, { seen, url, sig }, what) {
  await signPage(page, sig); await signPage(page, sig);
  const res = await page.goto(url);
  assert.equal(res.status(), 200, what);
  await page.waitForFunction(() => document.title === "done", undefined, { timeout: 8000 });
  assert.ok(seen.store.some((r) => r.url === "/cart.js" && r.signed && /a=1/.test(r.cookie)), `${what}: a request the page makes is signed and keeps its cookies`);
  assert.ok(seen.store.every((r) => r.signed), `${what}: every request to the store is signed`);
  assert.ok(seen.other.length && seen.other.every((r) => !r.signed), `${what}: no other host sees it`);
}

test("a Playwright page signs its requests to the store, and the walk's own routes still run", { skip }, async (t) => {
  const pw = createRequire(join(MODULES, "x.js"))("playwright");
  for (const [name, type, opts] of [["Chrome", pw.chromium, { channel: "chrome" }], ["WebKit", pw.webkit, {}]]) {
    const s = await shop(t), b = await type.launch(opts);
    t.after(() => b.close());
    const p = await b.newPage(); let own = 0;
    await p.route(/cart\.js/, (r) => { own++; return r.fallback(); });
    await visit(p, s, name);
    assert.equal(own, 1);
  }
});

test("a puppeteer page signs its requests, with and without the walk's own interception", { skip }, async (t) => {
  const req = createRequire(join(MODULES, "x.js"));
  const puppeteer = req("puppeteer-core"), { Launcher } = await import(req.resolve("chrome-launcher"));
  const b = await puppeteer.launch({ executablePath: Launcher.getInstallations()[0], headless: true });
  t.after(() => b.close());
  for (const own of [false, true]) {
    const s = await shop(t), p = await b.newPage();
    if (own) { await p.setRequestInterception(true); p.on("request", (r) => r.continue()); }
    await visit(p, s, `puppeteer${own ? " with interception" : ""}`);
  }
});

test("with no file, the signature comes from the store's 1Password note, found by name, and is kept for next time", () => {
  const root = mkdtempSync(join(tmpdir(), "sig-op-"));
  const asked = [];
  const vault = (answer) => (title) => (asked.push(title), answer);
  // no --domain: 1Password is never asked
  assert.equal(loadSignature(root, now, vault({ text: FILE })), null);
  assert.deepEqual(asked, []);
  writeFileSync(join(root, "package.json"), PKG);
  const s = loadSignature(root, now, vault({ text: FILE }));
  assert.equal(s.headers.signature, "sig1=:abc=:");
  assert.equal(s.host, "www.acme.com.au");
  assert.deepEqual(asked, ["Shopify crawler signature (www.acme.com.au)"]);
  assert.match(readFileSync(join(root, ".crawler-signature"), "utf8"), /^Signature-Input: /);
  // the kept copy is used without asking again
  assert.equal(loadSignature(root, now, vault({ problem: "should not be asked" })).headers.signature, "sig1=:abc=:");
  assert.equal(asked.length, 1);
});

test("a store with no note goes unsigned and is not asked about again for 6 hours", () => {
  const root = mkdtempSync(join(tmpdir(), "sig-op-"));
  writeFileSync(join(root, "package.json"), PKG);
  let asks = 0;
  const none = () => (asks++, { problem: 'isn\'t an item', missing: true });
  assert.equal(loadSignature(root, now, none), null);
  assert.equal(loadSignature(root, now, none), null);
  assert.equal(asks, 1);
  // no op at all is the same: the walks carry on unsigned
  const root2 = mkdtempSync(join(tmpdir(), "sig-op-"));
  writeFileSync(join(root2, "package.json"), PKG);
  assert.equal(loadSignature(root2, now, () => ({ problem: "the 1Password CLI (op) is not installed", missing: true })), null);
});

test("a copy that ran out is replaced from 1Password; when the note ran out too, the reason says to update it", () => {
  const fresh = () => { const r = mkdtempSync(join(tmpdir(), "sig-op-")); writeFileSync(join(r, "package.json"), PKG); return r; };
  const old = FILE.replace(String(soon), String(now / 1000 - 86400));
  let root = fresh();
  writeFileSync(join(root, ".crawler-signature"), old);
  assert.equal(loadSignature(root, now, () => ({ text: FILE })).headers.signature, "sig1=:abc=:");
  root = fresh();
  writeFileSync(join(root, ".crawler-signature"), old);
  assert.match(loadSignature(root, now, () => ({ text: old })).problem, /ran out on .*"Shopify crawler signature \(www\.acme\.com\.au\)": update that note/);
  root = fresh();
  writeFileSync(join(root, ".crawler-signature"), old);
  assert.match(loadSignature(root, now, () => ({ problem: "1Password is locked" })).problem, /ran out on .*1Password is locked/);
  root = fresh();
  writeFileSync(join(root, ".crawler-signature"), old);
  assert.match(loadSignature(root, now, () => ({ problem: "isn't an item", missing: true })).problem, /ran out on/);
});
