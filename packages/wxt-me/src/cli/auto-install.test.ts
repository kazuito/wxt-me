import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { canAutoInstall, loadUnpackedExtension, shouldInstallCompanion } from "./auto-install.ts";

describe("canAutoInstall", () => {
  it("is limited to macOS", () => {
    expect(canAutoInstall("darwin")).toBe(true);
    expect(canAutoInstall("linux")).toBe(false);
  });
});

describe("shouldInstallCompanion", () => {
  it("loads the Companion only when none is connected", () => {
    expect(shouldInstallCompanion({ kind: "not-connected" })).toBe(true);
    expect(shouldInstallCompanion({ kind: "chrome-not-running" })).toBe(true);
    expect(shouldInstallCompanion({ kind: "current", version: "0.1.0" })).toBe(false);
    expect(shouldInstallCompanion({ kind: "host-newer", protocol: 99 })).toBe(false);
    expect(shouldInstallCompanion({ kind: "other-folder", version: "0.0.1", expected: "0.1.0" })).toBe(false);
  });
});

describe("loadUnpackedExtension", () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "wxt-me-auto-"));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  function script(body: string) {
    const path = join(dir, "install.sh");
    writeFileSync(path, body);
    return path;
  }

  it("passes the folder as a single argument", async () => {
    const path = script('[[ $# -eq 1 && "$1" == "/a b/ext" ]]');
    expect(await loadUnpackedExtension("/a b/ext", { script: path })).toEqual({ ok: true, skipped: false });
  });

  it("tells an extension that was already loaded from a new one", async () => {
    const path = script('[[ "$1" == "--skip-loaded" && "$2" == "/ext" ]] && echo "Already loaded abc 1.0.0"');
    expect(await loadUnpackedExtension("/ext", { skipLoaded: true, script: path })).toEqual({
      ok: true,
      skipped: true,
    });
  });

  it("reports what the script printed when it fails", async () => {
    const path = script("echo 'No Accessibility permission' >&2; exit 1");
    expect(await loadUnpackedExtension("/ext", { script: path })).toEqual({
      ok: false,
      error: "No Accessibility permission",
    });
  });

  it("reports the exit code when the script fails silently", async () => {
    const result = await loadUnpackedExtension("/ext", { script: script("exit 3") });
    expect(result).toEqual({ ok: false, error: "install-extension.sh stopped (exit code 3)" });
  });
});
