import { defineConfig } from "tsdown";

export default defineConfig([
  {
    entry: {
      index: "src/index.ts",
      module: "src/module/index.ts",
      runtime: "src/runtime/index.ts",
    },
    format: "esm",
    platform: "node",
    dts: true,
    external: ["wxt", /^wxt\//],
  },
  {
    entry: {
      cli: "src/cli/index.ts",
      child: "src/cli/child.ts",
      guard: "src/cli/guard.ts",
    },
    format: "esm",
    platform: "node",
    dts: false,
    external: ["wxt", /^wxt\//, "citty", "zod"],
    banner: { js: "#!/usr/bin/env node" },
  },
  {
    entry: { host: "src/host/index.ts" },
    format: "esm",
    platform: "node",
    dts: false,
    deps: { alwaysBundle: [/.*/] },
  },
]);
