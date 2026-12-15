import { type ChildProcess, spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import type { InlineConfig } from "wxt";
import { log } from "./log.ts";
import { identifyProcess, type ProcessId } from "./process.ts";

export const RECOVERY_ENV = "WXTME_RECOVERY";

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

export interface GuardArgs {
  root: string;
  logPath: string;
  cli: ProcessId;
  buildArgs: string[];
}

export interface GuardMessage {
  childPid: number;
}

export interface Guard {
  pid: number | undefined;
  watch(child: WxtChild): void;
  release(): Promise<void>;
}

export function spawnGuard(options: Pick<GuardArgs, "root" | "logPath" | "buildArgs">): Guard {
  const args: GuardArgs = {
    ...options,
    cli: identifyProcess(process.pid) ?? { pid: process.pid, startedAt: "" },
  };
  const guard = spawn(
    process.execPath,
    [fileURLToPath(new URL("./guard.mjs", import.meta.url)), JSON.stringify(args)],
    { cwd: args.root, detached: true, stdio: ["ignore", "ignore", "ignore", "ipc"] },
  );
  const exited = new Promise<void>((resolve) => {
    guard.once("exit", () => resolve());
    guard.once("error", () => resolve());
  });
  let released = false;
  void exited.then(() => {
    if (!released) log.warn("The recovery process stopped; closing this terminal will leave the dev build in Chrome.");
  });
  guard.on("error", () => {});
  return {
    pid: guard.pid,
    watch(child) {
      if (!guard.connected || child.process.pid === undefined) return;
      const message: GuardMessage = { childPid: child.process.pid };
      guard.send(message, () => {});
    },
    async release() {
      released = true;
      guard.kill("SIGKILL");
      await exited;
    },
  };
}
