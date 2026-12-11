import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";

import { cn } from "@/lib/utils";

const badgeVariants = cva(
  "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-semibold whitespace-nowrap",
  {
    variants: {
      variant: {
        default: "border-transparent bg-primary text-primary-foreground",
        secondary: "border-transparent bg-secondary text-secondary-foreground",
        outline: "border-border-strong bg-card text-foreground",
        brand: "border-primary/40 bg-accent text-accent-foreground",
        ok: "border-transparent bg-success text-success-foreground",
        warn: "border-transparent bg-warning text-warning-foreground",
        bad: "border-transparent bg-destructive-bg text-destructive-foreground",
        neutral: "border-transparent bg-secondary text-secondary-foreground",
      },
    },
    defaultVariants: { variant: "default" },
  },
);

// A shape per tone, so the state never rests on colour alone (the status word is also shown).
const MARK: Partial<Record<NonNullable<VariantProps<typeof badgeVariants>["variant"]>, string>> = {
  ok: "✓",
  warn: "▲",
  bad: "✕",
  neutral: "●",
};

function Badge({
  className,
  variant,
  children,
  ...props
}: React.ComponentProps<"span"> & VariantProps<typeof badgeVariants>) {
  const mark = variant ? MARK[variant] : undefined;
  return (
    <span data-slot="badge" className={cn(badgeVariants({ variant }), className)} {...props}>
      {mark ? (
        <span aria-hidden="true" className="text-[0.65rem] leading-none">
          {mark}
        </span>
      ) : null}
      {children}
    </span>
  );
}

export { Badge, badgeVariants };
