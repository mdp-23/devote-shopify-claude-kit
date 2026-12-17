// The lock deploy and release share: a run that was killed must not block the next one, and a run
// that is still going must never lose its lock.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { hostname, tmpdir } from "node:os";
import { join } from "node:path";
import { leftBehind, lockOwner, takeLock } from "../scripts/deploy-lock.mjs";

const inTemp = (fn) => { const dir = mkdtempSync(join(tmpdir(), "lock-")); try { return fn(join(dir, ".deploy.lock"), dir); } finally { rmSync(dir, { recursive: true, force: true }); } };
const held = (lock, owner) => { mkdirSync(lock); if (owner) writeFileSync(join(lock, "owner.json"), JSON.stringify(owner)); };
const quick = (said = []) => ({ waiting: "waiting", limit: 4, log: (m) => said.push(m), sleep: () => {} });
const endedPid = () => spawnSync(process.execPath, ["-e", ""]).pid;

test("a free lock is taken, names its process, and is given back", () => inTemp((lock) => {
  const unlock = takeLock(lock, quick());
  assert.deepEqual(lockOwner(lock), { pid: process.pid, host: hostname() });
  unlock();
  assert.ok(!existsSync(lock));
}));

test("the lock of a run that was killed is cleared, and the log says so", () => inTemp((lock, dir) => {
  const said = [], pid = endedPid();
  held(lock, { pid, host: hostname() });
  const unlock = takeLock(lock, quick(said));
  assert.equal(lockOwner(lock).pid, process.pid);
  assert.match(said.join("\n"), new RegExp(`Cleared the lock.*process ${pid}`));
  assert.deepEqual(readdirSync(dir), [".deploy.lock"], "nothing is left beside the lock");
  unlock();
}));

test("a run that is still going keeps its lock", () => inTemp((lock) => {
  const other = spawn(process.execPath, ["-e", "setTimeout(() => {}, 60000)"], { stdio: "ignore" });
  try {
    const said = [];
    held(lock, { pid: other.pid, host: hostname() });
    assert.equal(takeLock(lock, quick(said)), null);
    assert.equal(lockOwner(lock).pid, other.pid);
    assert.match(said.at(-1), /Still locked/);
  } finally { other.kill(); }
}));

test("a lock that names no process, or another computer's, is left alone", () => {
  for (const owner of [null, { pid: endedPid(), host: "another-computer" }, { pid: "x", host: hostname() }]) inTemp((lock) => {
    held(lock, owner);
    assert.equal(takeLock(lock, quick()), null);
    assert.ok(existsSync(lock));
  });
  assert.equal(leftBehind(null), false);
});
