import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";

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
