import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

export interface ProcessId {
  pid: number;
  startedAt: string;
}

export function parseProcStat(stat: string): { state: string; startedAt: string } {
  const fields = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
  return { state: fields[0]!, startedAt: fields[19]! };
}

function readProcess(pid: number): { state: string; startedAt: string } {
  if (process.platform === "linux") return parseProcStat(readFileSync(`/proc/${pid}/stat`, "utf8"));
  const output = execFileSync("ps", ["-o", "stat=", "-o", "lstart=", "-p", String(pid)], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
    env: { ...process.env, TZ: "UTC", LC_ALL: "C" },
  });
  const [, state, startedAt] = output.trim().match(/^(\S+)\s+(.+)$/)!;
  return { state: state!, startedAt: startedAt! };
}

export function processStart(pid: number): string | undefined {
  try {
    const { state, startedAt } = readProcess(pid);
    return state.startsWith("Z") ? undefined : startedAt;
  } catch {
    return undefined;
  }
}

export function identifyProcess(pid: number): ProcessId | undefined {
  const startedAt = processStart(pid);
  return startedAt ? { pid, startedAt } : undefined;
}

export function isProcessRunning({ pid, startedAt }: ProcessId): boolean {
  return Boolean(startedAt) && processStart(pid) === startedAt;
}

export function isGroupRunning({ pid, startedAt }: ProcessId): boolean {
  const leader = processStart(pid);
  if (leader) return leader === startedAt;
  try {
    return process.kill(-pid, 0);
  } catch {
    return false;
  }
}
