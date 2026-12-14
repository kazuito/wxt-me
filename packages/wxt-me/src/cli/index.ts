import { mkdirSync } from "node:fs";
import { defineCommand, runMain } from "citty";
import type { TargetInfoResult } from "../protocol/index.ts";
import { SUPPORTED_PLATFORMS } from "../shared/paths.ts";
import { runDev } from "./dev.ts";
import { runDoctor } from "./doctor.ts";
import { runPlainWxt } from "./environment.ts";
import { connectHost } from "./host-client.ts";
import { ensureHostCurrent, installCompanion, installedCompanionVersion, packageVersion } from "./install.ts";
import { acquireLock } from "./lock.ts";
import { log } from "./log.ts";
import { type Context, printLoadInstructions, recover, runStandalone, type WxtPassthrough } from "./pipeline.ts";
import { findProjectRoot, loadProjectConfig, projectPaths } from "./project.ts";
import { runSetup } from "./setup.ts";

const wxtArgs = {
  mode: { type: "string", alias: "m", description: "WXT mode" },
  "filter-entrypoint": { type: "string", alias: "e", description: "Only build these entrypoints (comma separated)" },
  browser: { type: "string", alias: "b", description: "Only chrome is supported" },
} as const;

function passthroughFrom(args: { mode?: string; "filter-entrypoint"?: string; browser?: string }): WxtPassthrough {
  if (args.browser && args.browser !== "chrome") {
    log.error(`wxt-me only supports Chrome (got -b ${args.browser}). Use "wxt -b ${args.browser}" directly.`);
    process.exit(1);
  }
  return {
    mode: args.mode,
    filterEntrypoints: args["filter-entrypoint"]
      ?.split(",")
      .map((value) => value.trim())
      .filter(Boolean),
  };
}

const isSupportedPlatform = () => SUPPORTED_PLATFORMS.includes(process.platform);

function assertSupportedPlatform() {
  if (isSupportedPlatform()) return;
  log.error(`wxt-me does not support ${process.platform} yet (supported: macOS, Linux). Use "wxt" directly.`);
  process.exit(1);
}

function fallBackToWxt(command: "dev" | "build", passthrough: WxtPassthrough): never {
  log.warn(`wxt-me does not support ${process.platform} yet; running plain "wxt ${command}" instead.`);
  process.exit(runPlainWxt(projectRoot(), command, passthrough));
}

function projectRoot(): string {
  try {
    return findProjectRoot();
  } catch (error) {
    log.error((error as Error).message);
    process.exit(1);
  }
}

async function openContext(passthrough: WxtPassthrough): Promise<Context & { release: () => void }> {
  const paths = projectPaths(projectRoot());
  mkdirSync(paths.dir, { recursive: true });
  const project = await loadProjectConfig(paths);
  const release = acquireLock(paths);
  if (await ensureHostCurrent()) log.info("Native host updated");
  const client = await connectHost(project.projectId, {
    waitMs: 35_000,
    onWait: () => log.info("Chrome is running; waiting for the Companion to connect…"),
  });
  const ctx = { paths, project, client, passthrough, release };
  if (!client) {
    log.warn("Companion is not connected. Builds will still be placed; Chrome picks them up on its next start.");
    return ctx;
  }
  log.success("Companion connected");
  await syncCompanion(ctx);
  try {
    const info = await client.request<TargetInfoResult>({ type: "target", projectId: project.projectId }, 8000);
    if (!info.target) printLoadInstructions(ctx);
  } catch {}
  return ctx;
}

async function syncCompanion(ctx: Context) {
  const expected = packageVersion();
  if (ctx.client!.info.companionVersion === expected) return;
  if (installedCompanionVersion() !== expected) await installCompanion();
  log.info(`Updating Companion ${ctx.client!.info.companionVersion} → ${expected}`);
  try {
    await ctx.client!.request({ type: "reload-self" }, 3000);
  } catch {}
  ctx.client!.close();
  await new Promise((resolve) => setTimeout(resolve, 3000));
  ctx.client = await connectHost(ctx.project.projectId);
}

async function withContext(passthrough: WxtPassthrough, run: (ctx: Context) => Promise<number>): Promise<never> {
  const ctx = await openContext(passthrough);
  let code = 1;
  try {
    await recover(ctx);
    code = await run(ctx);
  } finally {
    ctx.client?.close();
    ctx.release();
  }
  process.exit(code);
}

const dev = defineCommand({
  meta: { name: "dev", description: "Run the WXT dev server and switch Chrome between dev and standalone builds" },
  args: wxtArgs,
  run: ({ args }) => {
    const passthrough = passthroughFrom(args);
    if (!isSupportedPlatform()) fallBackToWxt("dev", passthrough);
    return withContext(passthrough, runDev);
  },
});

const build = defineCommand({
  meta: { name: "build", description: "Build a standalone version into .wxt-me/chrome-mv3 and reload it" },
  args: wxtArgs,
  run: ({ args }) => {
    const passthrough = passthroughFrom(args);
    if (!isSupportedPlatform()) fallBackToWxt("build", passthrough);
    return withContext(passthrough, async (ctx) => {
      const ok = await runStandalone(ctx).done;
      return ok ? 0 : 1;
    });
  },
});

const setup = defineCommand({
  meta: { name: "setup", description: "Install the native host and Companion, and prepare this project" },
  args: { ...wxtArgs, key: { type: "boolean", description: "Pin the extension ID with a development key" } },
  async run({ args }) {
    assertSupportedPlatform();
    const paths = projectPaths(projectRoot());
    mkdirSync(paths.dir, { recursive: true });
    process.exit(await runSetup(paths, { key: Boolean(args.key), passthrough: passthroughFrom(args) }));
  },
});

const doctor = defineCommand({
  meta: { name: "doctor", description: "Check the environment, or scan a distribution build with --dist" },
  args: { dist: { type: "string", description: "Directory or zip to scan for wxt-me code" } },
  async run({ args }) {
    if (!args.dist) assertSupportedPlatform();
    const paths = projectPaths(projectRoot());
    process.exit(await runDoctor(paths, args.dist));
  },
});

const main = defineCommand({
  meta: {
    name: "wxt-me",
    version: packageVersion(),
    description: "Seamless WXT dev ↔ standalone switching for Chrome",
  },
  subCommands: { setup, dev, build, doctor },
});

runMain(main).catch((error) => {
  log.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
