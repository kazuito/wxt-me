import { execFileSync } from "node:child_process";
import { accessSync, constants, existsSync, readdirSync, readFileSync } from "node:fs";
import { chmod, cp, mkdir, rm, writeFile } from "node:fs/promises";
import { basename, delimiter, dirname, isAbsolute, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { COMPANION_ID, HOST_NAME } from "../protocol/index.ts";
import { companionDir, hostDir, nativeHostsDir, nativeHostsDirs, wxtMeHome } from "../shared/paths.ts";

export const distDir = fileURLToPath(new URL(".", import.meta.url));
export const bundledCompanion = join(distDir, "companion");
export const bundledHost = join(distDir, "host.mjs");
export const hostWrapper = () => join(hostDir(), "wxt-me-host");
export const hostManifestPath = () => join(nativeHostsDir(), `${HOST_NAME}.json`);
export const hostManifestPaths = () => nativeHostsDirs().map((dir) => join(dir, `${HOST_NAME}.json`));

export function packageVersion(): string {
  return JSON.parse(readFileSync(join(distDir, "..", "package.json"), "utf8")).version;
}

function findOnPath(command: string, path = process.env.PATH ?? ""): string | undefined {
  for (const dir of path.split(delimiter)) {
    if (!isAbsolute(dir)) continue;
    const candidate = join(dir, command);
    try {
      accessSync(candidate, constants.X_OK);
      return candidate;
    } catch {}
  }
  return undefined;
}

export function resolveNode(): string {
  if (basename(process.execPath).startsWith("node")) return process.execPath;
  return findOnPath("node") ?? execFileSync("/bin/sh", ["-lc", "command -v node"], { encoding: "utf8" }).trim();
}

export function wrapperNodePath(): string | undefined {
  try {
    return /exec "([^"]+)"/.exec(readFileSync(hostWrapper(), "utf8"))?.[1];
  } catch {
    return undefined;
  }
}

const homeExport = () => `export WXTME_HOME='${wxtMeHome().replaceAll("'", "'\\''")}'\n`;

function wrapperExportsHome(): boolean {
  try {
    return readFileSync(hostWrapper(), "utf8").includes(homeExport());
  } catch {
    return false;
  }
}

export async function installHost(): Promise<{ node: string; manifests: string[] }> {
  const node = resolveNode();
  await mkdir(hostDir(), { recursive: true });
  const target = join(hostDir(), "host.mjs");
  await cp(bundledHost, target);
  await writeFile(hostWrapper(), `#!/bin/sh\n${homeExport()}exec "${node}" "${target}" "$@"\n`);
  await chmod(hostWrapper(), 0o755);
  const manifest = {
    name: HOST_NAME,
    description: "wxt-me native host",
    path: hostWrapper(),
    type: "stdio",
    allowed_origins: [`chrome-extension://${COMPANION_ID}/`],
  };
  const manifests = hostManifestPaths();
  for (const path of manifests) {
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, `${JSON.stringify(manifest, null, 2)}\n`);
  }
  return { node, manifests };
}

export function isHostStale(): boolean {
  const node = wrapperNodePath();
  const installedHost = join(hostDir(), "host.mjs");
  return (
    !hostManifestPaths().every((path) => existsSync(path)) ||
    !node ||
    !existsSync(node) ||
    !wrapperExportsHome() ||
    !existsSync(installedHost) ||
    readFileSync(installedHost, "utf8") !== readFileSync(bundledHost, "utf8")
  );
}

export async function ensureHostCurrent(): Promise<boolean> {
  if (!existsSync(hostManifestPath()) || !isHostStale()) return false;
  await installHost();
  return true;
}

export function installedCompanionVersion(): string | undefined {
  try {
    return JSON.parse(readFileSync(join(companionDir(), "manifest.json"), "utf8")).version;
  } catch {
    return undefined;
  }
}

export function hasSameFiles(source: string, copy: string): boolean {
  return readdirSync(source, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .every((entry) => {
      const file = join(entry.parentPath, entry.name);
      const copied = join(copy, relative(source, file));
      return existsSync(copied) && readFileSync(file).equals(readFileSync(copied));
    });
}

export async function installCompanion(): Promise<string> {
  await rm(companionDir(), { recursive: true, force: true });
  await mkdir(companionDir(), { recursive: true });
  await cp(bundledCompanion, companionDir(), { recursive: true });
  return companionDir();
}
