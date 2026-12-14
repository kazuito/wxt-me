import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { goToFolderShortcut, plainWxtArgs, runCommand } from "./environment.ts";

function project(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), "wxt-me-env-"));
  for (const [name, content] of Object.entries(files)) {
    mkdirSync(join(root, name, ".."), { recursive: true });
    writeFileSync(join(root, name), content);
  }
  return root;
}

const npx = { npm_config_user_agent: "npm/10.0.0 node/v22.0.0 darwin arm64" };

describe("runCommand", () => {
  it("prefers the packageManager field over lockfiles and the user agent", () => {
    const root = project({ "package.json": '{"packageManager":"pnpm@9.0.0"}', "yarn.lock": "" });
    expect(runCommand(root, npx)).toBe("pnpm");
  });

  it("uses the lockfile even when invoked through another package manager", () => {
    expect(runCommand(project({ "package.json": "{}", "pnpm-lock.yaml": "" }), npx)).toBe("pnpm");
    expect(runCommand(project({ "package.json": "{}", "yarn.lock": "" }), npx)).toBe("yarn");
    expect(runCommand(project({ "package.json": "{}", "bun.lock": "" }), npx)).toBe("bun run");
    expect(runCommand(project({ "package.json": "{}", "package-lock.json": "" }), {})).toBe("npm run");
  });

  it("finds the workspace root lockfile from a nested package", () => {
    const root = project({ "package.json": "{}", "bun.lock": "", "apps/ext/package.json": "{}" });
    expect(runCommand(join(root, "apps/ext"), npx)).toBe("bun run");
  });

  it("falls back to the user agent, then npm", () => {
    const root = project({ "package.json": "{}" });
    expect(runCommand(root, { npm_config_user_agent: "yarn/4.5.0 npm/? node/v22.0.0" })).toBe("yarn");
    expect(runCommand(root, {})).toBe("npm run");
  });
});

describe("platform helpers", () => {
  it("names the folder picker shortcut per OS", () => {
    expect(goToFolderShortcut("darwin")).toBe("⌘⇧G");
    expect(goToFolderShortcut("linux")).toBe("Ctrl+L");
    expect(goToFolderShortcut("win32")).toBe("Ctrl+L");
  });
});

describe("plainWxtArgs", () => {
  it("passes mode and each entrypoint to wxt", () => {
    expect(plainWxtArgs("dev", {})).toEqual([]);
    expect(plainWxtArgs("build", { mode: "staging", filterEntrypoints: ["popup", "background"] })).toEqual([
      "build",
      "-m",
      "staging",
      "-e",
      "popup",
      "-e",
      "background",
    ]);
  });
});
