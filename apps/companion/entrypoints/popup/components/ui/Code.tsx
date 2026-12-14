import type { ReactNode } from "react";

export function Code({ children }: { children: ReactNode }) {
  return <code className="font-mono text-label text-fg">{children}</code>;
}
