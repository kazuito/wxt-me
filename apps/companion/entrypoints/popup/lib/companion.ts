import type { StatusResult } from "../../../../../packages/wxt-me/src/protocol/index.ts";

export interface UiStatus extends StatusResult {
  connected: boolean;
  lastError?: string;
}

export function fetchStatus(): Promise<UiStatus> {
  return browser.runtime.sendMessage({ type: "ui-status" });
}

export function rescan(): Promise<unknown> {
  return browser.runtime.sendMessage({ type: "ui-rescan" });
}

export async function reconnectAndRescan(): Promise<void> {
  await browser.runtime.sendMessage({ type: "ui-connect" });
  await rescan();
}

export function forgetTarget(projectId: string): Promise<unknown> {
  return browser.runtime.sendMessage({ type: "ui-forget", projectId });
}
