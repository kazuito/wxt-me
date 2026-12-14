import { Button } from "@base-ui/react/button";
import type { ReactNode } from "react";

interface ActionButtonProps {
  primary?: boolean;
  disabled?: boolean;
  onClick: () => void;
  children: ReactNode;
}

export function ActionButton({ primary, disabled, onClick, children }: ActionButtonProps) {
  const tone = primary
    ? "bg-fg text-surface hover:not-data-disabled:opacity-85"
    : "border border-line-strong hover:not-data-disabled:bg-surface-hover";
  return (
    <Button
      disabled={disabled}
      onClick={onClick}
      className={`h-7 rounded-control px-2.5 text-label font-medium data-disabled:opacity-50 ${tone}`}
    >
      {children}
    </Button>
  );
}
