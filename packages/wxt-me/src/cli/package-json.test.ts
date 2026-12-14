import { describe, expect, it } from "vitest";
import { type ScriptEntry, setScripts } from "./package-json.ts";

const ENTRIES: ScriptEntry[] = [
  { name: "dev", command: "wxt-me dev" },
  { name: "build:standalone", command: "wxt-me build", after: "build" },
];

describe("setScripts", () => {
  it("replaces an existing value on its own line", () => {
    const raw = `{
  "name": "x",
  "scripts": {
    "dev": "wxt",
    "build": "wxt build",
    "zip": "wxt zip"
  },
  "files": ["dist"]
}
`;
    expect(setScripts(raw, ENTRIES)).toBe(`{
  "name": "x",
  "scripts": {
    "dev": "wxt-me dev",
    "build": "wxt build",
    "build:standalone": "wxt-me build",
    "zip": "wxt zip"
  },
  "files": ["dist"]
}
`);
  });

  it("appends to the end when there is no anchor", () => {
    const raw = `{
\t"scripts": {
\t\t"zip": "wxt zip"
\t}
}`;
    expect(setScripts(raw, ENTRIES)).toBe(`{
\t"scripts": {
\t\t"zip": "wxt zip",
\t\t"dev": "wxt-me dev",
\t\t"build:standalone": "wxt-me build"
\t}
}`);
  });

  it("leaves matching values untouched", () => {
    const raw = `{ "scripts": { "build": "b", "dev": "wxt-me dev", "build:standalone": "wxt-me build" } }`;
    expect(setScripts(raw, ENTRIES)).toBe(raw);
  });

  it("fills an empty scripts object", () => {
    expect(setScripts(`{\n  "scripts": {}\n}\n`, ENTRIES)).toBe(
      `{\n  "scripts": {\n    "dev": "wxt-me dev",\n    "build:standalone": "wxt-me build"\n  }\n}\n`,
    );
  });

  it("adds scripts when missing", () => {
    expect(setScripts(`{\n  "name": "x"\n}\n`, ENTRIES)).toBe(
      `{\n  "name": "x",\n  "scripts": {\n    "dev": "wxt-me dev",\n    "build:standalone": "wxt-me build"\n  }\n}\n`,
    );
  });

  it("handles escaped strings and nested values", () => {
    const raw = `{\n  "a": {"b": ["}", "\\"{"]},\n  "scripts": {\n    "build": "echo \\"}\\""\n  }\n}\n`;
    const out = setScripts(raw, ENTRIES);
    expect(JSON.parse(out).scripts).toEqual({
      build: 'echo "}"',
      "build:standalone": "wxt-me build",
      dev: "wxt-me dev",
    });
    expect(out.startsWith(`{\n  "a": {"b": ["}", "\\"{"]},\n`)).toBe(true);
  });
});
