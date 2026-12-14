import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { styleText } from "node:util";
import { PROTOCOL_VERSION } from "../protocol/index.ts";
import { companionDir, hostDir } from "../shared/paths.ts";
import { goToFolderShortcut } from "./environment.ts";
import { type HostClient, isChromeRunning, probeHost } from "./host-client.ts";
import { installCompanion, installedCompanionVersion, packageVersion } from "./install.ts";
import { bold } from "./log.ts";

export type CompanionState =
  | { kind: "current"; version: string }
  | { kind: "updated"; from: string; to: string }
  | { kind: "newer"; version: string; bundled: string }
  | { kind: "chrome-not-running" }
  | { kind: "not-connected" }
  | { kind: "host-outdated" }
  | { kind: "host-newer"; protocol: number }
  | { kind: "not-reconnected"; from: string; to: string }
  | { kind: "other-folder"; version: string; expected: string };

export interface CompanionConnection {
  client?: HostClient;
  state: CompanionState;
}

export interface ConnectOptions {
  waitMs?: number;
  onWait?: () => void;
  onUpdate?: (from: string, to: string) => void;
}

const RECONNECT_TIMEOUT = 15_000;
const HOST_RESTART_TIMEOUT = 35_000;

export function bundledCompanionVersion(): string {
  const version = packageVersion();
  return /^\d+(\.\d+){0,3}/.exec(version)?.[0] ?? version;
}

export function hostMismatchState(protocol: number): CompanionState {
  return protocol < PROTOCOL_VERSION ? { kind: "host-outdated" } : { kind: "host-newer", protocol };
}

export function compareVersions(a: string, b: string): number {
  const parse = (version: string) =>
    version
      .split("-")[0]!
      .split(".")
      .map((part) => Number(part) || 0);
  const left = parse(a);
  const right = parse(b);
  for (let index = 0; index < Math.max(left.length, right.length); index++) {
    const diff = (left[index] ?? 0) - (right[index] ?? 0);
    if (diff) return Math.sign(diff);
  }
  return 0;
}

export function isNewer(version: string, than: string): boolean {
  return version !== than && compareVersions(version, than) > 0;
}

export async function prepareCompanionFiles({ refresh = false } = {}): Promise<{ version: string; copied: boolean }> {
  const bundled = bundledCompanionVersion();
  const installed = installedCompanionVersion();
  if (installed && (isNewer(installed, bundled) || (!refresh && installed === bundled))) {
    return { version: installed, copied: false };
  }
  await installCompanion();
  return { version: bundled, copied: true };
}

export async function connectCompanion(projectId: string, options: ConnectOptions = {}): Promise<CompanionConnection> {
  let probe = await probeHost(projectId, options);
  if (!probe.client && probe.mismatchedHostProtocol !== undefined) {
    if (probe.mismatchedHostProtocol > PROTOCOL_VERSION)
      return { state: hostMismatchState(probe.mismatchedHostProtocol) };
    restartHostProcesses();
    probe = await probeHost(projectId, { waitMs: HOST_RESTART_TIMEOUT });
    if (!probe.client) {
      const mismatch = probe.mismatchedHostProtocol;
      return { state: mismatch === undefined ? { kind: "not-connected" } : hostMismatchState(mismatch) };
    }
  }
  const client = probe.client;
  if (!client) return { state: { kind: isChromeRunning() ? "not-connected" : "chrome-not-running" } };

  const bundled = bundledCompanionVersion();
  const loaded = client.info.companionVersion;
  let expected: string;
  try {
    ({ version: expected } = await prepareCompanionFiles());
  } catch (error) {
    client.close();
    throw error;
  }
  if (loaded === expected || isNewer(loaded, expected)) {
    const state: CompanionState = isNewer(loaded, bundled)
      ? { kind: "newer", version: loaded, bundled }
      : { kind: "current", version: loaded };
    return { client, state };
  }

  options.onUpdate?.(loaded, expected);
  try {
    await client.request({ type: "reload-self" }, 3000);
  } catch {}
  const { installId } = client.info;
  client.close();
  return waitForReload(projectId, installId, loaded, expected);
}

async function waitForReload(
  projectId: string,
  installId: string,
  from: string,
  to: string,
): Promise<CompanionConnection> {
  const deadline = Date.now() + RECONNECT_TIMEOUT;
  let stale: HostClient | undefined;
  while (Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 1000));
    stale?.close();
    stale = undefined;
    const { client } = await probeHost(projectId);
    if (!client) continue;
    if (client.info.installId !== installId) {
      client.close();
      continue;
    }
    const seen = client.info.companionVersion;
    if (seen === to || isNewer(seen, to)) return { client, state: { kind: "updated", from, to: seen } };
    stale = client;
  }
  if (stale)
    return { client: stale, state: { kind: "other-folder", version: stale.info.companionVersion, expected: to } };
  return { state: { kind: "not-reconnected", from, to } };
}

function restartHostProcesses() {
  let pids: number[];
  try {
    const hostScript = join(hostDir(), "host.mjs").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    pids = execFileSync("pgrep", ["-f", `/node[^/ ]* ${hostScript}( |$)`], { encoding: "utf8" })
      .split("\n")
      .map(Number)
      .filter((pid) => pid && pid !== process.pid);
  } catch {
    return;
  }
  for (const pid of pids) {
    try {
      process.kill(pid, "SIGTERM");
    } catch {}
  }
}

export function isCompanionReady(state: CompanionState): boolean {
  return state.kind === "current" || state.kind === "updated" || state.kind === "newer";
}

export interface CompanionAdvice {
  summary: string;
  steps: string[];
}

const extensionsPage = () => styleText("cyan", "chrome://extensions");
const companionName = () => bold("WXT Me Companion");
const loadUnpacked = (path: string, lead = "Load unpacked") =>
  `${lead} → ${goToFolderShortcut()} → paste the path → ${companionName()}\n${styleText("cyan", path)}`;

export function companionAdvice(state: CompanionState, path = companionDir()): CompanionAdvice | undefined {
  switch (state.kind) {
    case "current":
    case "updated":
      return undefined;
    case "newer":
      return {
        summary: `Companion ${state.version} is newer than this project's wxt-me (${state.bundled}); keeping it. Update wxt-me here if reloads stop working`,
        steps: [],
      };
    case "chrome-not-running":
      return {
        summary: "Chrome is not running, so the Companion could not be checked",
        steps: [
          `Start Chrome, open ${extensionsPage()} and turn on Developer mode`,
          loadUnpacked(path, `If ${companionName()} is not listed yet: Load unpacked`),
        ],
      };
    case "not-connected":
      return {
        summary: "The Companion is not connected",
        steps: [
          `Open ${extensionsPage()} and turn on Developer mode`,
          `If ${companionName()} is already listed, turn it on and press its reload button`,
          loadUnpacked(path, "Otherwise, Load unpacked"),
        ],
      };
    case "host-outdated":
      return {
        summary: "The Companion is still connected to an older native host",
        steps: [`In ${extensionsPage()}, press the reload button of ${companionName()} (or restart Chrome)`],
      };
    case "not-reconnected":
      return {
        summary: `The Companion was reloaded to update ${state.from} → ${state.to} but did not reconnect`,
        steps: [`In ${extensionsPage()}, turn on Developer mode and turn ${companionName()} back on`],
      };
    case "host-newer":
      return {
        summary: `The native host speaks a newer protocol (${state.protocol}) than this project's wxt-me (${PROTOCOL_VERSION}); update wxt-me here`,
        steps: [],
      };
    case "other-folder":
      return {
        summary: `The Companion in Chrome is still ${state.version} after a reload, so it is loaded from another folder`,
        steps: [`In ${extensionsPage()}, remove ${companionName()}`, `${loadUnpacked(path)} (${state.expected})`],
      };
  }
}
