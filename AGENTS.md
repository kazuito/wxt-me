# AGENTS.md

Guidance for coding agents working in this repository. User-facing behaviour is described in `README.md`.

## Commands

Bun workspaces (`packages/*`, `apps/*`, `examples/*`). The CLI itself runs on Node 22+.

```bash
bun install
bun run build              # Companion first, then packages/wxt-me (bundles the Companion into dist/)
bun run typecheck
bun run lint               # Biome lint + format check; lint:fix applies fixes
bun run test               # unit (packages/*/src/**/*.test.ts) + integration (tests/integration)
bun run test:e2e           # Playwright Chromium, real native host; slow, serial
```

- Single test: `bunx vitest run packages/wxt-me/src/cli/fsops.test.ts` or `bunx vitest run -t "<name>"`; E2E needs
  `--config tests/e2e/vitest.config.ts`.
- Integration and E2E tests load `packages/wxt-me/dist`, so **rebuild before running them** after changing source.
- E2E needs `npx playwright install chromium`. It uses temporary `WXTME_HOME` / `WXTME_NMH_DIR` (never touches the
  real Chrome setup) and copies examples into `tests/e2e/.projects`.
- `tests/integration/package-manager.mjs <npm|pnpm|bun> <dir-with-packed-tgz>` checks install via each package
  manager (see `.github/workflows/ci.yml`).
- `packages/wxt-me/README.md` and `LICENSE` are copied from the root by the build; edit the root files.

## Architecture

```text
wxt-me CLI ⇄ Unix socket ⇄ native host ⇄ native messaging ⇄ Companion extension ⇄ target extension
```

`packages/wxt-me` builds several separate entry points (`tsdown.config.ts`):

- `cli` (`src/cli/`): the citty commands `setup`, `dev`, `build`, `doctor`. The CLI never imports WXT itself. It
  spawns `child` (`src/cli/child.ts`, detached, IPC) which calls WXT's `createServer` / `build` with an inline config
  (`src/cli/pipeline.ts`). The inline config injects the module by **absolute path** to `dist/module.mjs`, because
  bare-name resolution fails in workspaces.
- `module` (`src/module/`): a WXT module that does nothing unless the CLI passed `wxtMe.__cli`. When active, it:
  - adds the runtime plugin to the background (and a no-op background if the project has none);
  - edits the manifest: dev name suffix, optional `key`, and adds the Companion to `externally_connectable`;
  - writes `wxt-me.json` (the build ID) into the output;
  - in dev mode, sends `build-done` to the CLI over IPC.

  `wxt build` / `wxt zip` never load it.
- `runtime` (`src/runtime/`): runs inside the target's service worker. It accepts `ping` / `reload` only from
  `COMPANION_ID`, and announces its build ID with `hello` after it starts.
- `host` (`src/host/`): the native messaging host, bundled with all dependencies. It is started by Chrome per Companion
  connection, listens on `run/<installId>.sock`, and relays between CLI and Companion.
- `protocol` (`src/protocol/`): shared constants and zod schemas. `COMPANION_KEY` fixes the Companion ID. Bump
  `PROTOCOL_VERSION` on incompatible changes.

`apps/companion` is a WXT + React + Tailwind v4 + Base UI extension. It is bundled into `packages/wxt-me/dist/companion`.
Its background keeps a target registry (writes are serialized, since concurrent `storage.local` writes lost entries), finds
targets with `management.getAll` and `ping`, and confirms a reload by waiting for the expected build ID. The CLI compares the
installed Companion version with the bundled one and updates it via `reload-self`.

`setup --auto` (macOS only, `src/cli/auto-install.ts`) runs `scripts/install-extension.sh`, which the build copies into
`dist/`. It drives the real Chrome window, so no automated test covers it.

### Build output and state (per project, `.wxt-me/`)

- `chrome-mv3/` is the live folder Chrome loads. Dev builds write there directly. Standalone builds go to `staging/`,
  are checked by `validate.ts`, and are swapped in with renames (`fsops.ts`).
- `last-good/` is restored whenever a build fails or a reload times out. `state.json` records the phase, and `recover()`
  in `pipeline.ts` finishes interrupted swaps after a crash. `lock` (pid + process start time) allows one CLI per project.
- `dev.ts`: each `build-done` triggers a debounced reload. The first Ctrl+C stops the dev child and runs a standalone
  build; a second Ctrl+C aborts it.
- `guard.ts` is a detached process that `dev` starts before the dev child and kills on a normal exit. If the CLI dies (IPC
  `disconnect`), it waits for the CLI and its WXT children to exit, then runs `wxt-me build` with `WXTME_RECOVERY=1`,
  logging to `recover.log`. The lock also names the guard, so other commands wait from the CLI's death until the recovery
  is over instead of failing or writing to the same output.

## Gotchas

- In E2E tests, stop a `dev` run with `killWithGuard()`; killing only the CLI starts a background recovery build.
- Use `WXTME_HOME` / `WXTME_NMH_DIR` for overrides; a `WXT_` prefix would leak into `import.meta.env`.
- Chrome disables unpacked extensions on `runtime.reload` if Developer mode is off; the E2E harness turns it on via
  `chrome://extensions`.
- WXT's `build:done` hook fires only for full builds, not HMR rebuilds; `server:started` fires before the first build.
- An unhandled rejection in WXT's watcher (e.g. a syntax error) would kill the dev child; `child.ts` logs it instead.
- `.local/` holds the design doc (`PLAN_v1.md`, see §20 for implementation status) and the Companion private key; it is
  gitignored and must stay out of commits.
