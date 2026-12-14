import { describe, expect, it } from "vitest";
import { browserConfigDir, dataDir } from "./paths.ts";

const home = "/home/me";
const linux = (env: NodeJS.ProcessEnv = {}) => ({ platform: "linux" as const, env, home });

describe("dataDir", () => {
  it("uses Application Support on macOS", () => {
    expect(dataDir({ platform: "darwin", env: { XDG_DATA_HOME: "/x" }, home: "/Users/me" })).toBe(
      "/Users/me/Library/Application Support",
    );
  });

  it("follows XDG_DATA_HOME on Linux", () => {
    expect(dataDir(linux())).toBe("/home/me/.local/share");
    expect(dataDir(linux({ XDG_DATA_HOME: "/data" }))).toBe("/data");
  });

  it("ignores a relative XDG_DATA_HOME", () => {
    expect(dataDir(linux({ XDG_DATA_HOME: "data" }))).toBe("/home/me/.local/share");
  });
});

describe("browserConfigDir", () => {
  it("uses the per-browser folder on macOS", () => {
    const mac = { platform: "darwin" as const, env: {}, home: "/Users/me" };
    expect(browserConfigDir("chrome", mac)).toBe("/Users/me/Library/Application Support/Google/Chrome");
    expect(browserConfigDir("chromium", mac)).toBe("/Users/me/Library/Application Support/Chromium");
  });

  it("defaults to ~/.config on Linux", () => {
    expect(browserConfigDir("chrome", linux())).toBe("/home/me/.config/google-chrome");
    expect(browserConfigDir("chromium", linux())).toBe("/home/me/.config/chromium");
  });

  it("prefers CHROME_CONFIG_HOME over XDG_CONFIG_HOME", () => {
    expect(browserConfigDir("chrome", linux({ XDG_CONFIG_HOME: "/xdg" }))).toBe("/xdg/google-chrome");
    expect(browserConfigDir("chrome", linux({ CHROME_CONFIG_HOME: "/cc", XDG_CONFIG_HOME: "/xdg" }))).toBe(
      "/cc/google-chrome",
    );
  });

  it("ignores relative config homes", () => {
    expect(browserConfigDir("chrome", linux({ CHROME_CONFIG_HOME: "cc", XDG_CONFIG_HOME: "/xdg" }))).toBe(
      "/xdg/google-chrome",
    );
  });
});
