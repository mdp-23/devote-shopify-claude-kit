// The store's crawler access signature, so Shopify knows the walks are the store's own testing.
//
// Exists because Shopify's bot protection answers an automated browser with HTTP 429 and "Just a
// moment...", however slowly it goes. On one rebuild (15 Dec 2026) that stopped three full deploys in
// one afternoon, so QA could not finish without a person. The walks never try to pass that check.
// Shopify's own answer is a signature a person makes for their store's testing tools:
//   admin > Online Store > Preferences > Crawler access > Create signature
//   https://help.shopify.com/en/manual/promoting-marketing/seo/crawling-your-store
// It is for one domain and lasts up to 90 days. Put it in .crawler-signature in the repo root
// (gitignored; treat it like a password), the two values as the admin gives them:
//   Signature-Input: sig1=(...);expires=...
//   Signature: sig1=:...:
//
// So nobody has to pass the file around, the signature lives in 1Password: a Secure Note called
// "Shopify crawler signature (<domain>)" in the brand's vault, whose notes are those two lines. When
// .crawler-signature is missing or has run out, the walks look the note up by that name with the
// 1Password CLI (op) and keep the copy in .crawler-signature. Nothing goes in the repo, so it works in
// every copy of it on every computer. Whoever makes the next signature only updates the note. A store
// with no note is not asked about again for 6 hours (parity/.crawler-signature-checked), so a
// store without one does not ask for 1Password on every walk.
//
// scripts/qa/pace.mjs sends it with every request a walk makes to the domain in package.json's deploy
// script, and to nothing else on the page (a redirect off the store may carry it on, where it opens
// nothing). The speed walk goes without: Lighthouse can only send a header to every host on the page.
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { execCli, haveCli } from "../platform.mjs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
export const SIGNATURE_FILE = ".crawler-signature";
export const CHECKED_FILE = join("parity", ".crawler-signature-checked");
export const RECHECK_MS = 6 * 3600 * 1000;
export const noteTitle = (host) => `Shopify crawler signature (${host || "<domain>"})`;
export const HOW = `make a crawler access signature for this store (Shopify admin, Online Store > Preferences > Crawler access) and put its two lines in a 1Password Secure Note in the brand's vault called "${noteTitle()}" (or in ${SIGNATURE_FILE})`;

/** The headers in the file's text, or what is wrong with it. null for no text. */
export function parseSignature(text, now = Date.now()) {
  if (!text?.trim()) return null;
  const value = (name) => text.match(new RegExp(`^\\s*${name}\\s*:\\s*(.+?)\\s*$`, "im"))?.[1];
  const input = value("Signature-Input"), signature = value("Signature");
  if (!input || !signature) return { problem: `${SIGNATURE_FILE} needs a "Signature-Input: ..." line and a "Signature: ..." line` };
  const expires = Number(input.match(/;\s*expires=(\d+)/)?.[1] || 0) * 1000;
  if (expires && expires <= now) return { problem: `the crawler access signature ran out on ${new Date(expires).toISOString().slice(0, 10)}: ${HOW}` };
  return { headers: { "signature-input": input, signature, "signature-agent": '"https://shopify.com"' }, expires: expires || null };
}

/** The domain the signature belongs to: --domain in package.json's deploy script. */
export function signedHost(packageJson) {
  try { return (JSON.parse(packageJson).scripts?.deploy || "").match(/--domain[=\s]+['"]?([^\s'"]+)/)?.[1].replace(/^https?:\/\//, "").replace(/\/.*$/, "").toLowerCase() || ""; } catch { return ""; }
}

const read = (f) => (existsSync(f) ? readFileSync(f, "utf8") : "");

/** The note's text from 1Password, found by its title in any vault the person can open; or { problem }. Never throws. */
export function readFrom1Password(title) {
  if (!haveCli("op")) return { problem: "the 1Password CLI (op) is not installed", missing: true };
  try {
    const out = String(execCli("op", ["item", "get", title, "--fields", "label=notesPlain", "--format", "json"], { encoding: "utf8", timeout: 120000, stdio: ["ignore", "pipe", "pipe"] }));
    return { text: String(JSON.parse(out).value || "") };
  } catch (e) {
    const why = String(e.stderr || e.message || e).trim().split(/\r?\n/).pop();
    return { problem: `1Password did not give "${title}" (${why})`, missing: /isn't an item|no item|not found/i.test(why) };
  }
}

/**
 * The file's signature while it is good; otherwise the store's note in 1Password, kept in the file for
 * next time. The file's own problem stands when 1Password has nothing better.
 */
export function currentSignature(root = ROOT, now = Date.now(), fromVault = readFrom1Password, host = "") {
  const file = join(root, SIGNATURE_FILE);
  const local = parseSignature(read(file), now);
  if (local && !local.problem) return local;
  if (!host) return local;
  const checked = join(root, CHECKED_FILE);
  try { if (now - statSync(checked).mtimeMs < RECHECK_MS) return local; } catch {}
  const title = noteTitle(host);
  const got = fromVault(title);
  const note = got.problem ? null : parseSignature(got.text, now);
  if (!note || note.problem) {
    try { mkdirSync(dirname(checked), { recursive: true }); writeFileSync(checked, `${new Date(now).toISOString()} ${got.problem || note?.problem || "empty note"}\n`); } catch {}
    if (note?.problem) return { problem: `${note.problem} (the copy in 1Password, "${title}": update that note)` };
    if (local?.problem && !got.missing && got.problem) return { problem: `${local.problem}; and ${got.problem}` };
    return local;
  }
  try { writeFileSync(file, got.text.trim() + "\n", { mode: 0o600 }); } catch {}
  return note;
}

/** { host, headers, expires }, { problem }, or null when the store has no signature. */
export function loadSignature(root = ROOT, now = Date.now(), fromVault = readFrom1Password) {
  const host = signedHost(read(join(root, "package.json")));
  const s = currentSignature(root, now, fromVault, host);
  if (!s || s.problem) return s;
  return host ? { ...s, host } : { problem: `${SIGNATURE_FILE} is not used: package.json's deploy script has no --domain` };
}

/** The headers to add to a request for url: none unless it is https on the signature's own domain. */
export function signatureFor(url, sig) {
  if (!sig?.headers) return {};
  try { const u = new URL(url); return u.host === sig.host && (u.protocol === "https:" || sig.insecure) ? sig.headers : {}; } catch { return {}; }
}

const signed = new WeakSet();

/** Adds the signature to everything this page asks the store's domain for. Playwright or puppeteer. */
export async function signPage(page, sig) {
  if (!sig?.headers) return;
  const owner = typeof page.context === "function" ? page.context() : page; // playwright routes a whole context
  if (signed.has(owner)) return;
  signed.add(owner);
  if (owner !== page) {
    await owner.route((u) => u.host === sig.host, (route, req) => route.fallback({ headers: { ...req.headers(), ...signatureFor(req.url(), sig) } }));
    return;
  }
  const origin = `${sig.insecure ? "http" : "https"}://${sig.host}/*`;
  let cdp;
  try { cdp = await page.createCDPSession(); await cdp.send("Fetch.enable", { patterns: [{ urlPattern: origin }] }); }
  catch { signed.delete(owner); return; } // Firefox has no such session; it goes unsigned
  cdp.on("Fetch.requestPaused", ({ requestId, request }) => {
    const headers = Object.entries({ ...request.headers, ...signatureFor(request.url, sig) }).map(([name, value]) => ({ name, value: String(value) }));
    cdp.send("Fetch.continueRequest", { requestId, headers }).catch(() => {});
  });
}
