import { spawn } from "node:child_process";
import { join } from "node:path";
import type { CompanionState } from "./companion.ts";
import { distDir } from "./install.ts";

const installScript = join(distDir, "install-extension.sh");
const INSTALL_TIMEOUT = 120_000;

export function canAutoInstall(platform: NodeJS.Platform = process.platform): boolean {
  return platform === "darwin";
}

export function shouldInstallCompanion(state: CompanionState): boolean {
  return state.kind === "not-connected" || state.kind === "chrome-not-running";
}

export type InstallResult = { ok: true; skipped: boolean } | { ok: false; error: string };

export function loadUnpackedExtension(
  dir: string,
  { skipLoaded = false, script = installScript } = {},
): Promise<InstallResult> {
  return new Promise((resolve) => {
    const child = spawn("/bin/bash", [script, ...(skipLoaded ? ["--skip-loaded"] : []), dir], {
      stdio: ["ignore", "pipe", "pipe"],
      timeout: INSTALL_TIMEOUT,
    });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8").on("data", (chunk: string) => {
      stdout += chunk;
    });
    child.stderr.setEncoding("utf8").on("data", (chunk: string) => {
      stderr += chunk;
    });
    child.on("error", (error) => resolve({ ok: false, error: error.message }));
    child.on("close", (code, signal) => {
      if (code === 0) return resolve({ ok: true, skipped: stdout.startsWith("Already loaded ") });
      resolve({ ok: false, error: stderr.trim() || `install-extension.sh stopped (${signal ?? `exit code ${code}`})` });
    });
  });
}
