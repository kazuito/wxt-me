import { type ChildProcess, spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import type { InlineConfig } from "wxt";

export interface WxtChild {
  process: ChildProcess;
  exited: Promise<number | null>;
  stop(timeoutMs?: number): Promise<void>;
  kill(): void;
}

export function spawnWxt(
  root: string,
  mode: "dev" | "build",
  inline: InlineConfig,
  onMessage: (message: any) => void,
): WxtChild {
  const childPath = fileURLToPath(new URL("./child.mjs", import.meta.url));
  const child = spawn(process.execPath, [childPath, JSON.stringify({ mode, inline })], {
    cwd: root,
    detached: true,
    stdio: ["ignore", "inherit", "inherit", "ipc"],
    env: process.stdout.isTTY && !process.env.FORCE_COLOR ? { ...process.env, FORCE_COLOR: "1" } : process.env,
  });
  child.on("message", onMessage);
  const exited = new Promise<number | null>((resolve) => child.on("exit", (code) => resolve(code)));
  const kill = () => {
    if (child.exitCode !== null || child.pid === undefined) return;
    try {
      process.kill(-child.pid, "SIGKILL");
    } catch {}
  };
  return {
    process: child,
    exited,
    kill,
    async stop(timeoutMs = 10_000) {
      if (child.exitCode !== null) return;
      if (child.connected) child.send({ type: "stop" });
      const timer = setTimeout(kill, timeoutMs);
      await exited;
      clearTimeout(timer);
    },
  };
}
