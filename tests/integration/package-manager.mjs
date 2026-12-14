import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const [pm, packDir] = process.argv.slice(2);
const tarball = join(
  packDir,
  readdirSync(packDir).find((name) => /^wxt-me-.*\.tgz$/.test(name)),
);
const dir = realpathSync(mkdtempSync(join(tmpdir(), `wxt-me-${pm}-`)));
const home = join(dir, ".home");

writeFileSync(
  join(dir, "package.json"),
  JSON.stringify({ name: "pm-check", version: "1.0.0", type: "module", scripts: { dev: "wxt" } }, null, 2),
);
writeFileSync(
  join(dir, "wxt.config.ts"),
  'import { defineConfig } from "wxt";\nexport default defineConfig({ manifest: { name: "PM Check" } });\n',
);
if (pm === "yarn") writeFileSync(join(dir, ".yarnrc.yml"), "nodeLinker: node-modules\n");
mkdirSync(join(dir, "entrypoints/popup"), { recursive: true });
writeFileSync(join(dir, "entrypoints/popup/index.html"), "<!doctype html><html><body>hi</body></html>");

const run = (command, args) =>
  execFileSync(command, args, {
    cwd: dir,
    stdio: "inherit",
    env: { ...process.env, WXTME_HOME: home, WXTME_NMH_DIR: join(home, "nmh") },
  });
const install = {
  npm: ["npm", ["i", "-D"]],
  pnpm: ["pnpm", ["add", "-D"]],
  yarn: ["yarn", ["add", "-D"]],
  bun: ["bun", ["add", "-d"]],
}[pm];
const exec = { npm: ["npx", []], pnpm: ["pnpm", ["exec"]], yarn: ["yarn", []], bun: ["bunx", []] }[pm];
run(install[0], [...install[1], "wxt@0.21.5", ...(pm === "yarn" ? ["vite"] : []), tarball]);
run(exec[0], [...exec[1], "wxt-me", "setup"]);

const meta = JSON.parse(readFileSync(join(dir, ".wxt-me/chrome-mv3/wxt-me.json"), "utf8"));
const pkg = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
if (meta.kind !== "standalone" || pkg.scripts.dev !== "wxt-me dev")
  throw new Error("setup did not produce a standalone build");
run(exec[0], [...exec[1], "wxt", "build"]);
run(exec[0], [...exec[1], "wxt-me", "doctor", "--dist", ".output/chrome-mv3"]);
console.log(`${pm}: ok (${dir})`);
