import { stripVTControlCharacters } from "node:util";
import { describe, expect, it } from "vitest";
import { PROTOCOL_VERSION } from "../protocol/index.ts";
import {
  type CompanionState,
  companionAdvice,
  compareVersions,
  hostMismatchState,
  isCompanionReady,
  isNewer,
} from "./companion.ts";

const PATH = "/home/me/wxt-me/companion";

function advice(state: CompanionState) {
  const result = companionAdvice(state, PATH);
  return result && { summary: result.summary, steps: result.steps.map((step) => stripVTControlCharacters(step)) };
}

describe("compareVersions", () => {
  it("compares numerically, part by part", () => {
    expect(compareVersions("0.10.0", "0.9.9")).toBe(1);
    expect(compareVersions("0.1.0", "0.1.0")).toBe(0);
    expect(compareVersions("0.0.1", "0.1.0")).toBe(-1);
    expect(compareVersions("1.0", "1.0.0")).toBe(0);
  });

  it("ignores prerelease tags, so a prerelease is never newer than its release", () => {
    expect(compareVersions("0.2.0-beta.1", "0.2.0")).toBe(0);
    expect(isNewer("0.2.0-beta.1", "0.2.0")).toBe(false);
    expect(isNewer("0.2.0", "0.2.0")).toBe(false);
    expect(isNewer("0.3.0", "0.2.0")).toBe(true);
  });
});

describe("companionAdvice", () => {
  it("has nothing to say when the Companion is ready", () => {
    expect(advice({ kind: "current", version: "0.1.0" })).toBeUndefined();
    expect(advice({ kind: "updated", from: "0.0.1", to: "0.1.0" })).toBeUndefined();
    expect(isCompanionReady({ kind: "newer", version: "0.2.0", bundled: "0.1.0" })).toBe(true);
  });

  it("only warns about a newer Companion without asking for any step", () => {
    const result = advice({ kind: "newer", version: "0.2.0", bundled: "0.1.0" });
    expect(result?.summary).toContain("keeping it");
    expect(result?.steps).toEqual([]);
  });

  it("asks to load the Companion when Chrome runs without it", () => {
    const steps = advice({ kind: "not-connected" })!.steps;
    expect(steps[0]).toContain("Developer mode");
    expect(steps[1]).toContain("already listed");
    expect(steps[2]).toMatch(/^Otherwise, Load unpacked/);
    expect(steps[2]).toContain(PATH);
  });

  it("does not claim the Companion is missing when Chrome is not running", () => {
    const result = advice({ kind: "chrome-not-running" })!;
    expect(result.summary).toContain("could not be checked");
    expect(result.steps[1]).toMatch(/^If WXT Me Companion is not listed yet/);
  });

  it("asks to reload the Companion when the running host is outdated", () => {
    expect(advice({ kind: "host-outdated" })!.steps).toEqual([
      "In chrome://extensions, press the reload button of WXT Me Companion (or restart Chrome)",
    ]);
  });

  it("asks to turn the Companion back on when it did not reconnect after updating", () => {
    const result = advice({ kind: "not-reconnected", from: "0.0.1", to: "0.1.0" })!;
    expect(result.summary).toContain("0.0.1 → 0.1.0");
    expect(result.steps[0]).toContain("Developer mode");
  });

  it("asks to reinstall from the right folder when a reload keeps the old version", () => {
    const result = advice({ kind: "other-folder", version: "0.0.1", expected: "0.1.0" })!;
    expect(result.summary).toContain("another folder");
    expect(result.steps[0]).toContain("remove WXT Me Companion");
    expect(result.steps[1]).toContain(PATH);
  });

  it("blames an older host, but asks to update wxt-me when the host is newer", () => {
    expect(hostMismatchState(PROTOCOL_VERSION - 1)).toEqual({ kind: "host-outdated" });
    const newer = hostMismatchState(PROTOCOL_VERSION + 1);
    expect(newer).toEqual({ kind: "host-newer", protocol: PROTOCOL_VERSION + 1 });
    expect(advice(newer)!.summary).toContain("update wxt-me here");
  });
});
