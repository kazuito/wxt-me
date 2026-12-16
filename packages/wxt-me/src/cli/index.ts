import { mkdirSync } from "node:fs";
import { defineCommand, runMain } from "citty";
import type { TargetInfoResult } from "../protocol/index.ts";
import { SUPPORTED_PLATFORMS } from "../shared/paths.ts";
import { canAutoInstall } from "./auto-install.ts";
import { type CompanionState, companionAdvice, connectCompanion } from "./companion.ts";
import { runDev } from "./dev.ts";
import { runDoctor } from "./doctor.ts";
import { ensureHostCurrent, packageVersion } from "./install.ts";
import { acquireLock, type Lock, LockHeldError, RECOVERY_WAIT_MESSAGE } from "./lock.ts";
import { log } from "./log.ts";
import { type Context, printLoadInstructions, recover, runStandalone, type WxtPassthrough } from "./pipeline.ts";
import { findProjectRoot, loadProjectConfig, projectPaths } from "./project.ts";
import { runSetup } from "./setup.ts";
import { RECOVERY_ENV } from "./spawn.ts";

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

function assertSupportedPlatform() {
  if (SUPPORTED_PLATFORMS.includes(process.platform)) return;
  log.error(`wxt-me does not support ${process.platform} (supported: macOS, Linux). Use "wxt" directly.`);
  process.exit(1);
}

function projectRoot(): string {
  try {
    return findProjectRoot();
  } catch (error) {
    log.error((error as Error).message);
    process.exit(1);
  }
}

function exitIfLocked(error: unknown): never {
  if (!(error instanceof LockHeldError)) throw error;
  log.error(error.message);
  process.exit(1);
}

async function openContext(passthrough: WxtPassthrough): Promise<Context & { lock: Lock }> {
  const paths = projectPaths(projectRoot());
  mkdirSync(paths.dir, { recursive: true });
  const project = await loadProjectConfig(paths);
  const lock = await acquireLock(paths, {
    recovery: Boolean(process.env[RECOVERY_ENV]),
    onWaitForRecovery: () => log.info(RECOVERY_WAIT_MESSAGE),
  });
  if (await ensureHostCurrent()) log.info("Native host updated");
  const { client, state } = await connectCompanion(project.projectId, {
    waitMs: 35_000,
    onWait: () => log.info("Chrome is running; waiting for the Companion to connect…"),
    onUpdate: (from, to) => log.info(`Updating Companion ${from} → ${to}`),
  });
  const ctx = { paths, project, client, passthrough, lock };
  reportCompanion(state);
  if (!client) {
    log.warn("Builds will still be placed; Chrome picks them up the next time the extension starts.");
    return ctx;
  }
  try {
    const info = await client.request<TargetInfoResult>({ type: "target", projectId: project.projectId }, 8000);
    if (!info.target) printLoadInstructions(ctx);
  } catch {}
  return ctx;
}

function reportCompanion(state: CompanionState) {
  if (state.kind === "current") log.success("Companion connected");
  if (state.kind === "updated") log.success(`Companion updated to ${state.to}`);
  const advice = companionAdvice(state);
  if (!advice) return;
  log.warn(advice.summary);
  log.actions(advice.steps);
}

async function withContext(passthrough: WxtPassthrough, run: (ctx: Context) => Promise<number>): Promise<never> {
  const ctx = await openContext(passthrough).catch(exitIfLocked);
  let code = 1;
  try {
    await recover(ctx);
    code = await run(ctx);
  } finally {
    ctx.client?.close();
    ctx.lock.release();
  }
  process.exit(code);
}

const dev = defineCommand({
  meta: { name: "dev", description: "Run the WXT dev server and switch Chrome between dev and standalone builds" },
  args: wxtArgs,
  run: ({ args }) => {
    assertSupportedPlatform();
    return withContext(passthroughFrom(args), runDev);
  },
});

const build = defineCommand({
  meta: { name: "build", description: "Build a standalone version into .wxt-me/chrome-mv3 and reload it" },
  args: wxtArgs,
  run: ({ args }) => {
    assertSupportedPlatform();
    return withContext(passthroughFrom(args), async (ctx) => {
      const ok = await runStandalone(ctx).done;
      return ok ? 0 : 1;
    });
  },
});

const setup = defineCommand({
  meta: { name: "setup", description: "Install the native host and Companion, and prepare this project" },
  args: {
    ...wxtArgs,
    key: { type: "boolean", description: "Pin the extension ID with a development key" },
    auto: {
      type: "boolean",
      description: "Load the Companion and this extension into Chrome automatically (macOS only)",
    },
  },
  async run({ args }) {
    assertSupportedPlatform();
    if (args.auto && !canAutoInstall()) {
      log.error("setup --auto only works on macOS. Run setup without it and load the extensions by hand.");
      process.exit(1);
    }
    const paths = projectPaths(projectRoot());
    mkdirSync(paths.dir, { recursive: true });
    process.exit(
      await runSetup(paths, {
        key: Boolean(args.key),
        auto: Boolean(args.auto),
        passthrough: passthroughFrom(args),
      }).catch(exitIfLocked),
    );
  },
});

const doctor = defineCommand({
  meta: {
    name: "doctor",
    description: "Find problems and show how to fix them, or scan a distribution build with --dist",
  },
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
