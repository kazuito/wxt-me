import { ConnectionStatus } from "./components/ConnectionStatus.tsx";
import { ProjectList } from "./components/ProjectList.tsx";
import { useCompanion } from "./hooks/useCompanion.ts";
import { reconnectAndRescan } from "./lib/companion.ts";
import { sortByLastSeen } from "./lib/targets.ts";

export function App() {
  const { status, installed, failure, busy, now, run } = useCompanion();
  const rescan = () => run(reconnectAndRescan);

  return (
    <main className="flex w-[360px] flex-col text-sm text-fg">
      <header className="flex items-baseline justify-between gap-3 px-4 pt-4 pb-3">
        <h1 className="text-base font-heading">WXT Me Companion</h1>
        {status && <span className="text-label text-fg-secondary tabular-nums">v{status.companionVersion}</span>}
      </header>

      <ConnectionStatus status={status} failure={failure} busy={busy} onReconnect={rescan} />

      <ProjectList
        targets={status && sortByLastSeen(status.targets)}
        installed={installed}
        now={now}
        busy={busy}
        run={run}
        onRescan={rescan}
      />

      {status && (
        <footer className="flex items-baseline justify-between gap-3 border-t border-line bg-surface-secondary px-4 py-3 text-label text-fg-secondary">
          <span>Install ID</span>
          <span className="font-mono select-all">{status.installId}</span>
        </footer>
      )}
    </main>
  );
}
