import { type ChildProcess, spawn, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, realpathSync } from "node:fs";
import { cp, mkdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { type BrowserContext, chromium, type Worker } from "playwright";

export const repoRoot = resolve(import.meta.dirname, "../..");
export const cliPath = join(repoRoot, "packages/wxt-me/dist/cli.mjs");

export interface Env {
  base: string;
  userDataDir: string;
  home: string;
  env: NodeJS.ProcessEnv;
}

export function createEnv(): Env {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "wxt-me-e2e-")));
  const userDataDir = join(base, "profile");
  const home = join(base, "home");
  return {
    base,
    userDataDir,
    home,
    env: {
      ...process.env,
      WXTME_HOME: home,
      WXTME_NMH_DIR: join(userDataDir, "NativeMessagingHosts"),
      FORCE_COLOR: "0",
      NO_COLOR: "1",
    },
  };
}

export async function prepareProject(example: string): Promise<string> {
  const source = join(repoRoot, "examples", example);
  const dir = join(repoRoot, "tests/e2e/.projects", example);
  await rm(dir, { recursive: true, force: true });
  await mkdir(dir, { recursive: true });
  await cp(source, dir, {
    recursive: true,
    filter: (path) => !/\/(node_modules|\.wxt|\.wxt-me|\.output)(\/|$)/.test(path.slice(source.length)),
  });
  await mkdir(join(dir, "node_modules"), { recursive: true });
  const { symlink } = await import("node:fs/promises");
  await symlink(join(repoRoot, "packages/wxt-me"), join(dir, "node_modules/wxt-me"));
  await symlink(realpathSync(join(source, "node_modules/wxt")), join(dir, "node_modules/wxt"));
  return dir;
}

export interface Run {
  process: ChildProcess;
  output(): string;
  waitFor(pattern: RegExp, timeoutMs?: number): Promise<void>;
  exited: Promise<number | null>;
  killWithGuard(): Promise<void>;
}

function pgrep(pattern: string, parent?: string): string[] {
  const args = [...(parent ? ["-P", parent] : []), "-f", pattern];
  return spawnSync("pgrep", args, { encoding: "utf8" }).stdout.split("\n").filter(Boolean);
}

export function projectProcesses(project: string): string[] {
  return pgrep(`(guard|child)\\.mjs.*"${project}"`);
}

export function runCli(env: Env, cwd: string, args: string[]): Run {
  const child = spawn(process.execPath, [cliPath, ...args], { cwd, env: env.env, stdio: ["ignore", "pipe", "pipe"] });
  let output = "";
  const waiters = new Set<() => void>();
  const onData = (chunk: Buffer) => {
    output += chunk.toString();
    if (process.env.E2E_VERBOSE) process.stdout.write(chunk);
    for (const waiter of waiters) waiter();
  };
  child.stdout!.on("data", onData);
  child.stderr!.on("data", onData);
  const exited = new Promise<number | null>((resolveExit) => child.on("exit", (code) => resolveExit(code)));
  return {
    process: child,
    output: () => output,
    exited,
    async killWithGuard() {
      const guards = pgrep(`guard\\.mjs.*"${cwd}"`);
      const recoveries = guards.flatMap((pid) => pgrep("cli\\.mjs build", pid));
      for (const pid of [...guards, ...recoveries]) spawnSync("kill", ["-KILL", pid]);
      if (child.exitCode === null && child.signalCode === null) {
        child.kill("SIGKILL");
        await exited;
      }
      for (const pid of projectProcesses(cwd)) spawnSync("kill", ["-KILL", pid]);
    },
    waitFor(pattern, timeoutMs = 60_000) {
      return new Promise((resolveWait, rejectWait) => {
        const check = () => {
          if (pattern.test(output)) {
            waiters.delete(check);
            clearTimeout(timer);
            resolveWait();
          }
        };
        const timer = setTimeout(() => {
          waiters.delete(check);
          rejectWait(new Error(`Timed out waiting for ${pattern}\n--- output ---\n${output}`));
        }, timeoutMs);
        waiters.add(check);
        check();
      });
    },
  };
}

export async function launchChrome(env: Env, extensionDirs: string[]): Promise<BrowserContext> {
  const context = await chromium.launchPersistentContext(env.userDataDir, {
    channel: "chromium",
    headless: !process.env.E2E_HEADED,
    args: [`--disable-extensions-except=${extensionDirs.join(",")}`, `--load-extension=${extensionDirs.join(",")}`],
  });
  const page = await context.newPage();
  await page.goto("chrome://extensions");
  const toggle = page.locator("#devMode");
  if ((await toggle.getAttribute("aria-pressed")) !== "true") await toggle.click();
  await page.close();
  return context;
}

export async function waitForSocket(env: Env, timeoutMs = 20_000): Promise<string> {
  const run = join(env.home, "run");
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (existsSync(run)) {
      const socket = readdirSync(run).find((name) => name.endsWith(".sock"));
      if (socket) return join(run, socket);
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error("native host socket did not appear");
}

export async function serviceWorkerFor(
  context: BrowserContext,
  extensionId: string,
  timeoutMs = 20_000,
): Promise<Worker> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const worker = context
      .serviceWorkers()
      .filter((w) => w.url().startsWith(`chrome-extension://${extensionId}/`))
      .at(-1);
    if (worker) return worker;
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`service worker for ${extensionId} not found`);
}

export const COMPANION_ID = "kgfhimgmjmckonphmnnijbpbipamhbcf";

export async function extensions(context: BrowserContext) {
  const companion = await serviceWorkerFor(context, COMPANION_ID);
  return companion.evaluate(() =>
    chrome.management.getAll().then((all) => all.map(({ id, name, enabled }) => ({ id, name, enabled }))),
  );
}

export async function targetExtension(context: BrowserContext) {
  const all = await extensions(context);
  return all.find((extension) => extension.id !== COMPANION_ID)!;
}

export async function waitUntil<T>(
  probe: () => Promise<T>,
  accept: (value: T) => boolean,
  timeoutMs = 20_000,
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  let last: T | undefined;
  while (Date.now() < deadline) {
    try {
      last = await probe();
      if (accept(last)) return last;
    } catch {}
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error(`condition not met; last value: ${JSON.stringify(last)}`);
}

export async function countInjections(context: BrowserContext): Promise<number> {
  const page = await context.newPage();
  await page.route("https://example.com/**", (route) =>
    route.fulfill({ contentType: "text/html", body: "<!doctype html><title>example</title><p>hi</p>" }),
  );
  await page.goto("https://example.com/");
  await page.waitForTimeout(1500);
  const count = await page.evaluate(() => Number(document.documentElement.dataset.wxtMeInjections ?? 0));
  await page.close();
  return count;
}
