import { homedir } from "node:os";
import { join } from "node:path";

export function wxtMeHome(): string {
  return process.env.WXTME_HOME ?? join(homedir(), "Library", "Application Support", "wxt-me");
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
  return (
    process.env.WXTME_NMH_DIR ??
    join(homedir(), "Library", "Application Support", "Google", "Chrome", "NativeMessagingHosts")
  );
}
