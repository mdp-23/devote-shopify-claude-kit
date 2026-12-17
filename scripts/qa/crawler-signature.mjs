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
// scripts/qa/pace.mjs sends it with every request a walk makes to the domain in package.json's deploy
// script, and to nothing else on the page (a redirect off the store may carry it on, where it opens
// nothing). The speed walk goes without: Lighthouse can only send a header to every host on the page.
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
export const SIGNATURE_FILE = ".crawler-signature";
export const HOW = `make a crawler access signature for this store (Shopify admin, Online Store > Preferences > Crawler access) and put it in ${SIGNATURE_FILE}`;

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

/** { host, headers, expires }, { problem }, or null when the store has no signature. */
export function loadSignature(root = ROOT, now = Date.now()) {
  const s = parseSignature(read(join(root, SIGNATURE_FILE)), now);
  if (!s || s.problem) return s;
  const host = signedHost(read(join(root, "package.json")));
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
