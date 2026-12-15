import { beforeEach, expect, it, vi } from "vitest";
import type { TargetRecord } from "../../../packages/wxt-me/src/protocol/index.ts";
import { loadTargets, saveTarget } from "../entrypoints/background/registry.ts";

const record = (extensionId: string, projectId: string): TargetRecord => ({
  extensionId,
  projectId,
  buildId: "b",
  kind: "standalone",
  lastSeen: 1,
});

let stored: Record<string, unknown>;

beforeEach(() => {
  stored = {};
  vi.stubGlobal("browser", {
    storage: {
      local: {
        get: async (key: string) => structuredClone({ [key]: stored[key] }),
        set: async (items: Record<string, unknown>) => {
          Object.assign(stored, structuredClone(items));
        },
      },
    },
  });
});

it("replaces the record of an extension whose project ID changed", async () => {
  await Promise.all([
    saveTarget(record("ext-a", "old")),
    saveTarget(record("ext-b", "other")),
    saveTarget(record("ext-a", "new")),
  ]);
  expect(await loadTargets()).toEqual({ other: record("ext-b", "other"), new: record("ext-a", "new") });
});
