import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { mkdir, rename, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import type { BuildKind } from "../protocol/index.ts";
import { readBuildMeta } from "./validate.ts";

export interface ProjectPaths {
  root: string;
  dir: string;
  live: string;
  stagingBase: string;
  staging: string;
  lastGood: string;
  lastGoodJson: string;
  previous: string;
  restoreTmp: string;
  projectJson: string;
  stateJson: string;
  lock: string;
  recoverLog: string;
}

export function projectPaths(root: string): ProjectPaths {
  const dir = join(root, ".wxt-me");
  return {
    root,
    dir,
    live: join(dir, "chrome-mv3"),
    stagingBase: join(dir, "staging"),
    staging: join(dir, "staging", "chrome-mv3"),
    lastGood: join(dir, "last-good"),
    lastGoodJson: join(dir, "last-good.json"),
    previous: join(dir, "previous"),
    restoreTmp: join(dir, "restore-tmp"),
    projectJson: join(dir, "project.json"),
    stateJson: join(dir, "state.json"),
    lock: join(dir, "lock"),
    recoverLog: join(dir, "recover.log"),
  };
}

export function findProjectRoot(cwd = process.cwd()): string {
  const root = resolve(cwd);
  if (!existsSync(join(root, "package.json"))) {
    throw new Error(`No package.json in ${root}. Run wxt-me from the root of a WXT project.`);
  }
  return root;
}

export interface ProjectConfig {
  projectId: string;
  key?: string;
}

export function readProjectConfig(paths: ProjectPaths): ProjectConfig | undefined {
  try {
    return JSON.parse(readFileSync(paths.projectJson, "utf8")) as ProjectConfig;
  } catch {
    return undefined;
  }
}

export async function loadProjectConfig(paths: ProjectPaths): Promise<ProjectConfig> {
  const saved = readProjectConfig(paths);
  if (saved) return saved;
  const config: ProjectConfig = { projectId: randomUUID() };
  await saveProjectConfig(paths, config);
  return config;
}

export async function saveProjectConfig(paths: ProjectPaths, config: ProjectConfig): Promise<void> {
  await writeJsonAtomic(paths.projectJson, config);
}

export type Phase = "idle" | "dev" | "building" | "swapping" | "published" | "manual-reload-required";

export interface State {
  phase: Phase;
  buildId?: string;
  pid?: number;
  updatedAt: number;
}

export function readState(paths: ProjectPaths): State {
  try {
    return JSON.parse(readFileSync(paths.stateJson, "utf8")) as State;
  } catch {
    return { phase: "idle", updatedAt: 0 };
  }
}

export async function writeState(paths: ProjectPaths, phase: Phase, extra: Partial<State> = {}): Promise<void> {
  await writeJsonAtomic(paths.stateJson, { phase, pid: process.pid, ...extra, updatedAt: Date.now() });
}

export interface LastGood {
  buildId: string;
  verified: boolean;
}

export function readLastGood(paths: ProjectPaths): LastGood | undefined {
  const buildId = readBuildMeta(paths.lastGood)?.buildId;
  if (!buildId) return undefined;
  try {
    const saved = JSON.parse(readFileSync(paths.lastGoodJson, "utf8")) as LastGood;
    return { buildId, verified: saved.verified && saved.buildId === buildId };
  } catch {
    return { buildId, verified: false };
  }
}

export async function writeJsonAtomic(path: string, value: unknown): Promise<void> {
  await mkdir(join(path, ".."), { recursive: true });
  const tmp = `${path}.${process.pid}.tmp`;
  await writeFile(tmp, `${JSON.stringify(value, null, 2)}\n`);
  await rename(tmp, path);
}

export function createBuildId(kind: BuildKind): string {
  const random = Math.random().toString(36).slice(2, 8);
  return `${kind === "development" ? "d" : "s"}-${Date.now().toString(36)}-${random}`;
}
