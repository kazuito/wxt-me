#!/usr/bin/env bash
set -euo pipefail

usage() {
  cat <<EOF
Usage: $(basename "$0") [--skip-loaded] <extension-dir>

Loads an unpacked extension into Google Chrome by driving chrome://extensions through the accessibility API:
turns on Developer mode if needed, presses "Load unpacked" and picks the folder in the file dialog.
Chrome is started if it is not running.

Options:
  --skip-loaded  Do nothing if chrome://extensions already lists the extension, turned on, with the same ID and version

Environment:
  CHROME_APP  Application name or .app path to drive (default: Google Chrome)

The app running this script needs Accessibility permission (System Settings → Privacy & Security).
EOF
}

skip_loaded=
if [[ "${1:-}" == "--skip-loaded" ]]; then
  skip_loaded=1
  shift
fi

case "${1:-}" in
  -h | --help) usage; exit 0 ;;
  "") usage >&2; exit 1 ;;
esac
if [[ $# -gt 1 ]]; then
  usage >&2
  exit 1
fi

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
manifest="$target/manifest.json"

if key="$(plutil -extract key raw -o - "$manifest" 2>/dev/null)"; then
  if ! decoded_hash="$(printf '%s' "$key" | base64 -D 2>/dev/null | shasum -a 256)" || [[ -z "$key" ]]; then
    echo "The \"key\" in $manifest is not valid base64." >&2
    exit 1
  fi
  extension_id="$decoded_hash"
elif ! plutil -convert json -o /dev/null "$manifest" 2>/dev/null && grep -q '"key"' "$manifest"; then
  echo "Could not parse $manifest to read its \"key\", so the extension ID is unknown." >&2
  exit 1
else
  extension_id="$(printf '%s' "$target" | shasum -a 256)"
fi
extension_id="$(printf '%s' "${extension_id:0:32}" | tr '0-9a-f' 'a-p')"

skip_version=
if [[ -n "$skip_loaded" ]]; then
  skip_version="$(plutil -extract version_name raw -o - "$manifest" 2>/dev/null)" ||
    skip_version="$(plutil -extract version raw -o - "$manifest" 2>/dev/null)" || skip_version=
fi

exec osascript -l JavaScript - "${CHROME_APP:-Google Chrome}" "$extension_id" "$target" "$skip_version" <<'EOF'
ObjC.import("AppKit");
ObjC.import("stdlib");
ObjC.bindFunction("AXIsProcessTrusted", ["bool", []]);
ObjC.bindFunction("AXUIElementCreateApplication", ["id", ["int"]]);
ObjC.bindFunction("AXUIElementCopyAttributeValue", ["int", ["id", "id", "id *"]]);
ObjC.bindFunction("AXUIElementSetAttributeValue", ["int", ["id", "id", "id"]]);
ObjC.bindFunction("AXUIElementPerformAction", ["int", ["id", "id"]]);
ObjC.bindFunction("CFEqual", ["bool", ["id", "id"]]);

const se = Application("System Events");
const KEY_SPACE = 49;
const KEY_RETURN = 36;
const KEY_ESCAPE = 53;
const KEY_G = 5;

function attr(el, name) {
  if (!el) return null;
  const ref = Ref();
  return $.AXUIElementCopyAttributeValue(el, $(name), ref) === 0 ? ref[0] : null;
}

function value(el, name) {
  const raw = attr(el, name);
  return raw ? ObjC.unwrap(raw) : null;
}

function setValue(el, name, raw) {
  return $.AXUIElementSetAttributeValue(el, $(name), raw) === 0;
}

function list(raw) {
  const result = [];
  if (raw) for (let i = 0; i < raw.count; i++) result.push(raw.objectAtIndex(i));
  return result;
}

const children = (el) => list(attr(el, "AXChildren"));
const same = (a, b) => Boolean(a && b && $.CFEqual(a, b));

function find(root, predicate) {
  if (!root) return null;
  if (predicate(root)) return root;
  for (const child of children(root)) {
    const hit = find(child, predicate);
    if (hit) return hit;
  }
  return null;
}

function flatten(root, result = []) {
  result.push(root);
  for (const child of children(root)) flatten(child, result);
  return result;
}

function poll(check, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const result = check();
    if (result || Date.now() >= deadline) return result;
    delay(0.05);
  }
}

function waitFor(what, check, timeoutMs = 10000) {
  const result = poll(check, timeoutMs);
  if (!result) throw new Error(`Timed out waiting for ${what}.`);
  return result;
}

const byDomId = (id) => (el) => value(el, "AXDOMIdentifier") === id;
const byIdentifier = (id) => (el) => value(el, "AXIdentifier") === id;
const byRole = (role) => (el) => value(el, "AXRole") === role;

function install(appName, extensionId, target, skipVersion) {
  if (!$.AXIsProcessTrusted()) {
    throw new Error(
      "The app running this script has no Accessibility permission (System Settings → Privacy & Security → Accessibility).",
    );
  }

  let chrome;
  try {
    chrome = Application(appName);
  } catch {
    throw new Error(`Application not found: ${appName}`);
  }
  const wasRunning = chrome.running();
  if (!wasRunning && !$.NSWorkspace.sharedWorkspace.launchApplication(appName)) {
    throw new Error(`Could not launch ${appName}.`);
  }
  chrome.activate();
  const bundleId = chrome.id();
  const pid = waitFor(
    `${chrome.name()} to start`,
    () => {
      const instances = list($.NSRunningApplication.runningApplicationsWithBundleIdentifier(bundleId))
        .filter((instance) => instance.activationPolicy === $.NSApplicationActivationPolicyRegular)
        .map((instance) => instance.processIdentifier);
      if (instances.length === 1) return instances[0];
      return instances.find((id) => value($.AXUIElementCreateApplication(id), "AXFrontmost") === true);
    },
    30000,
  );
  const app = $.AXUIElementCreateApplication(pid);
  const frontmost = () => value(app, "AXFrontmost") === true;

  const normalWindows = () => chrome.windows().filter((w) => w.mode() === "normal");
  if (!wasRunning) poll(() => normalWindows().length > 0, 5000);

  let win = null;
  for (const w of normalWindows()) {
    const index = w.tabs().findIndex((t) => t.url().startsWith("chrome://extensions"));
    if (index >= 0) {
      win = w;
      w.activeTabIndex = index + 1;
      w.tabs[index].url = "chrome://extensions";
      break;
    }
  }
  if (!win) {
    if (normalWindows().length === 0) {
      chrome.Window().make();
      waitFor("a browser window", () => normalWindows().length > 0);
    }
    win = normalWindows()[0];
    win.tabs.push(chrome.Tab({ url: "chrome://extensions" }));
    win.activeTabIndex = win.tabs.length;
  }
  if (win.minimized()) win.minimized = false;
  win.index = 1;
  chrome.activate();

  const sheetOf = (w) => children(w).find(byRole("AXSheet")) ?? null;
  const pageWindow = waitFor(
    "chrome://extensions to load",
    () => {
      const title = win.name();
      return list(attr(app, "AXWindows")).find(
        (w) => String(value(w, "AXTitle") ?? "").startsWith(title) && find(w, byDomId("devMode")),
      );
    },
    30000,
  );
  if (sheetOf(pageWindow)) {
    throw new Error("A dialog is already open in the Chrome window. Close it and run again.");
  }

  const pageFocused = (w) => same(w, pageWindow);
  const dialogFocused = (w) => value(w, "AXRole") === "AXSheet" && same(attr(app, "AXMainWindow"), pageWindow);

  function sendKey(isExpected, keyCode, modifiers) {
    const focused = () => frontmost() && isExpected(attr(app, "AXFocusedWindow"));
    if (!focused()) {
      chrome.activate();
      $.AXUIElementPerformAction(pageWindow, $("AXRaise"));
      setValue(pageWindow, "AXMain", $.NSNumber.numberWithBool(true));
      waitFor(`${chrome.name()} to come to the front`, focused, 3000);
    }
    se.keyCode(keyCode, modifiers ? { using: modifiers } : {});
  }

  function press(el) {
    if (!setValue(el, "AXFocused", $.NSNumber.numberWithBool(true))) {
      throw new Error("Could not focus a button on chrome://extensions.");
    }
    waitFor("the button to take focus", () => same(attr(app, "AXFocusedUIElement"), el));
    sendKey(pageFocused, KEY_SPACE);
  }

  const findInPage = (predicate) => find(pageWindow, predicate);
  const isListed = () => findInPage((el) => String(value(el, "AXValue") ?? "").includes(extensionId));
  const isLoaded = (version) => {
    const items = flatten(findInPage(byDomId("itemsList")) ?? pageWindow).map((el) => ({
      domId: value(el, "AXDOMIdentifier"),
      text: value(el, "AXRole") === "AXStaticText" ? String(value(el, "AXValue") ?? "").trim() : null,
    }));
    const idAt = items.findIndex((item) => item.text?.includes(extensionId));
    const nameAt = items.slice(0, Math.max(idAt, 0)).findLastIndex((item) => item.domId === "name");
    if (nameAt < 0) return false;
    const nextNameAt = items.findIndex((item, index) => index > idAt && item.domId === "name");
    const isEnabled = items
      .slice(idAt, nextNameAt < 0 ? undefined : nextNameAt)
      .some((item) => item.domId === "dev-reload-button");
    const [, shownVersion] = items.slice(nameAt, idAt).filter((item) => item.text);
    return isEnabled && shownVersion?.text === version;
  };
  const loadError = () =>
    findInPage(
      (el) =>
        value(el, "AXSubrole") === "AXApplicationDialog" &&
        find(el, (text) => value(text, "AXRole") === "AXStaticText" && value(text, "AXValue") === target),
    );

  const devMode = waitFor("the Developer mode switch", () => findInPage(byDomId("devMode")));
  let loadUnpacked = findInPage(byDomId("loadUnpacked"));
  if (!loadUnpacked) {
    if (value(devMode, "AXEnabled") === false) {
      throw new Error("Developer mode is disabled, probably by a policy.");
    }
    press(devMode);
    loadUnpacked = waitFor("the Load unpacked button", () => findInPage(byDomId("loadUnpacked")));
  }
  if (skipVersion && poll(isListed, 1000) && isLoaded(skipVersion)) {
    return `Already loaded ${extensionId} ${skipVersion}`;
  }
  const wasListed = Boolean(isListed());

  press(loadUnpacked);
  const dialog = waitFor("the folder dialog", () => sheetOf(pageWindow));
  try {
    const selectButton = waitFor("the Select button", () => find(dialog, byIdentifier("OKButton")));
    const selectEnabled = () => value(selectButton, "AXEnabled") === true;

    sendKey(dialogFocused, KEY_G, ["command down", "shift down"]);
    const field = waitFor("the Go to Folder field", () => {
      const el = attr(app, "AXFocusedUIElement");
      return !selectEnabled() && value(el, "AXRole") === "AXTextField" ? el : null;
    });
    setValue(field, "AXValue", $(target));
    waitFor("the path to be entered", () => value(field, "AXValue") === target);
    const focusedField = attr(app, "AXFocusedUIElement");
    if (value(focusedField, "AXRole") !== "AXTextField" || value(focusedField, "AXValue") !== target) {
      throw new Error("The Go to Folder field lost focus.");
    }
    sendKey(dialogFocused, KEY_RETURN);
    const showsTarget = () =>
      find(dialog, (el) => {
        if (!value(el, "AXFilename")) return false;
        const url = attr(el, "AXURL");
        const path = url && ObjC.unwrap(url.filePathURL.path);
        return Boolean(path) && path.slice(0, path.lastIndexOf("/")) === target;
      });
    waitFor("the folder to open", () => selectEnabled() && showsTarget());
    $.AXUIElementPerformAction(selectButton, $("AXPress"));
    waitFor("the folder dialog to close", () => !sheetOf(pageWindow), 5000);
  } catch (error) {
    for (let i = 0; i < 3 && sheetOf(pageWindow); i++) {
      const cancel = find(sheetOf(pageWindow), byIdentifier("CancelButton"));
      if (cancel && value(cancel, "AXEnabled") === true) $.AXUIElementPerformAction(cancel, $("AXPress"));
      else if (frontmost()) se.keyCode(KEY_ESCAPE);
      poll(() => !sheetOf(pageWindow), 1000);
    }
    throw error;
  }

  const settleAt = Date.now() + (wasListed ? 1500 : 0);
  const outcome = waitFor(
    `extension ${extensionId} in the list`,
    () => {
      const error = loadError();
      if (error) return { error };
      return isListed() && Date.now() >= settleAt ? { ok: true } : null;
    },
    15000,
  );
  if (outcome.error) {
    const text = [];
    (function collect(el) {
      if (value(el, "AXRole") === "AXStaticText") text.push(value(el, "AXValue") ?? "");
      for (const child of children(el)) collect(child);
    })(outcome.error);
    throw new Error(`Chrome could not load the extension:\n${text.filter(Boolean).join("\n")}`);
  }
  return `Loaded ${extensionId}`;
}

function run([appName, extensionId, target, skipVersion]) {
  try {
    return install(appName, extensionId, target, skipVersion);
  } catch (error) {
    const message =
      error.errorNumber === -1743
        ? `Not allowed to control ${appName}. Allow it in System Settings → Privacy & Security → Automation.`
        : error.message;
    $.NSFileHandle.fileHandleWithStandardError.writeData($(`${message}\n`).dataUsingEncoding($.NSUTF8StringEncoding));
    $.exit(1);
  }
}
EOF
