import { describe, expect, it } from "vitest";
import { applyDevName, mergeExternallyConnectable } from "./manifest.ts";

describe("applyDevName", () => {
  it("suffixes name and short_name once", () => {
    const manifest = { name: "My Ext", short_name: "Ext" };
    applyDevName(manifest, " (Dev)");
    applyDevName(manifest, " (Dev)");
    expect(manifest).toEqual({ name: "My Ext (Dev)", short_name: "Ext (Dev)" });
  });

  it("keeps the suffix within the 75 character limit", () => {
    const manifest = { name: "x".repeat(80) };
    applyDevName(manifest, " (Dev)");
    expect(manifest.name).toHaveLength(75);
    expect(manifest.name.endsWith(" (Dev)")).toBe(true);
  });

  it("skips localized names with a warning", () => {
    const manifest = { name: "__MSG_name__" };
    expect(applyDevName(manifest, " (Dev)")).toMatch(/localized/);
    expect(manifest.name).toBe("__MSG_name__");
  });
});

describe("mergeExternallyConnectable", () => {
  it("leaves manifests without the key untouched", () => {
    const manifest = {};
    mergeExternallyConnectable(manifest, "companion");
    expect(manifest).toEqual({});
  });

  it("appends the companion to existing ids", () => {
    const manifest = { externally_connectable: { ids: ["other"] } };
    mergeExternallyConnectable(manifest, "companion");
    expect(manifest.externally_connectable.ids).toEqual(["other", "companion"]);
  });

  it("adds ids when only matches are declared", () => {
    const manifest = {
      externally_connectable: { matches: ["https://example.com/*"] } as { matches: string[]; ids?: string[] },
    };
    mergeExternallyConnectable(manifest, "companion");
    expect(manifest.externally_connectable).toEqual({ matches: ["https://example.com/*"], ids: ["companion"] });
  });

  it("does not duplicate or narrow a wildcard", () => {
    const manifest = { externally_connectable: { ids: ["*"] } };
    mergeExternallyConnectable(manifest, "companion");
    expect(manifest.externally_connectable.ids).toEqual(["*"]);
  });
});
