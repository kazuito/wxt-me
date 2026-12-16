import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { stripVTControlCharacters } from "node:util";
import { describe, expect, it } from "vitest";
import type { TargetInfoResult } from "../protocol/index.ts";
import {
  type Check,
  type CompanionStatus,
  checkActivity,
  checkCompanion,
  checkTarget,
  runStepFor,
  summarize,
} from "./doctor.ts";
import { hasSameFiles } from "./install.ts";
import { lockStatus } from "./lock.ts";
import { identifyProcess } from "./process.ts";
import { projectPaths, readProjectConfig } from "./project.ts";

const CLI = "pnpm exec wxt-me";
const idle = runStepFor(CLI, () => ({ kind: "free" }));
const levels = (checks: Check[]) => checks.map((check) => check.level);
const steps = (checks: Check[]) => stripVTControlCharacters(checks.flatMap((check) => check.steps ?? []).join("\n"));

describe("summarize", () => {
  it("only fails on problems and counts both kinds", () => {
    expect(summarize([{ level: "ok", message: "" }]).level).toBe("ok");
    expect(summarize([{ level: "warn", message: "" }])).toMatchObject({
      level: "warn",
      message: expect.stringMatching(/^1 warning found/),
    });
    const mixed = ["fail", "fail", "warn"].map((level) => ({ level, message: "" }) as Check);
    expect(summarize(mixed)).toMatchObject({
      level: "fail",
      message: expect.stringMatching(/^2 problems and 1 warning found/),
    });
  });
});

describe("checkCompanion", () => {
  const healthy: CompanionStatus = {
    loaded: "0.2.0",
    installed: "0.2.0",
    bundled: "0.2.0",
    sameFiles: true,
    hostBroken: false,
    chromeRunning: true,
    wxtMeRunning: false,
  };

  it("passes when the same Companion is installed and connected", () => {
    expect(levels(checkCompanion(healthy, idle))).toEqual(["ok"]);
  });

  it("warns when the files differ at the same version", () => {
    const checks = checkCompanion({ ...healthy, sameFiles: false }, idle);
    expect(levels(checks)).toEqual(["warn", "ok"]);
    expect(steps(checks)).toContain("pnpm exec wxt-me setup");
    expect(steps(checks)).toContain("reload button of WXT Me Companion");
  });

  it("does not compare the files of a newer Companion", () => {
    const checks = checkCompanion({ ...healthy, loaded: "0.3.0", installed: "0.3.0", sameFiles: false }, idle);
    expect(levels(checks)).toEqual(["warn"]);
    expect(checks[0]!.message).toContain("keeping it");
  });

  it("updates an older Companion without running into the lock", () => {
    const older = { ...healthy, loaded: "0.1.0" };
    expect(steps(checkCompanion(older, idle))).toBe("Run pnpm exec wxt-me build");
    const busy = runStepFor(CLI, () => ({ kind: "running", pid: 42 }));
    expect(steps(checkCompanion({ ...older, wxtMeRunning: true }, busy))).toBe(
      "Wait for the running wxt-me (pid 42) to finish, or press Ctrl+C there if it is wxt-me dev. Then run pnpm exec wxt-me dev",
    );
  });

  it("points to the native host first when that is the cause", () => {
    const checks = checkCompanion({ ...healthy, loaded: undefined, hostBroken: true }, idle);
    expect(levels(checks)).toEqual(["fail"]);
    expect(steps(checks)).toBe("Fix the native host first");
  });

  it("asks to start Chrome when it is not running", () => {
    expect(steps(checkCompanion({ ...healthy, loaded: undefined, chromeRunning: false }, idle))).toContain(
      "Start Chrome",
    );
  });
});

describe("checkTarget", () => {
  const loaded: TargetInfoResult = {
    target: { projectId: "p", extensionId: "abc", buildId: "s-1", kind: "standalone", lastSeen: 0 },
    installed: { name: "My Extension", enabled: true },
  } as TargetInfoResult;

  it("tells apart missing, removed, disabled and outdated extensions", () => {
    expect(checkTarget(loaded, "/live", "s-1").level).toBe("ok");
    expect(checkTarget({}, "/live").message).toContain("not loaded");
    expect(checkTarget({ target: loaded.target }, "/live").message).toContain("removed");
    const disabled = { ...loaded, installed: { ...loaded.installed!, enabled: false } };
    expect(checkTarget(disabled, "/live").message).toContain("disabled");
    expect(checkTarget(loaded, "/live", "s-2")).toMatchObject({ level: "warn" });
  });
});

describe("checkActivity", () => {
  const options = { runStep: idle, targetChecked: false, recoverLog: "/recover.log" };

  it("reports a running process instead of an interrupted one", () => {
    expect(levels(checkActivity({ kind: "running", pid: 1 }, "dev", options))).toEqual(["info"]);
    expect(checkActivity({ kind: "recovering" }, "dev", options)[0]!.message).toContain("/recover.log");
  });

  it("explains how to finish an interrupted run", () => {
    const checks = checkActivity({ kind: "stale" }, "swapping", options);
    expect(levels(checks)).toEqual(["warn"]);
    expect(steps(checks)).toContain("pnpm exec wxt-me build");
    expect(checkActivity({ kind: "free" }, "idle", options)).toEqual([]);
  });

  it("leaves the manual reload to checkTarget when Chrome was asked", () => {
    expect(levels(checkActivity({ kind: "free" }, "manual-reload-required", options))).toEqual(["warn"]);
    expect(checkActivity({ kind: "free" }, "manual-reload-required", { ...options, targetChecked: true })).toEqual([]);
  });
});

describe("state on disk", () => {
  it("reads a missing project config without creating it", () => {
    const paths = projectPaths(mkdtempSync(join(tmpdir(), "wxt-me-doctor-")));
    expect(readProjectConfig(paths)).toBeUndefined();
    expect(existsSync(paths.dir)).toBe(false);
  });

  it("classifies the lock", () => {
    const paths = projectPaths(mkdtempSync(join(tmpdir(), "wxt-me-doctor-")));
    mkdirSync(paths.dir);
    const self = identifyProcess(process.pid)!;
    const dead = { pid: 999999, startedAt: "never" };
    const status = (lock: unknown) => {
      writeFileSync(paths.lock, JSON.stringify(lock));
      return lockStatus(paths).kind;
    };
    expect(lockStatus(paths).kind).toBe("free");
    expect(status(self)).toBe("running");
    expect(status({ ...self, recovery: true })).toBe("recovering");
    expect(status({ ...dead, guard: self })).toBe("recovering");
    expect(status({ ...dead, guard: dead })).toBe("stale");
  });

  it("compares copied files by content and ignores extra ones", () => {
    const base = mkdtempSync(join(tmpdir(), "wxt-me-doctor-"));
    const [source, copy] = [join(base, "source"), join(base, "copy")];
    for (const dir of [source, copy]) {
      mkdirSync(join(dir, "icon"), { recursive: true });
      writeFileSync(join(dir, "icon/16.png"), "icon");
    }
    writeFileSync(join(copy, ".DS_Store"), "");
    expect(hasSameFiles(source, copy)).toBe(true);
    writeFileSync(join(copy, "icon/16.png"), "old");
    expect(hasSameFiles(source, copy)).toBe(false);
    expect(hasSameFiles(source, join(base, "missing"))).toBe(false);
  });
});
