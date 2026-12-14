import { execFileSync } from "node:child_process";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import type { ProjectPaths } from "./project.ts";

interface LockInfo {
  pid: number;
  startedAt: string;
}

function processStart(pid: number): string | undefined {
  try {
    return (
      execFileSync("ps", ["-o", "lstart=", "-p", String(pid)], {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
      }).trim() || undefined
    );
  } catch {
    return undefined;
  }
}

export function acquireLock(paths: ProjectPaths): () => void {
  const self: LockInfo = { pid: process.pid, startedAt: processStart(process.pid) ?? "" };
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      writeFileSync(paths.lock, JSON.stringify(self), { flag: "wx" });
      let released = false;
      return () => {
        if (released) return;
        released = true;
        rmSync(paths.lock, { force: true });
      };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      let owner: LockInfo | undefined;
      try {
        owner = JSON.parse(readFileSync(paths.lock, "utf8")) as LockInfo;
      } catch {}
      if (owner && processStart(owner.pid) === owner.startedAt && owner.startedAt) {
        throw new Error(`Another wxt-me process (pid ${owner.pid}) is running for this project.`);
      }
      rmSync(paths.lock, { force: true });
    }
  }
  throw new Error("Could not acquire project lock.");
}
