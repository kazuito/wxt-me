![wxt-me icon](assets/icon.png)

# wxt-me

Use your [WXT](https://wxt.dev) Chrome extension every day, and develop it with HMR, without reinstalling it.

`wxt-me dev` runs the normal WXT dev server. When you stop it, wxt-me builds a standalone version and reloads the
extension in place, so it keeps working without the dev server. The extension ID and its storage stay the same in both
modes, and the dev build is labelled ` (Dev)`.

```text
$ npm run dev

✓ Companion connected
✓ Last good build saved
✓ Reloaded My Extension (Dev)

  ...normal WXT development with HMR...

^C
✓ Dev server stopped
✓ Standalone build completed
✓ Reloaded My Extension
✓ Ready for offline use
```

Requirements: macOS or Linux (experimental), Google Chrome (Stable) or Chromium, Node.js 22+, WXT 0.21.5+, Manifest V3. Works with
npm, pnpm, yarn (with `nodeLinker: node-modules` and `vite` installed, as WXT needs) and bun. Windows is not supported.

## Setup

```bash
npm i -D wxt-me
npx wxt-me setup
```

`setup`:

1. installs a native messaging host for Chrome in `<data dir>/wxt-me/host`,
2. copies the **WXT Me Companion** extension to `<data dir>/wxt-me/companion`,
3. builds a standalone version of your extension into `.wxt-me/chrome-mv3`,
4. adds `.wxt-me/` to `.gitignore`,
5. changes the `dev` script to `wxt-me dev`.

Then follow the next steps `setup` prints: once, in `chrome://extensions`, turn on **Developer mode** and use **Load
unpacked** for each folder that is not loaded yet (press ⌘⇧G on macOS or Ctrl+L on Linux in the folder picker and paste
the path).

On macOS, `npx wxt-me setup --auto` does this step for you: it starts Chrome if needed, turns on Developer mode and loads
the Companion and your extension. An extension that `chrome://extensions` already lists with the same ID and version, turned
on, is skipped, and only loaded again if it does not respond. It drives Chrome's window, so leave the mouse and
keyboard alone while it runs. Your terminal app needs **Accessibility** permission (System Settings → Privacy & Security),
and macOS may ask to let it control Chrome and System Events. If loading fails, `setup` prints the manual steps and exits
with code 1. Set `CHROME_APP` to use another app than `Google Chrome`, such as `CHROME_APP=Chromium`.

`<data dir>` is `~/Library/Application Support` on macOS and `$XDG_DATA_HOME` (`~/.local/share`) on Linux.

The host is registered for Google Chrome, and also for Chromium if Chromium has a profile on this machine (run `setup`
again after installing Chromium). On Linux, Chrome's config folder follows `$CHROME_CONFIG_HOME` or `$XDG_CONFIG_HOME`
(`~/.config`). Chrome installed as a Snap or Flatpak cannot start native hosts outside its sandbox; use the `.deb` /
`.rpm` package instead.

`wxt.config.ts` does not change. `wxt build` and `wxt zip` are untouched: wxt-me is only added to builds started by the
`wxt-me` CLI, so release builds never contain it.

## Commands

| Command                           |                                                                                                                                                                                                              |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `wxt-me setup [--key] [--auto]`   | Install the host and Companion, prepare the project. `--key` pins the extension ID with a development key so it survives moving the project. `--auto` loads the extensions into Chrome for you (macOS only). |
| `wxt-me dev`                      | WXT dev server; on exit, a standalone build is reloaded in place. Accepts `--mode` and `--filter-entrypoint`.                                                                                                |
| `wxt-me build`                    | Build the standalone version and reload it.                                                                                                                                                                  |
| `wxt-me doctor`                   | Check Node, WXT, the native host, the Companion and this project.                                                                                                                                            |
| `wxt-me doctor --dist <dir\|zip>` | Fail if a distribution build contains wxt-me code (useful in CI).                                                                                                                                            |

## Configuration

Nothing is required. To change the dev label:

```ts
import { defineConfig } from "wxt";
import type {} from "wxt-me";

export default defineConfig({
  wxtMe: { devNameSuffix: " [dev]" },
});
```

## How it works

```text
wxt-me CLI ⇄ Unix socket ⇄ native host ⇄ native messaging ⇄ WXT Me Companion ⇄ your extension
```

Chrome offers no API to reload another unpacked extension, so wxt-me adds a tiny WXT plugin to your background (only in
builds made by the CLI). It answers the Companion and calls `chrome.runtime.reload()`. After a reload, the extension reports
its build ID back, and wxt-me only reports success when the expected build is running.

Builds are validated before Chrome sees them. A standalone build goes to a staging folder first and is swapped in only if
it is complete. If a build fails, the last good standalone build is restored, so the extension keeps working.

## Things to know

- Load the extension from `.wxt-me/chrome-mv3`. If you loaded it from `.output/chrome-mv3` before, that is a different
  extension ID with separate storage.
- `chrome.storage.local`, `chrome.storage.sync` and IndexedDB are kept. `chrome.storage.session` and alarms are cleared on
  every reload, and `runtime.onInstalled` fires with `reason: "update"` on every switch.
- When the WXT dev server starts, WXT reloads open tabs that match your content scripts.
- Developer mode must stay on, or Chrome disables unpacked extensions.
- If an extension crashes on startup, Chrome cannot be told to reload it from outside. wxt-me puts the last good build
  back and asks you to press reload in `chrome://extensions`.
- If `wxt-me dev` is cut off without Ctrl+C (you close the terminal or quit your editor, or the process is killed), a
  background process puts the last good build back and then builds the current source. Its output is in
  `.wxt-me/recover.log`. If you run `wxt-me dev` again meanwhile, it waits for that to finish.
- Only Chrome and Chromium are supported (`-b firefox` and friends are rejected), with one browser profile.

## Uninstall

```bash
# macOS
rm -rf ~/Library/Application\ Support/wxt-me
rm ~/Library/Application\ Support/Google/Chrome/NativeMessagingHosts/dev.wxt_me.host.json

# Linux
rm -rf "${XDG_DATA_HOME:-$HOME/.local/share}/wxt-me"
rm "${CHROME_CONFIG_HOME:-${XDG_CONFIG_HOME:-$HOME/.config}}/google-chrome/NativeMessagingHosts/dev.wxt_me.host.json"
```

If you use Chromium, also remove `dev.wxt_me.host.json` from its `NativeMessagingHosts` folder (`~/Library/Application
Support/Chromium` on macOS, `~/.config/chromium` on Linux).

Then remove WXT Me Companion in `chrome://extensions`, restore your `dev` script to `wxt`, and delete `.wxt-me/`.

## Development

```bash
bun install
bun run build          # Companion, then the wxt-me package
bun run test           # unit + integration
bun run test:e2e       # Playwright Chromium with the real native host
bun run lint           # Biome lint + format check (lint:fix to apply)
```

## License

MIT
