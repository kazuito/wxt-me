import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { acquireLock } from "./lock.ts";
import { projectPaths } from "./project.ts";

describe("acquireLock", () => {
  it("rejects a second holder and frees on release", () => {
    const paths = projectPaths(mkdtempSync(join(tmpdir(), "wxt-me-lock-")));
    mkdirSync(paths.dir, { recursive: true });
    const release = acquireLock(paths);
    expect(() => acquireLock(paths)).toThrow(/Another wxt-me process/);
    release();
    acquireLock(paths)();
  });

  it("takes over a stale lock", () => {
    const paths = projectPaths(mkdtempSync(join(tmpdir(), "wxt-me-lock-")));
    mkdirSync(paths.dir, { recursive: true });
    writeFileSync(paths.lock, JSON.stringify({ pid: 999999, startedAt: "never" }));
    acquireLock(paths)();
  });
});
