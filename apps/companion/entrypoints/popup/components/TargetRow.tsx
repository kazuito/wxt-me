import { Collapsible } from "@base-ui/react/collapsible";
import type { TargetRecord } from "../../../../../packages/wxt-me/src/protocol/index.ts";
import type { RunAction } from "../hooks/useCompanion.ts";
import { forgetTarget } from "../lib/companion.ts";
import { formatAgo } from "../lib/format.ts";
import {
  enableExtension,
  getTargetState,
  type InstalledInfo,
  needsAttention,
  openExtensionPage,
  targetStateLabel,
} from "../lib/targets.ts";
import { ActionButton } from "./ui/ActionButton.tsx";
import { Chevron } from "./ui/Chevron.tsx";
import { ExtensionIcon } from "./ui/ExtensionIcon.tsx";
import { StatusDot } from "./ui/StatusDot.tsx";

interface TargetRowProps {
  target: TargetRecord;
  installed: InstalledInfo | null | undefined;
  now: number;
  busy: boolean;
  run: RunAction;
}

export function TargetRow({ target, installed, now, busy, run }: TargetRowProps) {
  const state = getTargetState(target, installed);
  const attention = needsAttention(state);
  const name = installed?.name ?? target.extensionId;

  return (
    <li>
      <Collapsible.Root>
        <Collapsible.Trigger className="group flex w-full items-center gap-3 px-4 py-2 text-left hover:bg-surface-hover focus-visible:-outline-offset-2">
          <ExtensionIcon src={installed?.iconUrl} />
          <span className="min-w-0 flex-1">
            <span className="block truncate" title={name}>
              {name}
            </span>
            <span className="flex items-center gap-1.5 text-label text-fg-secondary">
              {attention && <StatusDot small tone={state === "missing" ? "error" : "warning"} />}
              <span className={attention ? "text-fg" : undefined}>{targetStateLabel[state]}</span>
              <span aria-hidden>·</span>
              <span className="tabular-nums">{formatAgo(now - target.lastSeen)}</span>
            </span>
          </span>
          <Chevron className="text-fg-secondary transition-transform group-data-panel-open:rotate-90 motion-reduce:transition-none" />
        </Collapsible.Trigger>
        <Collapsible.Panel className="px-4 pt-1 pb-3">
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-label">
            <Detail label="Extension" value={target.extensionId} mono />
            <Detail label="Project" value={target.projectId} mono />
            <Detail label="Build" value={target.buildId} mono />
            <Detail label="Last seen" value={new Date(target.lastSeen).toLocaleString()} />
          </dl>
          <div className="mt-3 flex flex-wrap gap-2">
            {state === "disabled" && (
              <ActionButton primary disabled={busy} onClick={() => run(() => enableExtension(target.extensionId))}>
                Enable extension
              </ActionButton>
            )}
            {state === "missing" ? (
              <ActionButton disabled={busy} onClick={() => run(() => forgetTarget(target.projectId))}>
                Remove from list
              </ActionButton>
            ) : (
              <ActionButton onClick={() => void openExtensionPage(target.extensionId)}>Open in Extensions</ActionButton>
            )}
          </div>
        </Collapsible.Panel>
      </Collapsible.Root>
    </li>
  );
}

function Detail({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  return (
    <>
      <dt className="text-fg-secondary">{label}</dt>
      <dd className={`min-w-0 break-all ${mono ? "font-mono" : "tabular-nums"}`}>{value}</dd>
    </>
  );
}
