import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { BrowserContext } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  countInjections,
  createEnv,
  type Env,
  launchChrome,
  prepareProject,
  type Run,
  runCli,
  serviceWorkerFor,
  targetExtension,
  waitForSocket,
  waitUntil,
} from "./harness.ts";

const BASE_NAME = "wxt-me Basic Example";

describe("basic example lifecycle", () => {
  let env: Env;
  let project: string;
  let context: BrowserContext;
  let extensionId: string;
  let socketPath: string;

  const live = () => join(project, ".wxt-me/chrome-mv3");
  const liveMeta = () => JSON.parse(readFileSync(join(live(), "wxt-me.json"), "utf8"));
  const storage = async () => {
    const worker = await serviceWorkerFor(context, extensionId);
    return worker.evaluate(() => chrome.storage.local.get("marker"));
  };

  beforeAll(async () => {
    env = createEnv();
    project = await prepareProject("basic");
    const setup = runCli(env, project, ["setup"]);
    expect(await setup.exited, setup.output()).toBe(0);
    context = await launchChrome(env, [join(env.home, "companion"), live()]);
    socketPath = await waitForSocket(env);
    extensionId = (
      await waitUntil(
        () => targetExtension(context),
        (target) => Boolean(target?.enabled),
      )
    ).id;
    const worker = await serviceWorkerFor(context, extensionId);
    await worker.evaluate(() => chrome.storage.local.set({ marker: "kept" }));
  });

  afterAll(async () => {
    await context?.close();
  });

  it("standalone build reloads in place", async () => {
    const build = runCli(env, project, ["build"]);
    expect(await build.exited, build.output()).toBe(0);
    expect(build.output()).toContain(`Reloaded ${BASE_NAME}`);
    const target = await targetExtension(context);
    expect(target).toMatchObject({ id: extensionId, name: BASE_NAME, enabled: true });
    expect(await storage()).toEqual({ marker: "kept" });
  });

  it("wakes a stopped service worker to reload it", async () => {
    const page = await context.newPage();
    const cdp = await context.newCDPSession(page);
    const versions = new Map<string, string>();
    cdp.on("ServiceWorker.workerVersionUpdated", ({ versions: updated }) => {
      for (const version of updated) {
        if (version.scriptURL.startsWith(`chrome-extension://${extensionId}/`))
          versions.set(version.versionId, version.runningStatus);
      }
    });
    await cdp.send("ServiceWorker.enable");
    await waitUntil(async () => [...versions].find(([, status]) => status === "running"), Boolean);
    for (const [versionId, status] of versions) {
      if (status === "running") await cdp.send("ServiceWorker.stopWorker", { versionId });
    }
    await waitUntil(
      async () => [...versions.values()],
      (statuses) => statuses.every((status) => status === "stopped"),
    );
    await page.close();
    const build = runCli(env, project, ["build"]);
    expect(await build.exited, build.output()).toBe(0);
    expect(build.output()).toContain(`Reloaded ${BASE_NAME}`);
  });

  it("switches to dev with HMR, survives a config restart, and switches back on Ctrl+C", async () => {
    const dev: Run = runCli(env, project, ["dev"]);
    try {
      await dev.waitFor(/Reloaded .* \(Dev\)/);
      expect(await targetExtension(context)).toMatchObject({ id: extensionId, name: `${BASE_NAME} (Dev)` });
      expect(liveMeta().kind).toBe("development");
      expect(await storage()).toEqual({ marker: "kept" });
      expect(
        await waitUntil(
          () => countInjections(context),
          (count) => count > 0,
        ),
      ).toBe(1);

      const popup = await context.newPage();
      await popup.goto(`chrome-extension://${extensionId}/popup.html`);
      await popup.waitForSelector("#count");
      const mainPath = join(project, "entrypoints/popup/main.ts");
      writeFileSync(mainPath, `${readFileSync(mainPath, "utf8")}\ndocument.body.dataset.hmr = "2";\n`);
      await popup.waitForFunction(() => document.body.dataset.hmr === "2", undefined, { timeout: 30_000 });
      await popup.close();

      const configPath = join(project, "wxt.config.ts");
      writeFileSync(
        configPath,
        readFileSync(configPath, "utf8").replace('permissions: ["storage"]', 'permissions: ["storage", "alarms"]'),
      );
      await dev.waitFor(/Reloaded [^\n]*\(Dev\)[\s\S]*Reloaded [^\n]*\(Dev\)/, 90_000);
      expect(await targetExtension(context)).toMatchObject({
        id: extensionId,
        name: `${BASE_NAME} (Dev)`,
        enabled: true,
      });

      dev.process.kill("SIGINT");
      await dev.waitFor(/Ready for offline use/, 120_000);
      expect(await dev.exited).toBe(0);
    } finally {
      dev.process.kill("SIGKILL");
    }
    expect(await targetExtension(context)).toMatchObject({ id: extensionId, name: BASE_NAME, enabled: true });
    expect(liveMeta().kind).toBe("standalone");
    expect(await storage()).toEqual({ marker: "kept" });
    expect(await countInjections(context)).toBe(1);
  });

  it("keeps the dev server running through a syntax error", async () => {
    const dev = runCli(env, project, ["dev"]);
    const backgroundPath = join(project, "entrypoints/background.ts");
    const original = readFileSync(backgroundPath, "utf8");
    try {
      await dev.waitFor(/Reloaded .* \(Dev\)/);
      writeFileSync(backgroundPath, `${original}\nconst broken = ;\n`);
      await dev.waitFor(/SyntaxError|Unexpected token/, 30_000);
      await new Promise((r) => setTimeout(r, 2000));
      writeFileSync(backgroundPath, `${original}\nconsole.log("fixed");\n`);
      await waitUntil(
        async () => readFileSync(join(live(), "background.js"), "utf8"),
        (background) => background.includes("fixed"),
        30_000,
      ).catch((error) => {
        throw new Error(`background.js was not rebuilt\n--- output ---\n${dev.output()}`, { cause: error });
      });
      await waitUntil(
        async () => {
          const worker = await serviceWorkerFor(context, extensionId);
          return worker.evaluate(() => chrome.storage.local.get("marker"));
        },
        (value) => (value as { marker?: string }).marker === "kept",
        30_000,
      );
      await new Promise((r) => setTimeout(r, 3000));
      expect(dev.process.exitCode).toBeNull();
      expect(dev.output()).not.toMatch(/WXT dev server exited/);
      expect(await targetExtension(context)).toMatchObject({
        id: extensionId,
        name: `${BASE_NAME} (Dev)`,
        enabled: true,
      });
      dev.process.kill("SIGINT");
      await dev.waitFor(/Ready for offline use/, 120_000);
      expect(await dev.exited).toBe(0);
    } finally {
      dev.process.kill("SIGKILL");
      writeFileSync(backgroundPath, original);
    }
  });

  it("aborts the standalone build on a second Ctrl+C", async () => {
    const lastGood = JSON.parse(readFileSync(join(project, ".wxt-me/last-good.json"), "utf8"));
    const dev = runCli(env, project, ["dev"]);
    try {
      await dev.waitFor(/Reloaded .* \(Dev\)/);
      dev.process.kill("SIGINT");
      await dev.waitFor(/Dev server stopped/, 60_000);
      dev.process.kill("SIGINT");
      await dev.waitFor(/Standalone build aborted/, 60_000);
      expect(await dev.exited).toBe(1);
    } finally {
      dev.process.kill("SIGKILL");
    }
    expect(liveMeta()).toMatchObject({ buildId: lastGood.buildId, kind: "standalone" });
    expect(await targetExtension(context)).toMatchObject({ id: extensionId, name: BASE_NAME, enabled: true });
  });

  it("restores the last good build when the standalone build fails", async () => {
    const lastGood = JSON.parse(readFileSync(join(project, ".wxt-me/last-good.json"), "utf8"));
    expect(lastGood.verified).toBe(true);
    const dev = runCli(env, project, ["dev"]);
    const backgroundPath = join(project, "entrypoints/background.ts");
    const original = readFileSync(backgroundPath, "utf8");
    try {
      await dev.waitFor(/Reloaded .* \(Dev\)/);
      writeFileSync(backgroundPath, `${original}\nconst broken = ;\n`);
      await new Promise((r) => setTimeout(r, 3000));
      dev.process.kill("SIGINT");
      await dev.waitFor(/Standalone build failed/, 120_000);
      await dev.waitFor(new RegExp(`Reloaded ${BASE_NAME}\\n`), 60_000);
      expect(await dev.exited).toBe(1);
    } finally {
      dev.process.kill("SIGKILL");
      writeFileSync(backgroundPath, original);
    }
    expect(liveMeta()).toMatchObject({ buildId: lastGood.buildId, kind: "standalone" });
    expect(await targetExtension(context)).toMatchObject({ id: extensionId, name: BASE_NAME, enabled: true });
  });

  it("recovers from a dev session that was killed", async () => {
    const dev = runCli(env, project, ["dev"]);
    await dev.waitFor(/Reloaded .* \(Dev\)/);
    dev.process.kill("SIGKILL");
    await dev.exited;
    const { execFileSync } = await import("node:child_process");
    const orphans = () => {
      try {
        return execFileSync("pgrep", ["-f", `child.mjs.*${project}`], { encoding: "utf8" }).trim();
      } catch {
        return "";
      }
    };
    await waitUntil(
      async () => orphans(),
      (pids) => pids === "",
      10_000,
    );

    const build = runCli(env, project, ["build"]);
    expect(await build.exited, build.output()).toBe(0);
    expect(build.output()).toMatch(/did not stop cleanly/);
    expect(build.output()).toContain(`Reloaded ${BASE_NAME}`);
    expect(await targetExtension(context)).toMatchObject({ id: extensionId, name: BASE_NAME, enabled: true });
  });

  it("waits for the Companion to reconnect after its worker stops", async () => {
    const page = await context.newPage();
    const cdp = await context.newCDPSession(page);
    await cdp.send("ServiceWorker.enable");
    await cdp.send("ServiceWorker.stopAllWorkers");
    await page.close();
    await waitUntil(
      async () => existsSync(socketPath),
      (exists) => !exists,
    );
    const build = runCli(env, project, ["build"]);
    expect(await build.exited, build.output()).toBe(0);
    expect(build.output()).toContain("waiting for the Companion");
    expect(build.output()).toContain(`Reloaded ${BASE_NAME}`);
  });

  it("doctor reports a healthy setup", async () => {
    const doctor = runCli(env, project, ["doctor"]);
    expect(await doctor.exited, doctor.output()).toBe(0);
  });

  it("keeps wxt build output free of wxt-me code", async () => {
    const { spawnSync } = await import("node:child_process");
    const wxtBin = join(project, "node_modules/wxt/bin/wxt.mjs");
    const result = spawnSync(process.execPath, [wxtBin, "build"], { cwd: project, env: env.env, encoding: "utf8" });
    expect(result.status, result.stderr).toBe(0);
    const clean = runCli(env, project, ["doctor", "--dist", join(project, ".output/chrome-mv3")]);
    expect(await clean.exited, clean.output()).toBe(0);
    const dirty = runCli(env, project, ["doctor", "--dist", live()]);
    expect(await dirty.exited).toBe(1);
    expect(liveMeta().kind).toBe("standalone");
  });
});
