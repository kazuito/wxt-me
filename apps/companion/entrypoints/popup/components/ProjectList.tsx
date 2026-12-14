import { useState } from "react";
import type { TargetRecord } from "../../../../../packages/wxt-me/src/protocol/index.ts";
import type { RunAction } from "../hooks/useCompanion.ts";
import { filterTargets, type Installed } from "../lib/targets.ts";
import { TargetRow } from "./TargetRow.tsx";
import { ActionButton } from "./ui/ActionButton.tsx";
import { Code } from "./ui/Code.tsx";

const FILTER_THRESHOLD = 6;

interface ProjectListProps {
  targets?: TargetRecord[];
  installed: Installed;
  now: number;
  busy: boolean;
  run: RunAction;
  onRescan: () => void;
}

export function ProjectList({ targets, installed, now, busy, run, onRescan }: ProjectListProps) {
  const [query, setQuery] = useState("");
  const showFilter = (targets?.length ?? 0) > FILTER_THRESHOLD;
  const visible = targets && (showFilter ? filterTargets(targets, installed, query) : targets);

  return (
    <section aria-labelledby="projects-heading" className="flex min-h-0 flex-1 flex-col border-t border-line">
      <div className="flex shrink-0 items-center justify-between gap-3 px-4 pt-4 pb-2">
        <h2 id="projects-heading" className="font-heading">
          Projects
          {targets && <span className="ml-2 text-fg-secondary tabular-nums">{targets.length}</span>}
        </h2>
        <ActionButton disabled={busy} onClick={onRescan}>
          {busy ? "Scanning…" : "Rescan"}
        </ActionButton>
      </div>

      {showFilter && (
        <div className="shrink-0 px-4 pb-2">
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Filter by name or ID"
            aria-label="Filter projects"
            className="h-7 w-full rounded-control border border-line-strong bg-surface px-2.5 text-label placeholder:text-fg-secondary"
          />
        </div>
      )}

      {!visible ? null : visible.length ? (
        <ul className="min-h-0 overflow-y-auto overscroll-contain pb-2 [scrollbar-width:thin]">
          {visible.map((target) => (
            <TargetRow
              key={target.projectId}
              target={target}
              installed={installed[target.extensionId]}
              now={now}
              busy={busy}
              run={run}
            />
          ))}
        </ul>
      ) : targets?.length ? (
        <p className="px-4 pb-4 wrap-anywhere text-fg-secondary">No projects match “{query}”.</p>
      ) : (
        <p className="px-4 pb-4 text-fg-secondary">
          No projects yet. Run <Code>wxt-me dev</Code> in a WXT project, then load its <Code>.wxt-me/chrome-mv3</Code>{" "}
          folder as an unpacked extension.
        </p>
      )}
    </section>
  );
}
