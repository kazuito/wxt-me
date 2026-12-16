import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { styleText } from "node:util";
import { META_FILE } from "../index.ts";
import { COMPANION_ID, NAMESPACE, type TargetInfoResult } from "../protocol/index.ts";
import { companionDir } from "../shared/paths.ts";
import { bundledCompanionVersion, companionAdvice, compareVersions, hostMismatchState, isNewer } from "./companion.ts";
import { execCommand, findPackage, goToFolderShortcut } from "./environment.ts";
import { type HostClient, isChromeRunning, probeHost } from "./host-client.ts";
import {
  bundledCompanion,
  distDir,
  hasSameFiles,
  hostManifestPath,
  hostManifestPaths,
  installedCompanionVersion,
  isHostStale,
  packageVersion,
  wrapperNodePath,
} from "./install.ts";
import { type LockStatus, lockStatus } from "./lock.ts";
import { bold, log } from "./log.ts";
import { type Phase, type ProjectPaths, readLastGood, readProjectConfig, readState } from "./project.ts";
import { validateBuild } from "./validate.ts";

const MARKERS = [COMPANION_ID, `"${NAMESPACE}"`, META_FILE, "startReloadRuntime"];
const MIN_NODE = "22";
const MIN_WXT = "0.21.5";

export interface Check {
  level: "ok" | "info" | "warn" | "fail";
  message: string;
  steps?: string[];
}

const ok = (message: string): Check => ({ level: "ok", message });
const info = (message: string): Check => ({ level: "info", message });
const warn = (message: string, ...steps: string[]): Check => ({ level: "warn", message, steps });
const fail = (message: string, ...steps: string[]): Check => ({ level: "fail", message, steps });

const SYMBOLS = {
  ok: styleText("green", "✓"),
  info: styleText("cyan", "ℹ"),
  warn: styleText("yellow", "⚠"),
  fail: styleText("red", "✗"),
};

export type RunStep = (command: "setup" | "dev" | "build") => string;

export function runStepFor(cli: string, readLock: () => LockStatus): RunStep {
  return (command) => {
    const lock = readLock();
    const line = bold(`${cli} ${command}`);
    if (lock.kind !== "running") return `Run ${line}`;
    return `Wait for the running wxt-me (pid ${lock.pid}) to finish, or press Ctrl+C there if it is wxt-me dev. Then run ${line}`;
  };
}

export async function runDoctor(paths: ProjectPaths, dist?: string): Promise<number> {
  if (dist) return checkDist(dist);
  const cli = `${execCommand(paths.root)} wxt-me`;
  const runStep = runStepFor(cli, () => lockStatus(paths));
  const checks: Check[] = [];
  const report = (title: string, section: Check[]) => {
    log.plain(bold(title));
    for (const { level, message, steps = [] } of section) {
      log.plain(`  ${SYMBOLS[level]} ${message}`);
      log.actions(steps, "    ");
    }
    log.plain();
    checks.push(...section);
  };

  report("Environment", checkEnvironment(paths.root, cli));
  const host = checkHost(runStep);
  report("Native host", host);

  const project = readProjectConfig(paths);
  const { client, mismatchedHostProtocol } = await probeHost(project?.projectId);
  try {
    const connection: CompanionStatus = {
      loaded: client?.info.companionVersion,
      installed: installedCompanionVersion(),
      bundled: bundledCompanionVersion(),
      sameFiles: hasSameFiles(bundledCompanion, companionDir()),
      hostBroken: host.some((check) => check.level === "fail"),
      chromeRunning: Boolean(client) || isChromeRunning(),
      wxtMeRunning: lockStatus(paths).kind === "running",
      mismatchedHostProtocol,
    };
    report("Companion", checkCompanion(connection, runStep));
    report(
      "Project",
      project
        ? await checkProject(paths, project.projectId, client, runStep)
        : [fail("This project is not set up yet", runStep("setup"))],
    );
  } finally {
    client?.close();
  }

  const summary = summarize(checks);
  log.plain(`${SYMBOLS[summary.level]} ${summary.message}`);
  return summary.level === "fail" ? 1 : 0;
}

export function summarize(checks: Check[]): Check {
  const count = (level: Check["level"], noun: string) => {
    const total = checks.filter((check) => check.level === level).length;
    return total ? [`${total} ${noun}${total === 1 ? "" : "s"}`] : [];
  };
  const failures = count("fail", "problem");
  const found = [...failures, ...count("warn", "warning")];
  if (!found.length) return ok("Everything looks good");
  const message = `${found.join(" and ")} found. Follow the → steps from top to bottom, then run doctor again.`;
  return failures.length ? fail(message) : warn(message);
}

function checkEnvironment(root: string, cli: string): Check[] {
  const checks: Check[] = [];
  const running = realpathSync(join(distDir, ".."));
  checks.push(ok(`wxt-me ${packageVersion()} (${running})`));
  const local = findPackage(root, "wxt-me");
  if (!local) {
    checks.push(warn("wxt-me is not installed in this project", "Add wxt-me to its devDependencies"));
  } else if (realpathSync(dirname(local)) !== running) {
    checks.push(
      warn(
        `This project has another copy, wxt-me ${readVersion(local)} (${realpathSync(dirname(local))})`,
        `Run wxt-me as ${bold(cli)}; if this stays, reinstall the project's dependencies`,
      ),
    );
  }

  const node = process.versions.node;
  if (compareVersions(node, MIN_NODE) >= 0) checks.push(ok(`Node ${node}`));
  else checks.push(fail(`Node ${node} is too old`, `Install Node ${MIN_NODE} or later`));

  const wxt = findPackage(root, "wxt");
  if (!wxt) {
    checks.push(fail("WXT is not installed in this project", "Install the project's dependencies"));
  } else if (compareVersions(readVersion(wxt), MIN_WXT) >= 0) {
    checks.push(ok(`WXT ${readVersion(wxt)}`));
  } else {
    checks.push(fail(`WXT ${readVersion(wxt)} is too old`, `Update wxt to ${MIN_WXT} or later`));
  }
  return checks;
}

function readVersion(packageJson: string): string {
  return JSON.parse(readFileSync(packageJson, "utf8")).version;
}

function checkHost(runStep: RunStep): Check[] {
  const setup = runStep("setup");
  if (!existsSync(hostManifestPath())) return [fail("Not registered with Chrome", setup)];
  const checks = hostManifestPaths().map((manifest) =>
    existsSync(manifest) ? ok(`Registered (${manifest})`) : warn(`Not registered (${manifest})`, setup),
  );
  const node = wrapperNodePath();
  const version = node && nodeVersion(node);
  if (!version) {
    checks.push(fail(`The Node.js it uses does not run (${node ?? "unknown"})`, setup));
  } else if (compareVersions(version, MIN_NODE) < 0) {
    checks.push(
      fail(`It uses Node ${version}, which is too old (${node})`, `Switch to Node ${MIN_NODE} or later`, setup),
    );
  } else {
    checks.push(ok(`Uses Node ${version} (${node})`));
  }
  if (checks.every((check) => check.level === "ok") && isHostStale()) {
    checks.push(warn("The installed host differs from the one in this wxt-me", setup));
  }
  return checks;
}

function nodeVersion(node: string): string | undefined {
  const { status, stdout } = spawnSync(node, ["--version"], { encoding: "utf8", timeout: 5000 });
  return status === 0 ? stdout.trim().replace(/^v/, "") : undefined;
}

export interface CompanionStatus {
  loaded?: string;
  installed?: string;
  bundled: string;
  sameFiles: boolean;
  hostBroken: boolean;
  chromeRunning: boolean;
  wxtMeRunning: boolean;
  mismatchedHostProtocol?: number;
}

export function checkCompanion(status: CompanionStatus, runStep: RunStep): Check[] {
  const { loaded, installed, bundled } = status;
  const setup = runStep("setup");
  const checks: Check[] = [];
  if (!installed) {
    checks.push((loaded ? warn : fail)("Its files are not installed", setup));
  } else if (isNewer(bundled, installed)) {
    checks.push(warn(`Its files are ${installed}, older than this wxt-me (${bundled})`, setup));
  } else if (installed === bundled && !status.sameFiles) {
    checks.push(
      warn(
        `Its files differ from the ones in this wxt-me, although both are ${bundled}`,
        setup,
        `In chrome://extensions, press the reload button of ${bold("WXT Me Companion")}`,
      ),
    );
  }

  if (loaded) {
    if (isNewer(loaded, bundled)) {
      checks.push(warn(companionAdvice({ kind: "newer", version: loaded, bundled })!.summary));
    } else if (isNewer(bundled, loaded)) {
      checks.push(
        warn(
          `Connected, but ${loaded} is older than this wxt-me (${bundled})`,
          runStep(status.wxtMeRunning ? "dev" : "build"),
        ),
      );
    } else {
      checks.push(ok(`Companion ${loaded} connected`));
    }
  } else if (status.hostBroken) {
    checks.push(fail("Not connected, because the native host does not work", "Fix the native host first"));
  } else {
    const { mismatchedHostProtocol: protocol, chromeRunning } = status;
    const advice = companionAdvice(
      protocol !== undefined
        ? hostMismatchState(protocol)
        : { kind: chromeRunning ? "not-connected" : "chrome-not-running" },
    )!;
    checks.push(fail(advice.summary, ...advice.steps));
  }
  return checks;
}

async function checkProject(
  paths: ProjectPaths,
  projectId: string,
  client: HostClient | undefined,
  runStep: RunStep,
): Promise<Check[]> {
  const checks = checkProjectFiles(paths.root, runStep);
  const lock = lockStatus(paths);
  const busy = lock.kind === "running" || lock.kind === "recovering";
  const live = validateBuild(paths.live, { projectId });

  let target: TargetInfoResult | undefined;
  if (client) {
    try {
      target = await client.request<TargetInfoResult>({ type: "target", projectId }, 8000);
      checks.push(checkTarget(target, paths.live, busy ? undefined : live.meta?.buildId));
    } catch (error) {
      checks.push(
        fail(
          `The Companion did not answer: ${(error as Error).message}`,
          `In chrome://extensions, press the reload button of ${bold("WXT Me Companion")}`,
        ),
      );
    }
  } else {
    checks.push(info("Cannot tell if the extension is loaded in Chrome until the Companion is connected"));
  }

  const build = runStep("build");
  if (live.ok) checks.push(ok(`Live build ${live.meta!.buildId} (${live.meta!.kind})`));
  else if (busy) checks.push(info("The live build is being replaced"));
  else checks.push(fail(`The live build is broken: ${live.errors.join(", ")}`, build));

  const lastGood = readLastGood(paths);
  if (lastGood) {
    checks.push(ok(`Last good build ${lastGood.buildId}${lastGood.verified ? "" : " (not yet confirmed by Chrome)"}`));
  } else if (!busy) {
    checks.push(warn("No last good build to fall back to", build));
  }

  return [
    ...checks,
    ...checkActivity(lockStatus(paths), readState(paths).phase, {
      runStep,
      targetChecked: Boolean(target),
      recoverLog: paths.recoverLog,
    }),
  ];
}

function checkProjectFiles(root: string, runStep: RunStep): Check[] {
  const checks: Check[] = [];
  const setup = runStep("setup");
  const { scripts = {} } = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  if (!Object.values<string>(scripts).some((script) => /\bwxt-me dev\b/.test(script))) {
    checks.push(warn("No script in package.json runs wxt-me dev", setup));
  }
  const ignored = spawnSync("git", ["check-ignore", "-q", ".wxt-me/"], { cwd: root });
  if (ignored.status === 1) checks.push(warn(".wxt-me/ is not ignored by git", setup));
  return checks;
}

export function checkTarget({ target, installed }: TargetInfoResult, live: string, liveBuildId?: string): Check {
  const load = `In chrome://extensions, Load unpacked → ${goToFolderShortcut()} → paste the path\n${styleText("cyan", live)}`;
  if (!target) return fail("The extension is not loaded in Chrome", load);
  if (!installed) return fail(`The extension was removed from Chrome (${target.extensionId})`, load);
  if (!installed.enabled) {
    return fail(
      `${installed.name} is disabled in Chrome`,
      `In chrome://extensions, turn on Developer mode and ${bold(installed.name)}`,
    );
  }
  if (liveBuildId && target.buildId !== liveBuildId) {
    return warn(
      `Chrome runs build ${target.buildId} of ${installed.name}, not the live build`,
      `In chrome://extensions, press the reload button of ${bold(installed.name)}`,
    );
  }
  return ok(`Loaded as ${installed.name} (${target.extensionId}, ${target.kind})`);
}

export function checkActivity(
  lock: LockStatus,
  phase: Phase,
  { runStep, targetChecked, recoverLog }: { runStep: RunStep; targetChecked: boolean; recoverLog: string },
): Check[] {
  if (lock.kind === "running") return [info(`wxt-me is running for this project (pid ${lock.pid})`)];
  if (lock.kind === "recovering") {
    return [info(`Recovering from a dev session that was cut off (log: ${recoverLog})`)];
  }
  if (phase === "manual-reload-required") {
    if (targetChecked) return [];
    return [
      warn(
        "Chrome could not reload the last build",
        "In chrome://extensions, press the reload button of the extension",
      ),
    ];
  }
  if (phase !== "idle" || lock.kind === "stale") {
    return [
      warn(
        `The last wxt-me run was cut off${phase === "idle" ? "" : ` (${phase})`}`,
        `${runStep("build")} to clean up`,
      ),
    ];
  }
  return [];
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
