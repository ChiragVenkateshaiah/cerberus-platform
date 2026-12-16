// The status pill of a run, check or window (ADR 0040 D2; ported from the React status badge). The word is the text,
// and the tone comes from a fixed map, so the state does not rest on colour alone. The word goes through SafeText.
import { SafeText } from "../safe";
import { Badge, type Tone as BadgeTone } from "../ui";
import type { Info } from "../lib/runs";

/** The badge has three tones. An "ok" word shows the neutral tone: the word carries the meaning. */
export function badgeTone(tone: Info["tone"]): BadgeTone {
  return tone === "warn" ? "warn" : tone === "bad" ? "bad" : "neutral";
}

export function StatusBadge(props: { info: Info }) {
  return (
    <Badge tone={badgeTone(props.info.tone)}>
      <SafeText value={props.info.text} maxChars={48} />
    </Badge>
  );
}
