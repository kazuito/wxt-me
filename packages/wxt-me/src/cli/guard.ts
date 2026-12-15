import { spawn } from "node:child_process";
import { openSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { identifyProcess, isGroupRunning, isProcessRunning, type ProcessId } from "./process.ts";
import { type GuardArgs, type GuardMessage, RECOVERY_ENV } from "./spawn.ts";

const EXIT_TIMEOUT_MS = 10_000;

const args = JSON.parse(process.argv[2] ?? "{}") as GuardArgs;
const children: ProcessId[] = [];

function watch(pid: number) {
  const child = identifyProcess(pid);
  if (child) children.push(child);
}

async function waitUntilExited(isRunning: () => boolean): Promise<void> {
  const deadline = Date.now() + EXIT_TIMEOUT_MS;
  while (isRunning() && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

async function recover() {
  await waitUntilExited(() => isProcessRunning(args.cli) || children.some(isGroupRunning));
  const stuck = children.filter(isGroupRunning);
  for (const { pid } of stuck) {
    try {
      process.kill(-pid, "SIGKILL");
    } catch {}
  }
  await waitUntilExited(() => stuck.some(isGroupRunning));

  const log = openSync(args.logPath, "w");
  const cli = fileURLToPath(new URL("./cli.mjs", import.meta.url));
  const build = spawn(process.execPath, [cli, "build", ...args.buildArgs], {
    cwd: args.root,
    stdio: ["ignore", log, log],
    env: { ...process.env, [RECOVERY_ENV]: "1" },
  });
  build.on("exit", (code) => process.exit(code ?? 1));
}

for (const signal of ["SIGHUP", "SIGINT", "SIGTERM"] as const) process.on(signal, () => {});
process.on("message", (message: GuardMessage) => watch(message.childPid));
if (process.connected) process.once("disconnect", () => void recover());
else void recover();
