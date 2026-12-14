import { Button } from "@base-ui/react/button";
import { Collapsible } from "@base-ui/react/collapsible";
import { useCallback, useEffect, useState } from "react";
import type { StatusResult, TargetRecord } from "../../../../packages/wxt-me/src/protocol/index.ts";

interface UiStatus extends StatusResult {
  connected: boolean;
  lastError?: string;
}

interface InstalledInfo {
  name: string;
  enabled: boolean;
}

export function App() {
  const [status, setStatus] = useState<UiStatus>();
  const [installed, setInstalled] = useState<Record<string, InstalledInfo>>({});
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    const next = (await browser.runtime.sendMessage({ type: "ui-status" })) as UiStatus;
    setStatus(next);
    const entries = await Promise.all(
      next.targets.map(async (target) => {
        try {
          const info = await browser.management.get(target.extensionId);
          return [target.extensionId, { name: info.name, enabled: info.enabled }] as const;
        } catch {
          return undefined;
        }
      }),
    );
    setInstalled(Object.fromEntries(entries.filter((entry) => entry !== undefined)));
  }, []);

  useEffect(() => {
    void refresh();
    const timer = setInterval(refresh, 2000);
    return () => clearInterval(timer);
  }, [refresh]);

  const rescan = async () => {
    setBusy(true);
    await browser.runtime.sendMessage({ type: "ui-connect" });
    await browser.runtime.sendMessage({ type: "ui-rescan" });
    await refresh();
    setBusy(false);
  };

  return (
    <main className="w-80 bg-white p-4 text-sm text-neutral-900 dark:bg-neutral-950 dark:text-neutral-100">
      <header className="mb-3 flex items-center justify-between">
        <h1 className="font-semibold">WXT Me Companion</h1>
        <span className="text-xs text-neutral-500">v{status?.companionVersion}</span>
      </header>

      <section className="mb-3 flex items-center gap-2 rounded-md border border-neutral-200 px-3 py-2 dark:border-neutral-800">
        <span className={`size-2 rounded-full ${status?.connected ? "bg-emerald-500" : "bg-red-500"}`} />
        <span>{status?.connected ? "Native host connected" : "Native host disconnected"}</span>
      </section>
      {!status?.connected && status?.lastError && (
        <p className="mb-3 text-xs text-red-600 dark:text-red-400">
          {status.lastError}. Run <code className="font-mono">npx wxt-me setup</code>.
        </p>
      )}

      <h2 className="mb-2 text-xs font-medium tracking-wide text-neutral-500 uppercase">Projects</h2>
      {status?.targets.length ? (
        <ul className="mb-3 space-y-2">
          {status.targets.map((target) => (
            <TargetRow key={target.projectId} target={target} installed={installed[target.extensionId]} />
          ))}
        </ul>
      ) : (
        <p className="mb-3 text-xs text-neutral-500">No projects yet. Load a wxt-me build as an unpacked extension.</p>
      )}

      <Button
        disabled={busy}
        onClick={rescan}
        className="h-8 w-full rounded-md border border-neutral-300 text-sm hover:not-data-disabled:bg-neutral-100 data-disabled:opacity-50 dark:border-neutral-700 dark:hover:not-data-disabled:bg-neutral-800"
      >
        {busy ? "Scanning…" : "Reconnect & rescan"}
      </Button>

      <p className="mt-3 text-[11px] text-neutral-500">Install ID {status?.installId}</p>
    </main>
  );
}

function TargetRow({ target, installed }: { target: TargetRecord; installed?: InstalledInfo }) {
  const isDev = target.kind === "development";
  return (
    <li className="rounded-md border border-neutral-200 dark:border-neutral-800">
      <Collapsible.Root>
        <Collapsible.Trigger className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left">
          <span className="truncate">{installed?.name ?? target.extensionId}</span>
          <span
            className={`shrink-0 rounded px-1.5 py-0.5 text-[11px] ${
              !installed?.enabled
                ? "bg-red-100 text-red-700 dark:bg-red-950 dark:text-red-300"
                : isDev
                  ? "bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300"
                  : "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300"
            }`}
          >
            {!installed?.enabled ? "disabled" : isDev ? "dev" : "standalone"}
          </span>
        </Collapsible.Trigger>
        <Collapsible.Panel className="space-y-0.5 border-t border-neutral-200 px-3 py-2 font-mono text-[11px] text-neutral-500 dark:border-neutral-800">
          <div>id {target.extensionId}</div>
          <div>project {target.projectId}</div>
          <div>build {target.buildId}</div>
          <div>seen {new Date(target.lastSeen).toLocaleString()}</div>
        </Collapsible.Panel>
      </Collapsible.Root>
    </li>
  );
}
