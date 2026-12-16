import { linkSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { identifyProcess, isProcessRunning, type ProcessId } from "./process.ts";
import type { ProjectPaths } from "./project.ts";

export const RECOVERY_WAIT_MESSAGE = "Finishing the recovery of the previous dev session (log: .wxt-me/recover.log)…";

export class LockHeldError extends Error {
  constructor(pid: number) {
    super(
      `Another wxt-me process (pid ${pid}) is running for this project. Wait for it to finish, or press Ctrl+C there if it is wxt-me dev, then try again.`,
    );
  }
}

interface LockInfo extends ProcessId {
  recovery?: boolean;
  guard?: ProcessId;
}

export interface Lock {
  attachGuard(pid: number): void;
  release(): void;
}

export interface LockOptions {
  recovery?: boolean;
  onWaitForRecovery?: () => void;
}

function readOwner(path: string): LockInfo | "missing" | "invalid" {
  try {
    return JSON.parse(readFileSync(path, "utf8")) as LockInfo;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "ENOENT" ? "missing" : "invalid";
  }
}

function isAlive(owner: ReturnType<typeof readOwner>): owner is LockInfo {
  return typeof owner === "object" && owner !== null && isProcessRunning(owner);
}

function awaitsRecovery(owner: ReturnType<typeof readOwner>): boolean {
  return typeof owner === "object" && Boolean(owner?.guard && isProcessRunning(owner.guard));
}

export type LockStatus = { kind: "free" | "stale" | "recovering" } | { kind: "running"; pid: number };

export function lockStatus(paths: ProjectPaths): LockStatus {
  const owner = readOwner(paths.lock);
  if (owner === "missing") return { kind: "free" };
  if (isAlive(owner)) return owner.recovery ? { kind: "recovering" } : { kind: "running", pid: owner.pid };
  return { kind: awaitsRecovery(owner) ? "recovering" : "stale" };
}

function tryCreate(path: string, info: LockInfo): boolean {
  const tmp = `${path}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(info));
  try {
    linkSync(tmp, path);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    return false;
  } finally {
    rmSync(tmp, { force: true });
  }
}

export function removeStaleLock(path: string, self: LockInfo): boolean {
  const takeover = `${path}.takeover`;
  if (!tryCreate(takeover, self)) {
    const holder = readOwner(takeover);
    if (holder !== "missing" && !isAlive(holder)) rmSync(takeover, { force: true });
    return false;
  }
  try {
    const owner = readOwner(path);
    if (owner === "missing" || isAlive(owner) || (!self.recovery && awaitsRecovery(owner))) return false;
    rmSync(path, { force: true });
    return true;
  } finally {
    rmSync(takeover, { force: true });
  }
}

export async function acquireLock(paths: ProjectPaths, options: LockOptions = {}): Promise<Lock> {
  const self: LockInfo = identifyProcess(process.pid) ?? { pid: process.pid, startedAt: "" };
  if (options.recovery) self.recovery = true;
  let waiting = false;
  while (!tryCreate(paths.lock, self)) {
    const owner = readOwner(paths.lock);
    if (isAlive(owner) && (!owner.recovery || options.recovery)) {
      throw new LockHeldError(owner.pid);
    }
    if (isAlive(owner) || (!options.recovery && awaitsRecovery(owner))) {
      if (!waiting) options.onWaitForRecovery?.();
      waiting = true;
      await new Promise((resolve) => setTimeout(resolve, 300));
    } else if (!removeStaleLock(paths.lock, self)) {
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
  }
  let released = false;
  return {
    attachGuard(pid) {
      const tmp = `${paths.lock}.${process.pid}.tmp`;
      writeFileSync(tmp, JSON.stringify({ ...self, guard: identifyProcess(pid) }));
      renameSync(tmp, paths.lock);
    },
    release() {
      if (released) return;
      released = true;
      const owner = readOwner(paths.lock);
      if (typeof owner === "object" && owner?.pid === self.pid) rmSync(paths.lock, { force: true });
    },
  };
}
