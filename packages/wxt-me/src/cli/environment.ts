import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { WxtPassthrough } from "./pipeline.ts";

const PACKAGE_MANAGERS = [
  { name: "pnpm", lockfiles: ["pnpm-lock.yaml"], run: "pnpm" },
  { name: "yarn", lockfiles: ["yarn.lock"], run: "yarn" },
  { name: "bun", lockfiles: ["bun.lock", "bun.lockb"], run: "bun run" },
  { name: "npm", lockfiles: ["package-lock.json", "npm-shrinkwrap.json"], run: "npm run" },
];

function declaredPackageManager(dir: string): string | undefined {
  try {
    const field = JSON.parse(readFileSync(join(dir, "package.json"), "utf8")).packageManager;
    return typeof field === "string" ? field.split("@")[0] : undefined;
  } catch {
    return undefined;
  }
}

export function runCommand(root: string, env: NodeJS.ProcessEnv = process.env): string {
  for (let dir = root; ; dir = dirname(dir)) {
    const declared = declaredPackageManager(dir);
    const match =
      PACKAGE_MANAGERS.find((pm) => pm.name === declared) ??
      PACKAGE_MANAGERS.find((pm) => pm.lockfiles.some((file) => existsSync(join(dir, file))));
    if (match) return match.run;
    if (dirname(dir) === dir) break;
  }
  const agent = env.npm_config_user_agent?.split("/")[0];
  return PACKAGE_MANAGERS.find((pm) => pm.name === agent)?.run ?? "npm run";
}

export function goToFolderShortcut(platform: NodeJS.Platform = process.platform): string {
  return platform === "darwin" ? "⌘⇧G" : "Ctrl+L";
}

export function findWxtPackage(root: string): string | undefined {
  for (let dir = root; ; dir = dirname(dir)) {
    const candidate = join(dir, "node_modules", "wxt", "package.json");
    if (existsSync(candidate)) return candidate;
    if (dirname(dir) === dir) return undefined;
  }
}

export function plainWxtArgs(command: "dev" | "build", passthrough: WxtPassthrough): string[] {
  return [
    ...(command === "build" ? ["build"] : []),
    ...(passthrough.mode ? ["-m", passthrough.mode] : []),
    ...(passthrough.filterEntrypoints ?? []).flatMap((entrypoint) => ["-e", entrypoint]),
  ];
}

export function runPlainWxt(root: string, command: "dev" | "build", passthrough: WxtPassthrough): number {
  const pkgPath = findWxtPackage(root);
  if (!pkgPath) throw new Error("WXT is not installed in this project");
  const bin = JSON.parse(readFileSync(pkgPath, "utf8")).bin;
  const entry = join(dirname(pkgPath), typeof bin === "string" ? bin : bin.wxt);
  const result = spawnSync(process.execPath, [entry, ...plainWxtArgs(command, passthrough)], {
    cwd: root,
    stdio: "inherit",
  });
  if (result.error) throw result.error;
  if (result.signal) process.kill(process.pid, result.signal);
  return result.status ?? 1;
}
