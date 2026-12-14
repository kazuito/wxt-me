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

if key="$(plutil -extract key raw -o - "$target/manifest.json" 2>/dev/null)"; then
  extension_id="$(printf '%s' "$key" | base64 -D | shasum -a 256)"
else
  extension_id="$(printf '%s' "$target" | shasum -a 256)"
fi
extension_id="$(printf '%s' "${extension_id:0:32}" | tr '0-9a-f' 'a-p')"

saved_clipboard="$(pbpaste 2>/dev/null || true)"
restore_clipboard() { printf '%s' "$saved_clipboard" | pbcopy; }
trap restore_clipboard EXIT
printf '%s' "$target" | pbcopy

osascript -l JavaScript - "${CHROME_APP:-Google Chrome}" "$extension_id" "$target" <<'EOF'
ObjC.import("AppKit");
ObjC.bindFunction("AXUIElementCreateApplication", ["id", ["int"]]);
ObjC.bindFunction("AXUIElementCopyAttributeValue", ["int", ["id", "id", "id *"]]);
ObjC.bindFunction("AXUIElementSetAttributeValue", ["int", ["id", "id", "id"]]);
ObjC.bindFunction("AXUIElementPerformAction", ["int", ["id", "id"]]);

const se = Application("System Events");
const KEY_SPACE = 49;
const KEY_RETURN = 36;
const KEY_ESCAPE = 53;
const KEY_A = 0;
const KEY_G = 5;
const KEY_V = 9;

function attr(el, name) {
  const ref = Ref();
  return $.AXUIElementCopyAttributeValue(el, $(name), ref) === 0 ? ref[0] : null;
}

function value(el, name) {
  const raw = attr(el, name);
  return raw ? ObjC.unwrap(raw) : null;
}

function children(el) {
  const list = attr(el, "AXChildren");
  const result = [];
  if (list) for (let i = 0; i < list.count; i++) result.push(list.objectAtIndex(i));
  return result;
}

function find(root, predicate) {
  if (!root) return null;
  if (predicate(root)) return root;
  for (const child of children(root)) {
    const hit = find(child, predicate);
    if (hit) return hit;
  }
  return null;
}

function waitFor(what, check, timeoutMs = 10000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const result = check();
    if (result) return result;
    delay(0.05);
  }
  throw new Error(`Timed out waiting for ${what}`);
}

const byDomId = (id) => (el) => value(el, "AXDOMIdentifier") === id;
const byIdentifier = (id) => (el) => value(el, "AXIdentifier") === id;

function run([appName, extensionId, target]) {
  const chrome = Application(appName);
  chrome.activate();
  if (chrome.windows.length === 0) chrome.Window().make();
  const win = chrome.windows[0];
  win.tabs.push(chrome.Tab({ url: "chrome://extensions" }));
  win.activeTabIndex = win.tabs.length;

  const running = $.NSRunningApplication.runningApplicationsWithBundleIdentifier(chrome.id()).firstObject;
  const app = $.AXUIElementCreateApplication(running.processIdentifier);
  const frontWindow = () => attr(app, "AXMainWindow");
  const focused = () => attr(app, "AXFocusedUIElement");
  const sheet = () => children(frontWindow()).find((el) => value(el, "AXRole") === "AXSheet") ?? null;

  function press(el) {
    if ($.AXUIElementSetAttributeValue(el, $("AXFocused"), $.NSNumber.numberWithBool(true)) !== 0) {
      throw new Error("Could not focus the button. Does this app have Accessibility permission?");
    }
    waitFor("the button to take focus", () => value(el, "AXFocused") === true);
    se.keyCode(KEY_SPACE);
  }

  const devMode = waitFor("the Developer mode switch", () => find(frontWindow(), byDomId("devMode")), 20000);
  let loadUnpacked = find(frontWindow(), byDomId("loadUnpacked"));
  if (!loadUnpacked) {
    press(devMode);
    loadUnpacked = waitFor("the Load unpacked button", () => find(frontWindow(), byDomId("loadUnpacked")));
  }

  press(loadUnpacked);
  const dialog = waitFor("the folder dialog", sheet);
  const selectButton = waitFor("the Select button", () => find(dialog, byIdentifier("OKButton")));
  const selectEnabled = () => value(selectButton, "AXEnabled") === true;

  try {
    se.keyCode(KEY_G, { using: ["command down", "shift down"] });
    const field = waitFor("the Go to Folder field", () => {
      const el = focused();
      return !selectEnabled() && el && value(el, "AXRole") === "AXTextField" ? el : null;
    });
    se.keyCode(KEY_A, { using: "command down" });
    se.keyCode(KEY_V, { using: "command down" });
    waitFor("the path to be pasted", () => value(field, "AXValue") === target);
    se.keyCode(KEY_RETURN);
    waitFor("the folder to open", selectEnabled);
    $.AXUIElementPerformAction(selectButton, $("AXPress"));
    waitFor("the folder dialog to close", () => !sheet(), 5000);
  } catch (error) {
    if (sheet()) se.keyCode(KEY_ESCAPE);
    if (sheet()) se.keyCode(KEY_ESCAPE);
    throw error;
  }

  waitFor(
    `extension ${extensionId} in the list`,
    () => find(frontWindow(), (el) => String(value(el, "AXValue") ?? "").includes(extensionId)),
    15000,
  );
  return `Loaded ${extensionId}`;
}
EOF
