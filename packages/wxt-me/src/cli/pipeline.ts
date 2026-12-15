import { existsSync } from "node:fs";
import { rm } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import type { InlineConfig } from "wxt";
import type { WxtMeCliOptions } from "../index.ts";
import type { BuildKind, ReloadResult } from "../protocol/index.ts";
import { goToFolderShortcut } from "./environment.ts";
import { recoverSwap, restoreLastGood, saveLastGood, swapIntoLive } from "./fsops.ts";
import type { HostClient } from "./host-client.ts";
import type { Lock } from "./lock.ts";
import { bold, log } from "./log.ts";
import {
  createBuildId,
  type ProjectConfig,
  type ProjectPaths,
  readLastGood,
  readState,
  writeJsonAtomic,
  writeState,
} from "./project.ts";
import { type Guard, spawnWxt, type WxtChild } from "./spawn.ts";
import { expectedName, readBuildMeta, validateBuild } from "./validate.ts";

export interface WxtPassthrough {
  mode?: string;
  filterEntrypoints?: string[];
}

export interface Context {
  paths: ProjectPaths;
  project: ProjectConfig;
  client?: HostClient;
  passthrough: WxtPassthrough;
  guard?: Guard;
  lock?: Lock;
}

export function passthroughArgs({ mode, filterEntrypoints }: WxtPassthrough): string[] {
  return [
    ...(mode ? [`--mode=${mode}`] : []),
    ...(filterEntrypoints?.length ? [`--filter-entrypoint=${filterEntrypoints.join(",")}`] : []),
  ];
}

export function inlineConfig(ctx: Context, kind: BuildKind, buildId: string): InlineConfig {
  const cli: WxtMeCliOptions = { kind, buildId, projectId: ctx.project.projectId };
  if (ctx.project.key) cli.key = ctx.project.key;
  return {
    root: ctx.paths.root,
    browser: "chrome",
    manifestVersion: 3,
    ...(ctx.passthrough.mode ? { mode: ctx.passthrough.mode } : {}),
    ...(ctx.passthrough.filterEntrypoints?.length ? { filterEntrypoints: ctx.passthrough.filterEntrypoints } : {}),
    outDir: kind === "development" ? ctx.paths.dir : ctx.paths.stagingBase,
    outDirTemplate: "chrome-mv3",
    modules: [fileURLToPath(new URL("./module.mjs", import.meta.url))],
    webExt: { disabled: true },
    wxtMe: { __cli: cli },
  };
}

export type ReloadOutcome = ReloadResult | { ok: false; reason: "no-companion" | "error"; detail?: string };

export async function reloadLive(ctx: Context, buildId: string): Promise<ReloadOutcome> {
  if (!ctx.client) return { ok: false, reason: "no-companion" };
  const validation = validateBuild(ctx.paths.live, { buildId, projectId: ctx.project.projectId });
  if (!validation.ok) return { ok: false, reason: "error", detail: validation.errors.join(", ") };
  try {
    return await ctx.client.request<ReloadResult>(
      {
        type: "reload",
        projectId: ctx.project.projectId,
        expectedBuildId: buildId,
        expectedName: expectedName(validation.manifest),
        timeoutMs: 15_000,
      },
      20_000,
    );
  } catch (error) {
    return { ok: false, reason: "error", detail: (error as Error).message };
  }
}

export function describeReloadFailure(outcome: ReloadOutcome): string {
  if (outcome.ok) return "";
  const detail = "detail" in outcome && outcome.detail ? ` (${outcome.detail})` : "";
  switch (outcome.reason) {
    case "no-companion":
      return "Companion is not connected; Chrome will load the new files the next time the extension starts";
    case "not-registered":
      return "the extension is not loaded in Chrome yet";
    case "not-installed":
      return "the extension was removed from Chrome";
    case "disabled":
      return `the extension is disabled in Chrome${detail}`;
    case "no-ack":
      return `the running extension did not answer${detail}`;
    case "timeout":
      return `the reloaded extension did not report back${detail}`;
    default:
      return `reload failed${detail}`;
  }
}

export function printLoadInstructions(ctx: Context) {
  log.info(
    `Load ${bold(ctx.paths.live)} in chrome://extensions → "Load unpacked" (${goToFolderShortcut()} to paste the path).`,
  );
}

export function printManualReload(ctx: Context) {
  log.warn(`Open chrome://extensions and press the reload button of this extension (${ctx.paths.live}).`);
}

export async function markVerified(ctx: Context): Promise<void> {
  const lastGood = readLastGood(ctx.paths);
  if (!lastGood || lastGood.verified || !ctx.client) return;
  try {
    const info = await ctx.client.request<{ target?: { buildId: string } }>(
      { type: "target", projectId: ctx.project.projectId },
      5000,
    );
    if (info.target?.buildId === lastGood.buildId) {
      await writeJsonAtomic(ctx.paths.lastGoodJson, { ...lastGood, verified: true });
    }
  } catch {}
}

export async function promoteLiveToLastGood(ctx: Context): Promise<void> {
  const meta = readBuildMeta(ctx.paths.live);
  if (meta?.kind !== "standalone" || meta.projectId !== ctx.project.projectId) return;
  const lastGood = readLastGood(ctx.paths);
  if (lastGood?.buildId === meta.buildId) return;
  if (!validateBuild(ctx.paths.live, { kind: "standalone", projectId: ctx.project.projectId }).ok) return;
  let verified = false;
  if (ctx.client) {
    try {
      const info = await ctx.client.request<{ target?: { buildId: string } }>(
        { type: "target", projectId: ctx.project.projectId },
        5000,
      );
      verified = info.target?.buildId === meta.buildId;
    } catch {}
  }
  await saveLastGood(ctx.paths, { buildId: meta.buildId, verified });
}

export async function restoreAndReload(ctx: Context): Promise<boolean> {
  const lastGood = readLastGood(ctx.paths);
  if (!lastGood || !(await restoreLastGood(ctx.paths))) {
    log.warn("No last known good build to restore.");
    await writeState(ctx.paths, "idle");
    return false;
  }
  log.success(`Restored last known good build ${lastGood.buildId}`);
  const outcome = await reloadLive(ctx, lastGood.buildId);
  if (outcome.ok) {
    log.success(`Reloaded ${outcome.name}`);
    await writeState(ctx.paths, "idle");
    return true;
  }
  if (outcome.reason === "no-companion" || outcome.reason === "not-registered") {
    log.warn(describeReloadFailure(outcome));
    await writeState(ctx.paths, "idle");
    return true;
  }
  log.error(describeReloadFailure(outcome));
  await writeState(ctx.paths, "manual-reload-required", { buildId: lastGood.buildId });
  printManualReload(ctx);
  return false;
}

export interface StandaloneHandle {
  done: Promise<boolean>;
  abort(): boolean;
}

export function runStandalone(ctx: Context, options: { quietIfNotLoaded?: boolean } = {}): StandaloneHandle {
  let child: WxtChild | undefined;
  let aborted = false;
  let publishing = false;
  const done = (async () => {
    const buildId = createBuildId("standalone");
    await writeState(ctx.paths, "building", { buildId });
    await rm(ctx.paths.stagingBase, { recursive: true, force: true });
    let code: number | null = 1;
    if (!aborted) {
      child = spawnWxt(ctx.paths.root, "build", inlineConfig(ctx, "standalone", buildId), () => {});
      ctx.guard?.watch(child);
      code = await child.exited;
    }
    if (aborted || code !== 0) {
      log.error(aborted ? "Standalone build aborted" : "Standalone build failed");
      await rm(ctx.paths.stagingBase, { recursive: true, force: true });
      await restoreAndReload(ctx);
      return false;
    }
    const validation = validateBuild(ctx.paths.staging, {
      buildId,
      projectId: ctx.project.projectId,
      kind: "standalone",
    });
    if (!validation.ok) {
      log.error(`Standalone build is invalid: ${validation.errors.join(", ")}`);
      await rm(ctx.paths.stagingBase, { recursive: true, force: true });
      await restoreAndReload(ctx);
      return false;
    }
    publishing = true;
    log.success("Standalone build completed");
    await swapIntoLive(ctx.paths, buildId);
    await writeState(ctx.paths, "published", { buildId });
    return publish(ctx, buildId, options.quietIfNotLoaded);
  })();
  return {
    done,
    abort() {
      if (publishing) return false;
      aborted = true;
      child?.kill();
      return true;
    },
  };
}

async function publish(ctx: Context, buildId: string, quietIfNotLoaded = false): Promise<boolean> {
  const outcome = await reloadLive(ctx, buildId);
  if (outcome.ok) {
    log.success(`Reloaded ${outcome.name}`);
    await saveLastGood(ctx.paths, { buildId, verified: true });
    await writeState(ctx.paths, "idle");
    return true;
  }
  if (
    outcome.reason === "no-companion" ||
    outcome.reason === "not-registered" ||
    (quietIfNotLoaded && outcome.reason === "not-installed")
  ) {
    if (!quietIfNotLoaded) {
      log.warn(describeReloadFailure(outcome));
      if (outcome.reason === "not-registered") printLoadInstructions(ctx);
    }
    await saveLastGood(ctx.paths, { buildId, verified: false });
    await writeState(ctx.paths, "idle");
    return true;
  }
  log.error(describeReloadFailure(outcome));
  if (outcome.reason === "timeout" && readLastGood(ctx.paths)) {
    await restoreLastGood(ctx.paths);
    log.warn("The new build did not start; restored the last known good build.");
  }
  await writeState(ctx.paths, "manual-reload-required", { buildId });
  printManualReload(ctx);
  return false;
}

async function ensureStandalone(ctx: Context): Promise<void> {
  if (validateBuild(ctx.paths.live, { kind: "standalone", projectId: ctx.project.projectId }).ok) {
    await writeState(ctx.paths, "idle");
    return;
  }
  log.warn("The previous build did not finish; restoring the last known good build.");
  await restoreAndReload(ctx);
}

export async function recover(ctx: Context): Promise<void> {
  const state = readState(ctx.paths);
  switch (state.phase) {
    case "idle":
      return;
    case "dev":
      log.warn("The previous dev session did not stop cleanly; restoring the last known good build.");
      await restoreAndReload(ctx);
      return;
    case "building":
      await rm(ctx.paths.stagingBase, { recursive: true, force: true });
      await ensureStandalone(ctx);
      return;
    case "swapping": {
      const result = await recoverSwap(ctx.paths, state.buildId);
      log.warn(`Recovered an interrupted swap (${result}).`);
      if (result === "completed" && state.buildId) {
        await writeState(ctx.paths, "published", { buildId: state.buildId });
        await publish(ctx, state.buildId);
      } else {
        await ensureStandalone(ctx);
      }
      return;
    }
    case "published":
      if (state.buildId && existsSync(ctx.paths.live)) {
        log.info("Retrying the reload of the last published build.");
        await publish(ctx, state.buildId);
      } else {
        await writeState(ctx.paths, "idle");
      }
      return;
    case "manual-reload-required":
      printManualReload(ctx);
      await writeState(ctx.paths, "idle");
      return;
  }
}
