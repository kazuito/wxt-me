import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { META_FILE } from "../index.ts";
import { COMPANION_ID, NAMESPACE, type TargetInfoResult } from "../protocol/index.ts";
import { bundledCompanionVersion, companionAdvice, hostMismatchState, isNewer } from "./companion.ts";
import { findWxtPackage } from "./environment.ts";
import { isChromeRunning, probeHost } from "./host-client.ts";
import { hostManifestPath, hostManifestPaths, installedCompanionVersion, wrapperNodePath } from "./install.ts";
import { log } from "./log.ts";
import { loadProjectConfig, type ProjectPaths, readLastGood, readState } from "./project.ts";
import { validateBuild } from "./validate.ts";

const MARKERS = [COMPANION_ID, `"${NAMESPACE}"`, META_FILE, "startReloadRuntime"];

export async function runDoctor(paths: ProjectPaths, dist?: string): Promise<number> {
  if (dist) return checkDist(dist);
  let problems = 0;
  const fail = (message: string) => {
    problems++;
    log.error(message);
  };

  const nodeMajor = Number(process.versions.node.split(".")[0]);
  if (nodeMajor >= 22) log.success(`Node ${process.versions.node}`);
  else fail(`Node ${process.versions.node} (22+ required)`);

  const wxtPkg = findWxtPackage(paths.root);
  if (wxtPkg) {
    const version = JSON.parse(readFileSync(wxtPkg, "utf8")).version as string;
    const [major, minor, patch] = version.split(".").map(Number);
    if (major! > 0 || minor! > 21 || (minor === 21 && patch! >= 5)) log.success(`WXT ${version}`);
    else fail(`WXT ${version} (0.21.5+ required)`);
  } else fail("WXT is not installed in this project");

  if (existsSync(hostManifestPath())) {
    for (const manifest of hostManifestPaths()) {
      if (existsSync(manifest)) log.success(`Native host registered (${manifest})`);
      else fail(`Native host is not registered for ${manifest}; run wxt-me setup`);
    }
    const node = wrapperNodePath();
    if (node && existsSync(node)) log.success(`Native host node: ${node}`);
    else fail(`Native host node is missing (${node ?? "unknown"}); run wxt-me setup`);
  } else fail("Native host is not registered; run wxt-me setup");

  const project = await loadProjectConfig(paths);
  const { client, mismatchedHostProtocol } = await probeHost(project.projectId);
  const bundled = bundledCompanionVersion();
  if (!client) {
    const advice = companionAdvice(
      mismatchedHostProtocol !== undefined
        ? hostMismatchState(mismatchedHostProtocol)
        : { kind: isChromeRunning() ? "not-connected" : "chrome-not-running" },
    )!;
    fail(advice.summary);
    for (const step of advice.steps) log.step(`→ ${step.replaceAll("\n", " ")}`);
  } else {
    const loaded = client.info.companionVersion;
    if (loaded === bundled) log.success(`Companion ${loaded} connected`);
    else if (isNewer(loaded, bundled)) log.warn(companionAdvice({ kind: "newer", version: loaded, bundled })!.summary);
    else fail(`Companion ${loaded} connected, expected ${bundled}; run wxt-me dev or wxt-me build to update it`);
    try {
      const info = await client.request<TargetInfoResult>({ type: "target", projectId: project.projectId }, 8000);
      if (!info.target) fail(`This project is not loaded in Chrome; load ${paths.live}`);
      else if (!info.installed) fail(`Extension ${info.target.extensionId} was removed from Chrome`);
      else if (!info.installed.enabled) fail(`Extension ${info.installed.name} is disabled (is Developer mode on?)`);
      else log.success(`Loaded as ${info.installed.name} (${info.target.extensionId}, ${info.target.kind})`);
    } catch (error) {
      fail(`Companion did not answer: ${(error as Error).message}`);
    }
    client.close();
  }

  const installed = installedCompanionVersion();
  if (installed && installed !== bundled && !isNewer(installed, bundled)) {
    fail(`Installed Companion files are ${installed}, expected ${bundled}; run wxt-me setup`);
  }

  const live = validateBuild(paths.live, { projectId: project.projectId });
  if (live.ok) log.success(`Live build ${live.meta!.buildId} (${live.meta!.kind})`);
  else fail(`Live build: ${live.errors.join(", ")}`);
  const lastGood = readLastGood(paths);
  if (lastGood)
    log.success(`Last good build ${lastGood.buildId}${lastGood.verified ? "" : " (not yet confirmed by Chrome)"}`);
  else log.warn("No last good build yet");
  const state = readState(paths);
  if (state.phase !== "idle") log.warn(`Unfinished operation: ${state.phase}`);

  return problems ? 1 : 0;
}

function listFiles(dir: string): string[] {
  return readdirSync(dir, { recursive: true, encoding: "utf8" })
    .map((file) => join(dir, file))
    .filter((file) => statSync(file).isFile());
}

function checkDist(target: string): number {
  if (!existsSync(target)) {
    log.error(`${target} does not exist`);
    return 1;
  }
  const findings: string[] = [];
  if (target.endsWith(".zip")) {
    let names: string[];
    try {
      names = execFileSync("unzip", ["-Z1", target], { encoding: "utf8" }).split("\n").filter(Boolean);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      log.error("unzip is not installed; install it or pass the unpacked folder instead");
      return 1;
    }
    for (const name of names) {
      if (name.endsWith("/")) continue;
      if (name === META_FILE) findings.push(`${name}: build metadata`);
      const content = execFileSync("unzip", ["-p", target, name], { maxBuffer: 256 * 1024 * 1024 }).toString("latin1");
      for (const marker of MARKERS) if (content.includes(marker)) findings.push(`${name}: ${marker}`);
    }
  } else {
    for (const file of listFiles(target)) {
      if (file.endsWith(`/${META_FILE}`)) findings.push(`${file}: build metadata`);
      const content = readFileSync(file).toString("latin1");
      for (const marker of MARKERS) if (content.includes(marker)) findings.push(`${file}: ${marker}`);
    }
  }
  if (findings.length) {
    log.error("wxt-me development code found in the distribution build:");
    for (const finding of findings) log.step(finding);
    return 1;
  }
  log.success(`${target} contains no wxt-me code`);
  return 0;
}
