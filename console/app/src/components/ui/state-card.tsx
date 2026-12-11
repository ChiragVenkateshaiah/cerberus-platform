import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

type Props = {
  tone?: "empty" | "error";
  title: string;
  children?: ReactNode;
  action?: ReactNode;
  className?: string;
};

// An empty or error state: a glyph, a short title, one line of help and an optional action.
// An error is announced (role="alert"); an empty state is plain content.
export function StateCard({ tone = "empty", title, children, action, className }: Props) {
  const error = tone === "error";
  return (
    <div
      role={error ? "alert" : undefined}
      data-state={tone}
      className={cn(
        "flex flex-col items-center gap-3 rounded-xl border border-dashed px-6 py-10 text-center",
        error ? "border-destructive/60 bg-destructive-bg/40" : "border-border-strong bg-card/60",
        className,
      )}
    >
      <span
        aria-hidden="true"
        className={cn(
          "flex size-10 items-center justify-center rounded-full text-lg font-semibold",
          error ? "bg-destructive-bg text-destructive-foreground" : "bg-accent text-accent-foreground",
        )}
      >
        {error ? "!" : "→"}
      </span>
      <p className="text-base font-semibold">{title}</p>
      {children ? <div className="max-w-prose text-sm text-muted-foreground">{children}</div> : null}
      {action}
    </div>
  );
}
