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
// So nobody has to pass the file around, the signature can live in 1Password instead: a Secure Note
// whose notes are those two lines, and a committed .crawler-signature.1password holding its op://
// reference (op://<vault>/<item>/notesPlain). The reference is not a secret, so it is committed. When
// .crawler-signature is missing or has run out, the walks read the note with the 1Password CLI (op),
// which asks the person to unlock 1Password once, and keep the copy in .crawler-signature for the
// next run. Whoever makes the next signature only updates the note.
//
// scripts/qa/pace.mjs sends it with every request a walk makes to the domain in package.json's deploy
// script, and to nothing else on the page (a redirect off the store may carry it on, where it opens
// nothing). The speed walk goes without: Lighthouse can only send a header to every host on the page.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { execCli, haveCli } from "../platform.mjs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
export const SIGNATURE_FILE = ".crawler-signature";
export const REFERENCE_FILE = ".crawler-signature.1password";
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

/** The op:// reference in .crawler-signature.1password, or "" for none. */
export function signatureReference(root = ROOT) {
  return read(join(root, REFERENCE_FILE)).split(/\r?\n/).map((l) => l.trim()).find((l) => l.startsWith("op://")) || "";
}

/** The note's text from 1Password, or { problem }. Never throws. */
export function readFrom1Password(ref) {
  if (!haveCli("op")) return { problem: `the 1Password CLI (op) is not installed, so the signature in ${ref} could not be read: install it (https://developer.1password.com/docs/cli/get-started) and turn on "Integrate with 1Password CLI" in the 1Password app` };
  try {
    return { text: String(execCli("op", ["read", ref], { encoding: "utf8", timeout: 120000, stdio: ["ignore", "pipe", "pipe"] })) };
  } catch (e) {
    const why = String(e.stderr || e.message || e).trim().split(/\r?\n/).pop();
    return { problem: `1Password did not give the crawler access signature at ${ref} (${why}): unlock 1Password, and check you can open that vault` };
  }
}

/**
 * The file's signature while it is good; otherwise the one in 1Password, kept in the file for next time.
 * The file's own problem stands when 1Password has nothing better.
 */
export function currentSignature(root = ROOT, now = Date.now(), fromVault = readFrom1Password) {
  const file = join(root, SIGNATURE_FILE);
  const local = parseSignature(read(file), now);
  if (local && !local.problem) return local;
  const ref = signatureReference(root);
  if (!ref) return local;
  const got = fromVault(ref);
  if (got.problem) return local?.problem ? { problem: `${local.problem}; and ${got.problem}` } : { problem: got.problem };
  const vault = parseSignature(got.text, now);
  if (!vault) return local || { problem: `the 1Password note at ${ref} is empty: ${HOW.replace(` and put it in ${SIGNATURE_FILE}`, "")} and paste its two lines into that note` };
  if (vault.problem) return { problem: `${vault.problem} (the copy in 1Password at ${ref}; update that note)` };
  try { writeFileSync(file, got.text.trim() + "\n", { mode: 0o600 }); } catch {}
  return vault;
}

/** { host, headers, expires }, { problem }, or null when the store has no signature. */
export function loadSignature(root = ROOT, now = Date.now(), fromVault = readFrom1Password) {
  const s = currentSignature(root, now, fromVault);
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
