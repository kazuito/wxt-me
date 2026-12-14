#!/usr/bin/env bash
set -euo pipefail

usage() {
  cat <<EOF
Usage: $(basename "$0") <extension-dir>

Loads an unpacked extension into Google Chrome by driving chrome://extensions with System Events:
turns on Developer mode if needed, presses "Load unpacked" and picks the folder in the file dialog.

Environment:
  CHROME_APP  Application name to drive (default: Google Chrome)

The app running this script needs Accessibility permission (System Settings → Privacy & Security).
EOF
}

case "${1:-}" in
  -h | --help) usage; exit 0 ;;
  "") usage >&2; exit 1 ;;
esac

if [[ "$(uname)" != "Darwin" ]]; then
  echo "This script only runs on macOS." >&2
  exit 1
fi

target="$1"

if [[ ! -f "$target/manifest.json" ]]; then
  echo "No manifest.json in $target" >&2
  exit 1
fi
target="$(cd "$target" && pwd -P)"

extension_id="$(
  node -e '
    const { createHash } = require("node:crypto");
    const { readFileSync } = require("node:fs");
    const dir = process.argv[1];
    const { key } = JSON.parse(readFileSync(`${dir}/manifest.json`, "utf8"));
    const source = key ? Buffer.from(key, "base64") : Buffer.from(dir);
    const hex = createHash("sha256").update(source).digest("hex").slice(0, 32);
    console.log([...hex].map((c) => String.fromCharCode(97 + Number.parseInt(c, 16))).join(""));
  ' "$target"
)"

saved_clipboard="$(pbpaste 2>/dev/null || true)"
restore_clipboard() { printf '%s' "$saved_clipboard" | pbcopy; }
trap restore_clipboard EXIT
printf '%s' "$target" | pbcopy

osascript -l JavaScript - "${CHROME_APP:-Google Chrome}" "$extension_id" <<'EOF'
const se = Application("System Events");

function attr(el, name) {
  try {
    return el.attributes.byName(name).value();
  } catch {
    return null;
  }
}

function find(root, predicate, depth = 0) {
  if (depth > 40) return null;
  if (predicate(root)) return root;
  let children = [];
  try {
    children = root.uiElements();
  } catch {}
  for (const child of children) {
    const hit = find(child, predicate, depth + 1);
    if (hit) return hit;
  }
  return null;
}

function waitFor(what, check, timeoutMs = 10000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const result = check();
    if (result) return result;
    delay(0.2);
  }
  throw new Error(`Timed out waiting for ${what}`);
}

const byDomId = (id) => (el) => attr(el, "AXDOMIdentifier") === id;
const byIdentifier = (id) => (el) => attr(el, "AXIdentifier") === id;
const KEY_SPACE = 49;
const KEY_RETURN = 36;
const KEY_ESCAPE = 53;
const KEY_A = 0;
const KEY_G = 5;
const KEY_V = 9;

function run([appName, extensionId]) {
  const chrome = Application(appName);
  chrome.activate();
  if (chrome.windows.length === 0) chrome.Window().make();
  const win = chrome.windows[0];
  win.tabs.push(chrome.Tab({ url: "chrome://extensions" }));
  win.activeTabIndex = win.tabs.length;

  const proc = waitFor(`${appName} process`, () => {
    const matches = se.processes.whose({ bundleIdentifier: chrome.id() });
    return matches.length > 0 ? matches[0] : null;
  });
  const frontWindow = () => proc.windows[0];

  function press(el) {
    chrome.activate();
    delay(0.2);
    el.focused = true;
    delay(0.2);
    se.keyCode(KEY_SPACE);
  }

  const devMode = waitFor("the Developer mode switch", () => find(frontWindow(), byDomId("devMode")), 20000);
  let loadUnpacked = find(frontWindow(), byDomId("loadUnpacked"));
  if (!loadUnpacked) {
    press(devMode);
    loadUnpacked = waitFor("the Load unpacked button", () => find(frontWindow(), byDomId("loadUnpacked")));
  }

  press(loadUnpacked);
  const dialog = waitFor("the folder dialog", () => (frontWindow().sheets.length > 0 ? frontWindow().sheets[0] : null));
  const selectButton = waitFor("the Select button", () => find(dialog, byIdentifier("OKButton")));

  try {
    se.keyCode(KEY_G, { using: ["command down", "shift down"] });
    waitFor("the Go to Folder field", () => !selectButton.enabled());
    delay(0.3);
    se.keyCode(KEY_A, { using: "command down" });
    se.keyCode(KEY_V, { using: "command down" });
    delay(0.5);
    se.keyCode(KEY_RETURN);
    waitFor("the folder to open", () => selectButton.enabled());
    delay(0.3);
    selectButton.actions.byName("AXPress").perform();
    waitFor("the folder dialog to close", () => frontWindow().sheets.length === 0, 5000);
  } catch (error) {
    se.keyCode(KEY_ESCAPE);
    delay(0.3);
    se.keyCode(KEY_ESCAPE);
    throw error;
  }

  waitFor(
    `extension ${extensionId} in the list`,
    () => find(frontWindow(), (el) => String(attr(el, "AXValue") ?? "").includes(extensionId)),
    15000,
  );
  return `Loaded ${extensionId}`;
}
EOF
