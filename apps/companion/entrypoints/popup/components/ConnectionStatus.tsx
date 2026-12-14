import type { UiStatus } from "../lib/companion.ts";
import { ActionButton } from "./ui/ActionButton.tsx";
import { Code } from "./ui/Code.tsx";
import { StatusLine } from "./ui/StatusDot.tsx";

interface ConnectionStatusProps {
  status?: UiStatus;
  failure?: string;
  busy: boolean;
  onReconnect: () => void;
}

export function ConnectionStatus({ status, failure, busy, onReconnect }: ConnectionStatusProps) {
  if (failure && !status) {
    return (
      <section className="px-4 pb-4">
        <StatusLine tone="error">Companion background is not responding</StatusLine>
        <p className="mt-1 pl-4 text-label text-fg-secondary">{failure}</p>
      </section>
    );
  }
  if (!status) {
    return (
      <section className="px-4 pb-4">
        <StatusLine tone="neutral">Checking native host…</StatusLine>
      </section>
    );
  }
  if (status.connected) {
    return (
      <section className="px-4 pb-4">
        <StatusLine tone="success">Connected to the native host</StatusLine>
      </section>
    );
  }
  return (
    <section className="px-4 pb-4">
      <StatusLine tone="error">Native host is not connected</StatusLine>
      <div className="mt-1 space-y-3 pl-4">
        {status.lastError && <p className="text-label text-fg-secondary">{status.lastError}</p>}
        <p className="text-fg-secondary">
          Run <Code>wxt-me setup</Code> in your project, then reconnect.
        </p>
        <ActionButton primary disabled={busy} onClick={onReconnect}>
          {busy ? "Reconnecting…" : "Reconnect"}
        </ActionButton>
      </div>
    </section>
  );
}
