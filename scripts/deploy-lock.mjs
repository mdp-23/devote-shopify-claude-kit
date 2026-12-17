// One deploy or release at a time, per repo: the lock folder .deploy.lock that deploy.mjs and
// release.mjs both take.
//
// The folder says which process holds it. A run that is killed outright (a time limit, a closed
// terminal, a restart) never gets to remove its lock, and every later deploy then waited 15 minutes
// and stopped, with nothing running (Dec 2026). A lock whose process has ended on this computer is
// cleared here. A lock that names no process, or another computer's, is never cleared: it cannot be
// told apart from a live one.
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { hostname } from "node:os";
import { join } from "node:path";
import { sleepSync } from "./platform.mjs";

/** Whether a process is running here. No permission to signal it still means it is running. */
export function alive(pid) {
  try { process.kill(pid, 0); return true; } catch (e) { return e.code !== "ESRCH"; }
}

/** Who holds the lock: { pid, host }, or null when it does not say. */
export function lockOwner(lock) {
  try {
    const o = JSON.parse(readFileSync(join(lock, "owner.json"), "utf8"));
    return Number.isInteger(o?.pid) && o.pid > 0 && typeof o.host === "string" ? { pid: o.pid, host: o.host } : null;
  } catch { return null; }
}

export const leftBehind = (owner, { host = hostname(), running = alive } = {}) => !!owner && owner.host === host && !running(owner.pid);

/** Takes a left-behind lock away. The rename means only one of two waiting runs can do it. */
function clear(lock) {
  const aside = `${lock}.${process.pid}`;
  try { renameSync(lock, aside); } catch { return false; }
  // another run cleared it and took its own lock between the look and the rename: give that one back
  if (!leftBehind(lockOwner(aside))) { try { renameSync(aside, lock); } catch {} return false; }
  rmSync(aside, { recursive: true, force: true });
  return true;
}

/**
 * Waits for the lock and takes it. Returns the function that gives it back, or null when it was
 * still held after `limit` seconds.
 */
export function takeLock(lock, { waiting, limit = 900, log = console.log, sleep = sleepSync } = {}) {
  for (let waited = 0; ; waited += 2) {
    try {
      mkdirSync(lock);
      writeFileSync(join(lock, "owner.json"), JSON.stringify({ pid: process.pid, host: hostname() }));
      return () => { try { rmSync(lock, { recursive: true, force: true }); } catch {} };
    } catch (e) {
      if (e.code !== "EEXIST") throw e;
    }
    const owner = lockOwner(lock);
    if (leftBehind(owner) && clear(lock)) { log(`Cleared the lock of an earlier run that was stopped before it finished (process ${owner.pid}).`); continue; }
    if (waited === 0) log(waiting);
    if (waited > limit) { log(`Still locked after ${Math.round(limit / 60)} minutes. If no deploy or release is running, remove ${lock}.`); return null; }
    sleep(2000);
  }
}
