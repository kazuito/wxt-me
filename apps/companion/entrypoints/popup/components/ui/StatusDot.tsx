import type { ReactNode } from "react";

export type Tone = "success" | "error" | "warning" | "neutral";

const toneClass: Record<Tone, string> = {
  success: "bg-success",
  error: "bg-error",
  warning: "bg-warning",
  neutral: "bg-fg-secondary",
};

export function StatusDot({ tone, small }: { tone: Tone; small?: boolean }) {
  return <span aria-hidden className={`shrink-0 rounded-full ${small ? "size-1.5" : "size-2"} ${toneClass[tone]}`} />;
}

export function StatusLine({ tone, children }: { tone: Tone; children: ReactNode }) {
  return (
    <p className="flex items-center gap-2">
      <StatusDot tone={tone} />
      {children}
    </p>
  );
}
