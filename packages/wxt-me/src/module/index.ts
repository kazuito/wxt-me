import { mkdirSync, writeFileSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { addWxtPlugin, defineWxtModule } from "wxt/modules";
import { COMPANION_ID, type BuildMeta } from "../protocol/index.ts";
import { META_FILE, type WxtMeCliOptions, type WxtMeOptions } from "../index.ts";
import { applyDevName, mergeExternallyConnectable } from "./manifest.ts";

export default defineWxtModule<WxtMeOptions & { __cli?: WxtMeCliOptions }>({
  name: "wxt-me",
  configKey: "wxtMe",
  setup(wxt, options) {
    const cli = options?.__cli;
    if (!cli) return;

    const isServe = wxt.config.command === "serve";
    if ((cli.kind === "development") !== isServe) {
      throw new Error(`wxt-me: build kind "${cli.kind}" does not match WXT command "${wxt.config.command}"`);
    }
    const meta: BuildMeta = { projectId: cli.projectId, buildId: cli.buildId, kind: cli.kind };
    const suffix = options?.devNameSuffix ?? " (Dev)";

    const genDir = join(wxt.config.root, ".wxt-me", "gen");
    mkdirSync(genDir, { recursive: true });
    const runtimeEntry = fileURLToPath(new URL("./runtime.mjs", import.meta.url));
    const pluginPath = join(genDir, `runtime-${cli.kind}.mjs`);
    writeFileSync(
      pluginPath,
      `import { startReloadRuntime } from ${JSON.stringify(runtimeEntry)};\nexport default function () {\n  startReloadRuntime(${JSON.stringify(meta)});\n}\n`,
    );
    addWxtPlugin(wxt, pluginPath, (entrypoint) => entrypoint.type === "background");

    if (!isServe) {
      const noopBackground = fileURLToPath(new URL("./noop-background.js", import.meta.url));
      wxt.hook("entrypoints:resolved", (wxt, entrypoints) => {
        if (entrypoints.some((entrypoint) => entrypoint.type === "background")) return;
        entrypoints.push({
          type: "background",
          name: "background",
          inputPath: noopBackground,
          outputDir: wxt.config.outDir,
          options: { type: "module" },
          skipped: false,
        });
      });
    }

    wxt.hook("build:manifestGenerated", (wxt, manifest) => {
      if (wxt.config.command === "serve") {
        const warning = applyDevName(manifest, suffix);
        if (warning) wxt.logger.warn(`wxt-me: ${warning}`);
      }
      if (cli.key && !manifest.key) manifest.key = cli.key;
      mergeExternallyConnectable(manifest, COMPANION_ID);
    });

    let reportNextBuild = false;
    wxt.hook("server:started", () => {
      reportNextBuild = true;
    });
    wxt.hook("build:done", async (wxt) => {
      await writeFile(join(wxt.config.outDir, META_FILE), JSON.stringify(meta, null, 2));
      if (reportNextBuild) {
        reportNextBuild = false;
        process.send?.({ type: "build-done", outDir: wxt.config.outDir });
      }
    });
  },
});
