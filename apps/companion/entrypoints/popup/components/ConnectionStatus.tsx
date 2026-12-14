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
      <section className="shrink-0 px-4 pb-4">
        <StatusLine tone="error">Companion background is not responding</StatusLine>
        <div className="pl-4">
          <ErrorDetail>{failure}</ErrorDetail>
        </div>
      </section>
    );
  }
  if (!status) {
    return (
      <section className="shrink-0 px-4 pb-4">
        <StatusLine tone="neutral">Checking native host…</StatusLine>
      </section>
    );
  }
  if (status.connected) {
    return (
      <section className="shrink-0 px-4 pb-4">
        <StatusLine tone="success">Connected to the native host</StatusLine>
      </section>
    );
  }
  return (
    <section className="shrink-0 px-4 pb-4">
      <StatusLine tone="error">Native host is not connected</StatusLine>
      <div className="mt-1 space-y-3 pl-4">
        {status.lastError && <ErrorDetail>{status.lastError}</ErrorDetail>}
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

function ErrorDetail({ children }: { children: string }) {
  return (
    <p title={children} className="mt-1 line-clamp-3 text-label wrap-anywhere text-fg-secondary">
      {children}
    </p>
  );
}
