import { homedir } from "node:os";
import { join } from "node:path";

export const SUPPORTED_PLATFORMS: NodeJS.Platform[] = ["darwin", "linux"];

function dataDir(): string {
  if (process.platform === "darwin") return join(homedir(), "Library", "Application Support");
  return process.env.XDG_DATA_HOME || join(homedir(), ".local", "share");
}

function chromeConfigDir(): string {
  if (process.platform === "darwin") return join(homedir(), "Library", "Application Support", "Google", "Chrome");
  return join(process.env.XDG_CONFIG_HOME || join(homedir(), ".config"), "google-chrome");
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
  return process.env.WXTME_NMH_DIR ?? join(chromeConfigDir(), "NativeMessagingHosts");
}
