import { spawn } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";
import { createEnv, type Env, prepareProject, repoRoot, runCli, waitUntil } from "./harness.ts";

const registerFakeWebExt = pathToFileURL(join(repoRoot, "tests/e2e/fixtures/fake-web-ext/register.mjs")).href;

function withFakeWebExt(env: Env): { env: Env; events: () => string[] } {
  const log = join(env.base, "web-ext.log");
  return {
    env: {
      ...env,
      env: {
        ...env.env,
        NODE_OPTIONS: `--import=${registerFakeWebExt}`,
        WXTME_E2E_WEB_EXT_LOG: log,
        CONSOLA_LEVEL: "3",
      },
    },
    events: () => (existsSync(log) ? readFileSync(log, "utf8").trim().split("\n") : []),
  };
}

async function stop(process: { kill(signal: NodeJS.Signals): boolean }, exited: Promise<unknown>) {
  process.kill("SIGINT");
  const timer = setTimeout(() => process.kill("SIGKILL"), 120_000);
  await exited;
  clearTimeout(timer);
}

describe("browser runner", () => {
  it("is not started by wxt-me dev even when the project enables it", async () => {
    const project = await prepareProject("basic");
    writeFileSync(join(project, "web-ext.config.ts"), "export default { disabled: false };\n");

    const plain = withFakeWebExt(createEnv());
    const wxt = spawn(process.execPath, [join(project, "node_modules/wxt/bin/wxt.mjs")], {
      cwd: project,
      env: plain.env.env,
      stdio: "ignore",
      detached: true,
    });
    const wxtExited = new Promise((resolve) => wxt.on("exit", resolve));
    try {
      await waitUntil(
        async () => plain.events(),
        (events) => events.includes("run"),
        60_000,
      );
    } finally {
      process.kill(-wxt.pid!, "SIGKILL");
      await wxtExited;
    }

    const base = createEnv();
    const setup = runCli(base, project, ["setup"]);
    expect(await setup.exited, setup.output()).toBe(0);
    const { env, events } = withFakeWebExt(base);
    const dev = runCli(env, project, ["dev"]);
    try {
      await dev.waitFor(/as an unpacked extension manually|Opened browser/);
    } finally {
      await stop(dev.process, dev.exited);
    }
    expect(dev.output()).not.toMatch(/Opened browser/);
    expect(events()).toContain("imported");
    expect(events()).not.toContain("run");
  });
});
