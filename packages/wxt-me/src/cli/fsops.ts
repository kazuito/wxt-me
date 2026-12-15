import { existsSync } from "node:fs";
import { cp, rename, rm } from "node:fs/promises";
import type { LastGood, ProjectPaths } from "./project.ts";
import { writeJsonAtomic, writeState } from "./project.ts";
import { validateBuild } from "./validate.ts";

export async function swapIntoLive(paths: ProjectPaths, buildId: string): Promise<void> {
  await writeState(paths, "swapping", { buildId });
  await rm(paths.previous, { recursive: true, force: true });
  if (existsSync(paths.live)) await rename(paths.live, paths.previous);
  await rename(paths.staging, paths.live);
  await rm(paths.previous, { recursive: true, force: true });
  await rm(paths.stagingBase, { recursive: true, force: true });
}

export async function recoverSwap(paths: ProjectPaths, buildId?: string): Promise<"completed" | "reverted" | "none"> {
  let result: "completed" | "reverted" | "none" = "none";
  if (validateBuild(paths.live, { buildId }).ok) {
    result = "completed";
  } else if (validateBuild(paths.staging, { buildId }).ok) {
    if (existsSync(paths.live)) {
      await rm(paths.previous, { recursive: true, force: true });
      await rename(paths.live, paths.previous);
    }
    await rename(paths.staging, paths.live);
    result = "completed";
  } else if (existsSync(paths.live)) {
    result = "reverted";
  } else if (existsSync(paths.previous)) {
    await rename(paths.previous, paths.live);
    result = "reverted";
  }
  await rm(paths.previous, { recursive: true, force: true });
  await rm(paths.stagingBase, { recursive: true, force: true });
  return result;
}

export async function restoreLastGood(paths: ProjectPaths): Promise<boolean> {
  if (!existsSync(paths.lastGood)) return false;
  await rm(paths.restoreTmp, { recursive: true, force: true });
  await cp(paths.lastGood, paths.restoreTmp, { recursive: true });
  await rm(paths.live, { recursive: true, force: true });
  await rename(paths.restoreTmp, paths.live);
  return true;
}

export async function saveLastGood(paths: ProjectPaths, lastGood: LastGood): Promise<void> {
  const tmp = `${paths.lastGood}.tmp`;
  await rm(tmp, { recursive: true, force: true });
  await cp(paths.live, tmp, { recursive: true });
  await rm(paths.lastGood, { recursive: true, force: true });
  await rename(tmp, paths.lastGood);
  await writeJsonAtomic(paths.lastGoodJson, lastGood);
}
