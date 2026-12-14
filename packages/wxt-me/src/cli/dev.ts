import { existsSync } from "node:fs";
import { log } from "./log.ts";
import {
  type Context,
  describeReloadFailure,
  inlineConfig,
  markVerified,
  printLoadInstructions,
  promoteLiveToLastGood,
  reloadLive,
  restoreAndReload,
  runStandalone,
  type StandaloneHandle,
} from "./pipeline.ts";
import { createBuildId, readLastGood, writeState } from "./project.ts";
import { spawnWxt } from "./spawn.ts";
import { validateBuild } from "./validate.ts";

export async function runDev(ctx: Context): Promise<number> {
  await markVerified(ctx);
  await promoteLiveToLastGood(ctx);
  const lastGood = readLastGood(ctx.paths);
  if (lastGood) log.success("Last good build saved");
  else log.warn("No standalone build yet. One will be created when the dev server stops.");

  const buildId = createBuildId("development");
  await writeState(ctx.paths, "dev", { buildId });

  let firstBuildDone = false;
  let reloadQueue: Promise<void> = Promise.resolve();
  let lastReloadAt = 0;

  const reloadDev = async () => {
    const wait = 1000 - (Date.now() - lastReloadAt);
    if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
    lastReloadAt = Date.now();
    const validation = validateBuild(ctx.paths.live, { buildId, projectId: ctx.project.projectId });
    if (!validation.ok) {
      log.error(`Dev build is invalid, not reloading: ${validation.errors.join(", ")}`);
      return;
    }
    const outcome = await reloadLive(ctx, buildId);
    if (outcome.ok) log.success(`Reloaded ${outcome.name}`);
    else {
      log.warn(describeReloadFailure(outcome));
      if (outcome.reason === "not-registered") printLoadInstructions(ctx);
    }
  };

  const child = spawnWxt(ctx.paths.root, "dev", inlineConfig(ctx, "development", buildId), (message) => {
    if (message?.type === "build-done") {
      firstBuildDone = true;
      reloadQueue = reloadQueue.then(reloadDev);
    }
  });

  let stopping: Promise<number> | undefined;
  let standalone: StandaloneHandle | undefined;
  let interrupts = 0;

  const stop = async (): Promise<number> => {
    await child.stop();
    await reloadQueue;
    log.success("Dev server stopped");
    standalone = runStandalone(ctx);
    const ok = await standalone.done;
    if (ok) log.success("Ready for offline use");
    return ok ? 0 : 1;
  };

  return new Promise<number>((resolve) => {
    const onSignal = () => {
      interrupts++;
      if (interrupts === 1) {
        stopping = stop();
        void stopping.then(finish);
      } else if (standalone) {
        log.warn("Aborting the standalone build…");
        standalone.abort();
      } else {
        child.kill();
      }
    };
    const finish = (code: number) => {
      process.off("SIGINT", onSignal);
      process.off("SIGTERM", onSignal);
      resolve(code);
    };
    process.on("SIGINT", onSignal);
    process.on("SIGTERM", onSignal);

    void child.exited.then(async (code) => {
      if (stopping) return;
      log.error(`WXT dev server exited (${code ?? "signal"})`);
      if (!firstBuildDone || !existsSync(ctx.paths.live)) await restoreAndReload(ctx);
      else {
        standalone = runStandalone(ctx);
        await standalone.done;
      }
      finish(1);
    });
  });
}
