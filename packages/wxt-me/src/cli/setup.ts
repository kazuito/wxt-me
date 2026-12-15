import { generateKeyPairSync } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { styleText } from "node:util";
import type { TargetInfoResult } from "../protocol/index.ts";
import { companionDir } from "../shared/paths.ts";
import { loadUnpackedExtension, shouldInstallCompanion } from "./auto-install.ts";
import { companionAdvice, connectCompanion, isCompanionReady, prepareCompanionFiles } from "./companion.ts";
import { goToFolderShortcut, runCommand } from "./environment.ts";
import { hostManifestPath, installHost } from "./install.ts";
import { acquireLock } from "./lock.ts";
import { bold, log } from "./log.ts";
import { setScripts } from "./package-json.ts";
import { type Context, markVerified, recover, runStandalone, type WxtPassthrough } from "./pipeline.ts";
import { loadProjectConfig, type ProjectPaths, saveProjectConfig } from "./project.ts";

const DEV_SCRIPT = "wxt-me dev";
const STANDALONE_SCRIPT = "wxt-me build";
const SETUP_WAIT_MS = 10_000;
const AUTO_CONNECT_WAIT_MS = 35_000;
const TARGET_WAIT_MS = 10_000;

export interface SetupOptions {
  key: boolean;
  auto: boolean;
  passthrough: WxtPassthrough;
}

export async function runSetup(paths: ProjectPaths, options: SetupOptions): Promise<number> {
  const firstInstall = !existsSync(hostManifestPath());
  const host = await installHost();
  for (const manifest of host.manifests) log.success(`Native host registered (${manifest})`);
  log.step(`node: ${host.node}`);

  const companionFiles = await prepareCompanionFiles({ refresh: true });
  if (companionFiles.copied) log.success(`Companion ${companionFiles.version} copied to ${companionDir()}`);
  else log.success(`Companion ${companionFiles.version} is already in ${companionDir()}`);

  const project = await loadProjectConfig(paths);
  if (options.key && !project.key) {
    const { publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
    project.key = publicKey.export({ type: "spki", format: "der" }).toString("base64");
    await saveProjectConfig(paths, project);
    log.success("Generated a development key (stored in .wxt-me/project.json)");
  }

  await updateGitignore(paths.root);
  await updateScripts(paths.root);

  const release = acquireLock(paths);
  const connect = (waitMs: number) =>
    connectCompanion(project.projectId, {
      waitMs,
      onWait: () => log.info("Chrome is running; waiting for the Companion to connect…"),
      onUpdate: (from, to) => log.info(`Updating Companion ${from} → ${to}`),
    });
  let connection = await connect(firstInstall ? 0 : SETUP_WAIT_MS);
  let autoFailed = false;
  if (options.auto && shouldInstallCompanion(connection.state)) {
    const loaded = await autoLoad("WXT Me Companion", companionDir(), async () => {
      connection = await connect(AUTO_CONNECT_WAIT_MS);
      return !shouldInstallCompanion(connection.state);
    });
    autoFailed = !loaded;
  }
  const { client, state: companion } = connection;
  if (companion.kind === "current") log.success(`Companion ${companion.version} connected`);
  if (companion.kind === "updated") log.success(`Companion updated ${companion.from} → ${companion.to}`);
  const advice = companionAdvice(companion);
  if (advice) log.warn(advice.summary);
  const ctx: Context = { paths, project, client, passthrough: options.passthrough };
  let targetLoaded = false;
  try {
    await recover(ctx);
    log.info("Creating the first standalone build…");
    const ok = await runStandalone(ctx, { quietIfNotLoaded: true }).done;
    if (!ok) return 1;
    targetLoaded = await isTargetLoaded(ctx);
    if (options.auto && !targetLoaded && !autoFailed) {
      targetLoaded = await autoLoad("your extension", paths.live, async () => !client || waitForTarget(ctx));
      if (targetLoaded) await markVerified(ctx);
      autoFailed = !targetLoaded;
    }
  } finally {
    client?.close();
    release();
  }

  const command = styleText(["bold", "green"], `${runCommand(paths.root)} dev`);
  const steps = [
    ...(advice?.steps ?? []),
    ...(targetLoaded
      ? []
      : [
          `${client ? "" : "If your extension is not listed yet: "}Load unpacked → ${goToFolderShortcut()} → paste the path → ${bold("your extension")}\n${styleText("cyan", paths.live)}`,
        ]),
  ];
  log.plain();
  if (!steps.length) {
    log.success(`All set. Start developing with ${command}`);
    printDevBehavior("  ");
    return 0;
  }
  if (!targetLoaded && isCompanionReady(companion)) {
    steps.unshift(`Open ${styleText("cyan", "chrome://extensions")} and turn on Developer mode`);
  }
  steps.push(`Start developing with ${command}`);
  log.plain(bold("Next steps:"));
  steps.forEach((step, index) => {
    const [first, ...rest] = step.split("\n");
    log.plain();
    log.plain(`  ${index + 1}. ${first}`);
    for (const line of rest) log.plain(`     ${line}`);
  });
  printDevBehavior("     ");
  log.plain();
  return autoFailed || (options.auto && !isCompanionReady(companion)) ? 1 : 0;
}

async function autoLoad(name: string, dir: string, isResponding: () => Promise<boolean>): Promise<boolean> {
  log.info(`Checking ${name} in Chrome; leave the mouse and keyboard alone for a moment…`);
  for (const skipLoaded of [true, false]) {
    const result = await loadUnpackedExtension(dir, { skipLoaded });
    if (!result.ok) {
      log.warn(`Could not load ${name} automatically: ${result.error}`);
      return false;
    }
    log.success(result.skipped ? `Chrome already has ${name}; skipped loading it` : `Loaded ${name} into Chrome`);
    if (await isResponding()) return true;
    if (!result.skipped) break;
    log.info(`Chrome lists ${name}, but it does not respond; loading it again…`);
  }
  log.warn(`Chrome loaded ${name}, but it does not respond`);
  return false;
}

function printDevBehavior(indent: string) {
  log.plain(styleText("dim", `${indent}While it runs, the extension reloads on every change (HMR).`));
  log.plain(
    styleText("dim", `${indent}Stop it with Ctrl+C and it is replaced by a standalone build that keeps working.`),
  );
}

async function isTargetLoaded(ctx: Context): Promise<boolean> {
  if (!ctx.client) return false;
  try {
    const info = await ctx.client.request<TargetInfoResult>({ type: "target", projectId: ctx.project.projectId }, 5000);
    return Boolean(info.target);
  } catch {
    return false;
  }
}

async function waitForTarget(ctx: Context): Promise<boolean> {
  const deadline = Date.now() + TARGET_WAIT_MS;
  while (!(await isTargetLoaded(ctx))) {
    if (Date.now() >= deadline) return false;
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  return true;
}

async function updateGitignore(root: string) {
  const path = join(root, ".gitignore");
  const current = existsSync(path) ? readFileSync(path, "utf8") : "";
  if (current.split("\n").some((line) => /^\/?\.wxt-me\/?$/.test(line.trim()))) return;
  const prefix = current && !current.endsWith("\n") ? "\n" : "";
  await writeFile(path, `${current}${prefix}.wxt-me/\n`);
  log.success("Added .wxt-me/ to .gitignore");
}

async function updateScripts(root: string) {
  const path = join(root, "package.json");
  const raw = readFileSync(path, "utf8");
  const scripts = JSON.parse(raw).scripts ?? {};
  const changes: string[] = [];
  if (scripts.dev !== DEV_SCRIPT) {
    changes.push(`- "dev": ${JSON.stringify(scripts.dev ?? null)}`, `+ "dev": "${DEV_SCRIPT}"`);
  }
  if (scripts["build:standalone"] !== STANDALONE_SCRIPT) {
    changes.push(`+ "build:standalone": "${STANDALONE_SCRIPT}"`);
  }
  if (!changes.length) return;
  const updated = setScripts(raw, [
    { name: "dev", command: DEV_SCRIPT },
    { name: "build:standalone", command: STANDALONE_SCRIPT, after: "build" },
  ]);
  await writeFile(path, updated);
  log.success("Updated package.json scripts");
  for (const line of changes) log.step(line);
}
