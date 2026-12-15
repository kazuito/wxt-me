import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { acquireLock, removeStaleLock } from "./lock.ts";
import { identifyProcess } from "./process.ts";
import { projectPaths } from "./project.ts";

const hooks = vi.hoisted(() => ({ onMissing: undefined as ((path: string) => void) | undefined }));

vi.mock("node:fs", async (importOriginal) => {
  const fs = await importOriginal<typeof import("node:fs")>();
  return {
    ...fs,
    readFileSync: (path: string, encoding: "utf8") => {
      try {
        return fs.readFileSync(path, encoding);
      } catch (error) {
        hooks.onMissing?.(path);
        throw error;
      }
    },
  };
});

it("keeps a lock created right after the stale one was found missing", async () => {
  const paths = projectPaths(mkdtempSync(join(tmpdir(), "wxt-me-lock-")));
  mkdirSync(paths.dir, { recursive: true });
  const owner = identifyProcess(process.pid)!;
  hooks.onMissing = (path) => {
    if (path === paths.lock) writeFileSync(path, JSON.stringify(owner));
  };
  removeStaleLock(paths.lock, owner);
  hooks.onMissing = undefined;
  await expect(acquireLock(paths)).rejects.toThrow(/Another wxt-me process/);
});
