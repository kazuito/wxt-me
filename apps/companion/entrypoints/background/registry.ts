import type { TargetRecord } from "../../../../packages/wxt-me/src/protocol/index.ts";

type Targets = Record<string, TargetRecord>;

export async function loadTargets(): Promise<Targets> {
  const { targets } = await browser.storage.local.get("targets");
  return (targets as Targets | undefined) ?? {};
}

let writes: Promise<void> = Promise.resolve();

function updateTargets(change: (targets: Targets) => void): Promise<void> {
  const next = writes.then(async () => {
    const targets = await loadTargets();
    change(targets);
    await browser.storage.local.set({ targets });
  });
  writes = next.catch(() => {});
  return next;
}

export function saveTarget(record: TargetRecord): Promise<void> {
  return updateTargets((targets) => {
    for (const [projectId, target] of Object.entries(targets)) {
      if (target.extensionId === record.extensionId) delete targets[projectId];
    }
    targets[record.projectId] = record;
  });
}

export function removeTarget(projectId: string): Promise<void> {
  return updateTargets((targets) => {
    delete targets[projectId];
  });
}

let installIdPromise: Promise<string> | undefined;

export function getInstallId(): Promise<string> {
  installIdPromise ??= readOrCreateInstallId();
  return installIdPromise;
}

async function readOrCreateInstallId(): Promise<string> {
  const { installId } = await browser.storage.local.get("installId");
  if (typeof installId === "string") return installId;
  const alphabet = "abcdefghijklmnopqrstuvwxyz0123456789";
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  const created = Array.from(bytes, (byte) => alphabet[byte % alphabet.length]).join("");
  await browser.storage.local.set({ installId: created });
  return created;
}
