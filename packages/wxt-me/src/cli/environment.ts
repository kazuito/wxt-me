import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";

const PACKAGE_MANAGERS = [
  { name: "pnpm", lockfiles: ["pnpm-lock.yaml"], run: "pnpm", exec: "pnpm exec" },
  { name: "yarn", lockfiles: ["yarn.lock"], run: "yarn", exec: "yarn" },
  { name: "bun", lockfiles: ["bun.lock", "bun.lockb"], run: "bun run", exec: "bunx" },
  { name: "npm", lockfiles: ["package-lock.json", "npm-shrinkwrap.json"], run: "npm run", exec: "npx" },
];

function declaredPackageManager(dir: string): string | undefined {
  try {
    const field = JSON.parse(readFileSync(join(dir, "package.json"), "utf8")).packageManager;
    return typeof field === "string" ? field.split("@")[0] : undefined;
  } catch {
    return undefined;
  }
}

function findPackageManager(root: string, env: NodeJS.ProcessEnv) {
  for (let dir = root; ; dir = dirname(dir)) {
    const declared = declaredPackageManager(dir);
    const match =
      PACKAGE_MANAGERS.find((pm) => pm.name === declared) ??
      PACKAGE_MANAGERS.find((pm) => pm.lockfiles.some((file) => existsSync(join(dir, file))));
    if (match) return match;
    if (dirname(dir) === dir) break;
  }
  const agent = env.npm_config_user_agent?.split("/")[0];
  return PACKAGE_MANAGERS.find((pm) => pm.name === agent);
}

export function runCommand(root: string, env: NodeJS.ProcessEnv = process.env): string {
  return findPackageManager(root, env)?.run ?? "npm run";
}

export function execCommand(root: string, env: NodeJS.ProcessEnv = process.env): string {
  return findPackageManager(root, env)?.exec ?? "npx";
}

export function goToFolderShortcut(platform: NodeJS.Platform = process.platform): string {
  return platform === "darwin" ? "⌘⇧G" : "Ctrl+L";
}

export function findPackage(root: string, name: string): string | undefined {
  for (let dir = root; ; dir = dirname(dir)) {
    const candidate = join(dir, "node_modules", name, "package.json");
    if (existsSync(candidate)) return candidate;
    if (dirname(dir) === dir) return undefined;
  }
}
