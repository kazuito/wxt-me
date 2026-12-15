import { existsSync } from "node:fs";
import { cp, rm } from "node:fs/promises";

const companion = new URL("../../../apps/companion/.output/chrome-mv3/", import.meta.url);
const target = new URL("../dist/companion/", import.meta.url);
if (!existsSync(companion)) {
  console.error("Companion build not found. Run `bun run --filter companion build` first.");
  process.exit(1);
}
await rm(target, { recursive: true, force: true });
await cp(companion, target, { recursive: true });
await cp(
  new URL("../../../scripts/install-extension.sh", import.meta.url),
  new URL("../dist/install-extension.sh", import.meta.url),
);
await cp(
  new URL("../src/runtime/noop-background.js", import.meta.url),
  new URL("../dist/noop-background.js", import.meta.url),
);
