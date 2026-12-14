import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { recoverSwap, restoreLastGood, saveLastGood, swapIntoLive } from "./fsops.ts";
import { projectPaths, readLastGood, readState, type ProjectPaths } from "./project.ts";
import { validateBuild } from "./validate.ts";

function writeBuild(dir: string, buildId: string, extra: Record<string, unknown> = {}) {
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, "manifest.json"),
    JSON.stringify({ manifest_version: 3, name: "T", background: { service_worker: "background.js" }, ...extra }),
  );
  writeFileSync(join(dir, "background.js"), `start(${JSON.stringify(buildId)})`);
  writeFileSync(join(dir, "wxt-me.json"), JSON.stringify({ projectId: "p", buildId, kind: "standalone" }));
}

let paths: ProjectPaths;
beforeEach(() => {
  paths = projectPaths(mkdtempSync(join(tmpdir(), "wxt-me-unit-")));
  mkdirSync(paths.dir, { recursive: true });
});

describe("validateBuild", () => {
  it("accepts a complete build", () => {
    writeBuild(paths.live, "b1");
    expect(validateBuild(paths.live, { buildId: "b1", projectId: "p" })).toMatchObject({ ok: true });
  });

  it("rejects missing referenced files and wrong build ids", () => {
    writeBuild(paths.live, "b1", { action: { default_popup: "popup.html" } });
    const result = validateBuild(paths.live, { buildId: "b2" });
    expect(result.ok).toBe(false);
    expect(result.errors).toEqual(expect.arrayContaining(["missing popup.html", "buildId is b1, expected b2"]));
  });

  it("rejects a build whose background does not embed the build id", () => {
    writeBuild(paths.live, "b1");
    writeFileSync(join(paths.live, "background.js"), "nothing");
    expect(validateBuild(paths.live).ok).toBe(false);
  });

  it("rejects an empty directory", () => {
    mkdirSync(paths.live, { recursive: true });
    expect(validateBuild(paths.live).ok).toBe(false);
  });
});

describe("swap and recovery", () => {
  it("swaps staging into live", async () => {
    writeBuild(paths.live, "old");
    writeBuild(paths.staging, "new");
    await swapIntoLive(paths, "new");
    expect(validateBuild(paths.live, { buildId: "new" }).ok).toBe(true);
    expect(existsSync(paths.previous)).toBe(false);
    expect(existsSync(paths.stagingBase)).toBe(false);
    expect(readState(paths)).toMatchObject({ phase: "swapping", buildId: "new" });
  });

  it("completes a swap interrupted after moving live away", async () => {
    writeBuild(paths.previous, "old");
    writeBuild(paths.staging, "new");
    expect(await recoverSwap(paths)).toBe("completed");
    expect(validateBuild(paths.live, { buildId: "new" }).ok).toBe(true);
  });

  it("reverts when the staged build is unusable", async () => {
    writeBuild(paths.previous, "old");
    mkdirSync(paths.staging, { recursive: true });
    expect(await recoverSwap(paths)).toBe("reverted");
    expect(validateBuild(paths.live, { buildId: "old" }).ok).toBe(true);
  });

  it("saves and restores the last known good build", async () => {
    writeBuild(paths.live, "good");
    await saveLastGood(paths, { buildId: "good", verified: false });
    writeFileSync(join(paths.live, "background.js"), "broken");
    expect(await restoreLastGood(paths)).toBe(true);
    expect(readFileSync(join(paths.live, "background.js"), "utf8")).toContain("good");
    expect(readLastGood(paths)).toEqual({ buildId: "good", verified: false });
  });
});
