import type { TargetRecord } from "../../../../../packages/wxt-me/src/protocol/index.ts";
import type { RunAction } from "../hooks/useCompanion.ts";
import type { Installed } from "../lib/targets.ts";
import { TargetRow } from "./TargetRow.tsx";
import { ActionButton } from "./ui/ActionButton.tsx";
import { Code } from "./ui/Code.tsx";

interface ProjectListProps {
  targets?: TargetRecord[];
  installed: Installed;
  now: number;
  busy: boolean;
  run: RunAction;
  onRescan: () => void;
}

export function ProjectList({ targets, installed, now, busy, run, onRescan }: ProjectListProps) {
  return (
    <section aria-labelledby="projects-heading" className="border-t border-line">
      <div className="flex items-center justify-between gap-3 px-4 pt-4 pb-2">
        <h2 id="projects-heading" className="font-heading">
          Projects
          {targets && <span className="ml-2 text-fg-secondary tabular-nums">{targets.length}</span>}
        </h2>
        <ActionButton disabled={busy} onClick={onRescan}>
          {busy ? "Scanning…" : "Rescan"}
        </ActionButton>
      </div>

      {!targets ? null : targets.length ? (
        <ul className="pb-2">
          {targets.map((target) => (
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
      ) : (
        <p className="px-4 pb-4 text-fg-secondary">
          No projects yet. Run <Code>wxt-me dev</Code> in a WXT project, then load its <Code>.wxt-me/chrome-mv3</Code>{" "}
          folder as an unpacked extension.
        </p>
      )}
    </section>
  );
}
