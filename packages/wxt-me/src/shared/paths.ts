import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";

export const SUPPORTED_PLATFORMS: NodeJS.Platform[] = ["darwin", "linux"];

interface PathContext {
  platform?: NodeJS.Platform;
  env?: NodeJS.ProcessEnv;
  home?: string;
}

function resolveContext(context: PathContext) {
  return {
    platform: context.platform ?? process.platform,
    env: context.env ?? process.env,
    home: context.home ?? homedir(),
  };
}

function absoluteEnv(env: NodeJS.ProcessEnv, ...names: string[]): string | undefined {
  for (const name of names) {
    const value = env[name];
    if (value && isAbsolute(value)) return value;
  }
  return undefined;
}

export function dataDir(context: PathContext = {}): string {
  const { platform, env, home } = resolveContext(context);
  if (platform === "darwin") return join(home, "Library", "Application Support");
  return absoluteEnv(env, "XDG_DATA_HOME") ?? join(home, ".local", "share");
}

const BROWSER_DIRS = {
  darwin: { chrome: ["Google", "Chrome"], chromium: ["Chromium"] },
  linux: { chrome: ["google-chrome"], chromium: ["chromium"] },
};

export function browserConfigDir(browser: "chrome" | "chromium", context: PathContext = {}): string {
  const { platform, env, home } = resolveContext(context);
  if (platform === "darwin") return join(home, "Library", "Application Support", ...BROWSER_DIRS.darwin[browser]);
  const configHome = absoluteEnv(env, "CHROME_CONFIG_HOME", "XDG_CONFIG_HOME") ?? join(home, ".config");
  return join(configHome, ...BROWSER_DIRS.linux[browser]);
}

export function wxtMeHome(): string {
  return process.env.WXTME_HOME ?? join(dataDir(), "wxt-me");
}

export function runDir(): string {
  return join(wxtMeHome(), "run");
}

export function hostDir(): string {
  return join(wxtMeHome(), "host");
}

export function companionDir(): string {
  return join(wxtMeHome(), "companion");
}

export function nativeHostsDir(): string {
  return process.env.WXTME_NMH_DIR ?? join(browserConfigDir("chrome"), "NativeMessagingHosts");
}

export function nativeHostsDirs(): string[] {
  if (process.env.WXTME_NMH_DIR) return [process.env.WXTME_NMH_DIR];
  const chromium = browserConfigDir("chromium");
  return [nativeHostsDir(), ...(existsSync(chromium) ? [join(chromium, "NativeMessagingHosts")] : [])];
}
