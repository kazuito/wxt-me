import { describe, expect, it } from "vitest";
import { setScript } from "./package-json.ts";

describe("setScript", () => {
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
    expect(setScript(raw, "dev", "wxt-me dev")).toBe(`{
  "name": "x",
  "scripts": {
    "dev": "wxt-me dev",
    "build": "wxt build",
    "zip": "wxt zip"
  },
  "files": ["dist"]
}
`);
  });

  it("appends to the end when missing", () => {
    const raw = `{
\t"scripts": {
\t\t"zip": "wxt zip"
\t}
}`;
    expect(setScript(raw, "dev", "wxt-me dev")).toBe(`{
\t"scripts": {
\t\t"zip": "wxt zip",
\t\t"dev": "wxt-me dev"
\t}
}`);
  });

  it("leaves a matching value untouched", () => {
    const raw = `{ "scripts": { "build": "b", "dev": "wxt-me dev" } }`;
    expect(setScript(raw, "dev", "wxt-me dev")).toBe(raw);
  });

  it("fills an empty scripts object", () => {
    expect(setScript(`{\n  "scripts": {}\n}\n`, "dev", "wxt-me dev")).toBe(
      `{\n  "scripts": {\n    "dev": "wxt-me dev"\n  }\n}\n`,
    );
  });

  it("adds scripts when missing", () => {
    expect(setScript(`{\n  "name": "x"\n}\n`, "dev", "wxt-me dev")).toBe(
      `{\n  "name": "x",\n  "scripts": {\n    "dev": "wxt-me dev"\n  }\n}\n`,
    );
  });

  it("handles escaped strings and nested values", () => {
    const raw = `{\n  "a": {"b": ["}", "\\"{"]},\n  "scripts": {\n    "build": "echo \\"}\\""\n  }\n}\n`;
    const out = setScript(raw, "dev", "wxt-me dev");
    expect(JSON.parse(out).scripts).toEqual({
      build: 'echo "}"',
      dev: "wxt-me dev",
    });
    expect(out.startsWith(`{\n  "a": {"b": ["}", "\\"{"]},\n`)).toBe(true);
  });
});
