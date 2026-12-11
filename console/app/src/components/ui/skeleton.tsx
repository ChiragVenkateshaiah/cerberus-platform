import * as React from "react";

import { cn } from "@/lib/utils";

/** A loading placeholder. It is decorative: put the loading words in a `role="status"` parent. */
function Skeleton({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      aria-hidden="true"
      data-slot="skeleton"
      className={cn("rounded-md bg-secondary motion-safe:animate-shimmer", className)}
      {...props}
    />
  );
}

export { Skeleton };
