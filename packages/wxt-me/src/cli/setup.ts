import { execFileSync } from "node:child_process";
import { generateKeyPairSync } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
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
  try {
    await recover(ctx);
    log.info("Creating the first standalone build…");
    const ok = await runStandalone(ctx).done;
    if (!ok) return 1;
  } finally {
    client?.close();
    release();
  }

  log.plain();
  log.plain(bold("Load these two folders once in chrome://extensions (Developer mode → Load unpacked):"));
  log.plain(`  1. ${companionPath}`);
  log.plain(`  2. ${paths.live}`);
  log.plain("Both are hidden folders: press ⌘⇧G in the folder picker and paste the path.");
  if (copyToClipboard(companionPath)) log.info("The Companion path is on the clipboard.");
  return 0;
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

function copyToClipboard(text: string): boolean {
  if (!process.stdout.isTTY) return false;
  try {
    execFileSync("pbcopy", { input: text });
    return true;
  } catch {
    return false;
  }
}
