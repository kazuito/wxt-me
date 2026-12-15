import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  createEnv,
  launchChrome,
  prepareProject,
  runCli,
  targetExtension,
  waitForSocket,
  waitUntil,
} from "./harness.ts";

describe("project without a background", () => {
  it("gets a background for reloads in standalone and dev", async () => {
    const env = createEnv();
    const project = await prepareProject("no-background");
    const setup = runCli(env, project, ["setup", "--key"]);
    expect(await setup.exited, setup.output()).toBe(0);
    const live = join(project, ".wxt-me/chrome-mv3");
    const manifest = JSON.parse(readFileSync(join(live, "manifest.json"), "utf8"));
    expect(manifest.background).toBeDefined();
    const { key } = JSON.parse(readFileSync(join(project, ".wxt-me/project.json"), "utf8"));
    expect(manifest.key).toBe(key);
    const hash = createHash("sha256").update(Buffer.from(key, "base64")).digest("hex").slice(0, 32);
    const expectedId = [...hash].map((c) => String.fromCharCode(97 + parseInt(c, 16))).join("");
    const context = await launchChrome(env, [join(env.home, "companion"), live]);
    try {
      await waitForSocket(env);
      const target = await waitUntil(
        () => targetExtension(context),
        (found) => Boolean(found?.enabled),
      );
      expect(target.id).toBe(expectedId);
      const dev = runCli(env, project, ["dev"]);
      try {
        await dev.waitFor(/Reloaded .* \(Dev\)/);
        dev.process.kill("SIGINT");
        await dev.waitFor(/Ready for offline use/, 120_000);
        expect(await dev.exited).toBe(0);
      } finally {
        await dev.killWithGuard();
      }
      expect(await targetExtension(context)).toMatchObject({ name: "wxt-me No Background Example", enabled: true });
    } finally {
      await context.close();
    }
  });
});
