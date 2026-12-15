import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { beforeEach, describe, expect, it } from "vitest";
import { acquireLock } from "./lock.ts";
import { identifyProcess } from "./process.ts";
import { type ProjectPaths, projectPaths } from "./project.ts";

const staleLock = JSON.stringify({ pid: 999999, startedAt: "never" });

let paths: ProjectPaths;
beforeEach(() => {
  paths = projectPaths(mkdtempSync(join(tmpdir(), "wxt-me-lock-")));
  mkdirSync(paths.dir, { recursive: true });
});

describe("acquireLock", () => {
  it("rejects a second holder and frees on release", async () => {
    const { release } = await acquireLock(paths);
    await expect(acquireLock(paths)).rejects.toThrow(/Another wxt-me process/);
    release();
    (await acquireLock(paths)).release();
    expect(readdirSync(paths.dir)).toEqual([]);
  });

  it("takes over a stale lock", async () => {
    writeFileSync(paths.lock, staleLock);
    (await acquireLock(paths)).release();
  });

  it("waits for a recovery to finish", async () => {
    const { release } = await acquireLock(paths, { recovery: true });
    let waits = 0;
    const next = acquireLock(paths, { onWaitForRecovery: () => waits++ });
    await new Promise((resolve) => setTimeout(resolve, 700));
    expect(waits).toBe(1);
    release();
    (await next).release();
  });

  it("waits while the guard of a dead owner is running, but lets its recovery in", async () => {
    const guard = spawn("sleep", ["30"]);
    const lock = { pid: 999999, startedAt: "never", guard: identifyProcess(guard.pid!) };
    try {
      writeFileSync(paths.lock, JSON.stringify(lock));
      let waits = 0;
      const next = acquireLock(paths, { onWaitForRecovery: () => waits++ });
      await new Promise((resolve) => setTimeout(resolve, 500));
      expect(waits).toBe(1);
      const recovery = await acquireLock(paths, { recovery: true });
      recovery.release();
      (await next).release();
    } finally {
      guard.kill("SIGKILL");
    }
  });

  it("takes over after the guard of a dead owner is gone", async () => {
    writeFileSync(paths.lock, JSON.stringify({ ...JSON.parse(staleLock), guard: JSON.parse(staleLock) }));
    (await acquireLock(paths)).release();
  });

  it("keeps the takeover of a running process however old it is, and drops one left by a dead process", async () => {
    const takeover = `${paths.lock}.takeover`;
    writeFileSync(paths.lock, staleLock);
    writeFileSync(takeover, JSON.stringify(identifyProcess(process.pid)));
    utimesSync(takeover, 0, 0);
    let acquired = false;
    const next = acquireLock(paths).then((lock) => {
      acquired = true;
      return lock;
    });
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(acquired).toBe(false);
    writeFileSync(takeover, staleLock);
    (await next).release();
    expect(readdirSync(paths.dir)).toEqual([]);
  });

  it("does not remove a lock owned by another process on release", async () => {
    const { release } = await acquireLock(paths);
    writeFileSync(paths.lock, staleLock);
    release();
    expect(existsSync(paths.lock)).toBe(true);
  });

  it("lets only one of several processes take over a stale lock", async () => {
    writeFileSync(paths.lock, staleLock);
    const script = `
      import { acquireLock } from ${JSON.stringify(pathToFileURL(join(import.meta.dirname, "lock.ts")).href)};
      await new Promise((resolve) => setTimeout(resolve, ${Date.now() + 1000} - Date.now()));
      try {
        await acquireLock({ lock: ${JSON.stringify(paths.lock)} });
        console.log("acquired");
        setTimeout(() => {}, 3000);
      } catch {
        console.log("rejected");
      }`;
    const results = await Promise.all(
      Array.from({ length: 8 }, async () => {
        const child = spawn(process.execPath, ["--experimental-strip-types", "--input-type=module", "-e", script]);
        let output = "";
        child.stdout.on("data", (chunk) => {
          output += chunk;
        });
        await new Promise((resolve) => child.on("close", resolve));
        return output.trim();
      }),
    );
    expect(results.filter((result) => result === "acquired")).toHaveLength(1);
    expect(results.filter((result) => result === "rejected")).toHaveLength(7);
  }, 20_000);
});
