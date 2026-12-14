import type { TargetRecord } from "../../../../../packages/wxt-me/src/protocol/index.ts";

export interface InstalledInfo {
  name: string;
  enabled: boolean;
}

export type Installed = Record<string, InstalledInfo | null>;

export type TargetState = "development" | "standalone" | "disabled" | "missing";

export const targetStateLabel: Record<TargetState, string> = {
  development: "Dev server",
  standalone: "Standalone build",
  disabled: "Disabled",
  missing: "Not installed",
};

export function getTargetState(target: TargetRecord, installed: InstalledInfo | null | undefined): TargetState {
  if (installed === null) return "missing";
  if (installed && !installed.enabled) return "disabled";
  return target.kind;
}

export function needsAttention(state: TargetState): boolean {
  return state === "missing" || state === "disabled";
}

export async function lookupInstalled(targets: TargetRecord[]): Promise<Installed> {
  const entries = await Promise.all(
    targets.map(async (target) => {
      try {
        const info = await browser.management.get(target.extensionId);
        return [target.extensionId, { name: info.name, enabled: info.enabled }] as const;
      } catch {
        return [target.extensionId, null] as const;
      }
    }),
  );
  return Object.fromEntries(entries);
}

export function sortByLastSeen(targets: TargetRecord[]): TargetRecord[] {
  return [...targets].sort((a, b) => b.lastSeen - a.lastSeen);
}

export function enableExtension(extensionId: string): Promise<void> {
  return browser.management.setEnabled(extensionId, true);
}

export function openExtensionPage(extensionId: string): Promise<unknown> {
  return browser.tabs.create({ url: `chrome://extensions/?id=${extensionId}` });
}
