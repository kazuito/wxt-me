import { generateKeyPairSync } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { styleText } from "node:util";
import type { TargetInfoResult } from "../protocol/index.ts";
import { goToFolderShortcut, runCommand } from "./environment.ts";
import { connectHost } from "./host-client.ts";
import { installCompanion, installHost } from "./install.ts";
import { acquireLock } from "./lock.ts";
import { bold, log } from "./log.ts";
import { setScripts } from "./package-json.ts";
import { type Context, recover, runStandalone, type WxtPassthrough } from "./pipeline.ts";
import { loadProjectConfig, type ProjectPaths, saveProjectConfig } from "./project.ts";

const DEV_SCRIPT = "wxt-me dev";
const STANDALONE_SCRIPT = "wxt-me build";

export interface SetupOptions {
  key: boolean;
  passthrough: WxtPassthrough;
}

export async function runSetup(paths: ProjectPaths, options: SetupOptions): Promise<number> {
  const host = await installHost();
  log.success(`Native host registered (${host.manifest})`);
  log.step(`node: ${host.node}`);

  const companionPath = await installCompanion();
  log.success(`Companion copied to ${companionPath}`);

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
  const client = await connectHost(project.projectId);
  const ctx: Context = { paths, project, client, passthrough: options.passthrough };
  let targetLoaded = false;
  try {
    await recover(ctx);
    log.info("Creating the first standalone build…");
    const ok = await runStandalone(ctx, { quietIfNotLoaded: true }).done;
    if (!ok) return 1;
    targetLoaded = await isTargetLoaded(ctx);
  } finally {
    client?.close();
    release();
  }

  const devCommand = `${runCommand(paths.root)} dev`;
  const toLoad = [
    ...(client ? [] : [{ label: "WXT Me Companion", path: companionPath }]),
    ...(targetLoaded ? [] : [{ label: "Your extension", path: paths.live }]),
  ];
  const command = styleText(["bold", "green"], devCommand);
  log.plain();
  if (!toLoad.length) {
    log.success(`All set. Start developing with ${command}`);
    printDevBehavior("  ");
    return 0;
  }
  log.plain(bold("Next steps:"));
  log.plain();
  log.plain(`  1. Open ${styleText("cyan", "chrome://extensions")} and turn on Developer mode`);
  toLoad.forEach(({ label, path }, index) => {
    log.plain();
    log.plain(`  ${index + 2}. Load unpacked → ${goToFolderShortcut()} → paste the path → ${label}`);
    log.plain(styleText("cyan", `     ${path}`));
  });
  log.plain();
  log.plain(`  ${toLoad.length + 2}. Start developing with ${command}`);
  printDevBehavior("     ");
  log.plain();
  return 0;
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
