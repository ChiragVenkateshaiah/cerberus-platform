import { Fragment } from "react";

// A long run id may wrap only after a hyphen: a <wbr> follows each one. The parts are React text
// children, so the text is the id itself. The aria-hidden on <wbr> is needed: without it Chromium
// puts a space in the accessible name after each hyphen (e2e/runs.spec.ts checks this).
// The parent sets wrap-anywhere as the last resort for a part that is wider than its box.
export function RunId({ id }: { id: string }) {
  return id.split("-").map((part, i) => (
    <Fragment key={i}>
      {i > 0 ? (
        <>
          -<wbr aria-hidden="true" />
        </>
      ) : null}
      {part}
    </Fragment>
  ));
}
