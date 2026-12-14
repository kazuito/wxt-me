import {
  type BuildMeta,
  COMPANION_ID,
  isTargetMessage,
  NAMESPACE,
  PROTOCOL_VERSION,
  type TargetHello,
} from "../protocol/index.ts";

declare const chrome: any;

let started = false;

export function startReloadRuntime(meta: BuildMeta): void {
  if (started || typeof chrome === "undefined" || !chrome.runtime?.onMessageExternal) return;
  started = true;

  const hello: TargetHello = { ns: NAMESPACE, type: "hello", protocolVersion: PROTOCOL_VERSION, ...meta };

  chrome.runtime.onMessageExternal.addListener(
    (message: unknown, sender: { id?: string }, sendResponse: (response: unknown) => void) => {
      if (sender.id !== COMPANION_ID || !isTargetMessage(message)) return false;
      if (message.protocolVersion !== PROTOCOL_VERSION) {
        sendResponse({ ok: false, error: "protocol-mismatch", protocolVersion: PROTOCOL_VERSION });
        return false;
      }
      if (message.type === "ping") {
        sendResponse(hello);
        return false;
      }
      if (message.type === "reload") {
        if ((message as { projectId?: unknown }).projectId !== meta.projectId) {
          sendResponse({ ok: false, error: "project-mismatch" });
          return false;
        }
        sendResponse({ ok: true, buildId: meta.buildId });
        setTimeout(() => chrome.runtime.reload(), 0);
        return false;
      }
      return false;
    },
  );

  chrome.runtime.sendMessage(COMPANION_ID, hello).catch(() => {});
}
