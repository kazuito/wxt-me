import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createEnv, extensions, launchChrome, prepareProject, runCli, waitForSocket, waitUntil } from "./harness.ts";

const BASIC = "wxt-me Basic Example";
const NO_BACKGROUND = "wxt-me No Background Example";

describe("one Companion, several projects", () => {
  it("updates an outdated Companion and reloads two projects running dev at the same time", async () => {
    const env = createEnv();
    const basic = await prepareProject("basic");
    const noBackground = await prepareProject("no-background");
    for (const project of [basic, noBackground]) {
      const setup = runCli(env, project, ["setup"]);
      expect(await setup.exited, setup.output()).toBe(0);
    }
    const companionManifest = join(env.home, "companion/manifest.json");
    const manifest = JSON.parse(readFileSync(companionManifest, "utf8"));
    const currentVersion = manifest.version;
    writeFileSync(companionManifest, JSON.stringify({ ...manifest, version: "0.0.1" }));

    const context = await launchChrome(env, [
      join(env.home, "companion"),
      join(basic, ".wxt-me/chrome-mv3"),
      join(noBackground, ".wxt-me/chrome-mv3"),
    ]);
    try {
      await waitForSocket(env);
      await waitUntil(
        () => extensions(context),
        (all) => all.length === 3 && all.every((e) => e.enabled),
      );

      const update = runCli(env, basic, ["build"]);
      expect(await update.exited, update.output()).toBe(0);
      expect(update.output()).toContain(`Updating Companion 0.0.1 → ${currentVersion}`);
      expect(update.output()).toContain(`Reloaded ${BASIC}`);
      const companion = (await extensions(context)).find((e) => e.name === "WXT Me Companion");
      expect(companion?.enabled).toBe(true);

      const devs = [runCli(env, basic, ["dev"])];
      try {
        await devs[0]!.waitFor(new RegExp(`Reloaded ${BASIC} \\(Dev\\)`));
        devs.push(runCli(env, noBackground, ["dev"]));
        await devs[1]!.waitFor(new RegExp(`Reloaded ${NO_BACKGROUND} \\(Dev\\)`));
        const names = (await extensions(context)).map((e) => e.name).sort();
        expect(names).toEqual(["WXT Me Companion", `${BASIC} (Dev)`, `${NO_BACKGROUND} (Dev)`]);
        for (const dev of devs) dev.process.kill("SIGINT");
        for (const dev of devs) {
          await dev.waitFor(/Ready for offline use/, 120_000);
          expect(await dev.exited).toBe(0);
        }
      } finally {
        for (const dev of devs) dev.process.kill("SIGKILL");
      }
      const names = (await extensions(context)).map((e) => e.name).sort();
      expect(names).toEqual(["WXT Me Companion", BASIC, NO_BACKGROUND]);
    } finally {
      await context.close();
    }
  });
});
