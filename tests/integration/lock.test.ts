import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { stripVTControlCharacters } from "node:util";
import { describe, expect, it } from "vitest";
import { identifyProcess } from "../../packages/wxt-me/src/cli/process.ts";

const cliPath = resolve(import.meta.dirname, "../../packages/wxt-me/dist/cli.mjs");

describe.skipIf(!existsSync(cliPath))("a locked project", () => {
  it.each(["dev", "build", "setup"])("%s fails with one line instead of a stack trace", (command) => {
    const root = mkdtempSync(join(tmpdir(), "wxt-me-locked-"));
    mkdirSync(join(root, ".wxt-me"));
    writeFileSync(join(root, "package.json"), '{ "name": "locked" }');
    writeFileSync(join(root, ".wxt-me/lock"), JSON.stringify(identifyProcess(process.pid)));
    const { status, stderr } = spawnSync(process.execPath, [cliPath, command], {
      cwd: root,
      encoding: "utf8",
      env: { ...process.env, WXTME_HOME: join(root, "home"), WXTME_NMH_DIR: join(root, "hosts") },
    });
    expect(status).toBe(1);
    expect(stripVTControlCharacters(stderr).trim()).toMatch(
      new RegExp(`^✗ Another wxt-me process \\(pid ${process.pid}\\) is running for this project\\..*$`),
    );
  });
});
