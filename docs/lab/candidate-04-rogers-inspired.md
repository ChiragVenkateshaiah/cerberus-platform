# Candidate 4: Rogers-inspired scenario (keep or drop)

**Label if kept:** Inspired by Xona Partners, "Assessment of Rogers Networks for
Resiliency and Reliability Following the 8 July 2022 Outage", report dated
2023-12-12, published by the CRTC. Event of 2022-07-08.
Executive summary: https://publications.gc.ca/collections/collection_2024/crtc/BC92-130-2-2024-eng.pdf
Full report: https://publications.gc.ca/collections/collection_2024/crtc/BC92-130-1-2024-eng.pdf

**State:** Not built, not scored. This is a candidate note, not a card.

Date of note: 2026-12-08. Employment-agreement check: done 2026-12-25 (recorded in README.md).

## 1. Sources

(V) means read in the PDF text. The executive summary was read in full. The full
report was read in part (summary, section 6.3, the corrective-action tables and Annex 1).
Many passages of the full report are redacted. The CRTC web pages returned HTTP 403 to
automated fetches, so they were not read. The same documents were read from
publications.gc.ca.

| Claim | What the source says (paraphrase unless quoted) | Section or page | URL |
|---|---|---|---|
| Who and when | The outage lasted from 4:58 EDT on 2022-07-08 to 7:00 EDT on 2022-07-09 as services were gradually restored. More than 12 million customers lost wireless and wireline service. (V) | Exec. summary, "Overview", p. 3 | exec. summary PDF above |
| Shared core | Wireless and wireline networks share one IP core network. (V) | "Description of the outage", p. 4 | same |
| An upgrade in phases | The outage occurred in the sixth phase of a seven-phase IP core upgrade that began weeks earlier. (V) | p. 4 and 5 | same |
| The trigger | Staff removed an Access Control List policy filter from the configuration of the distribution routers. This caused a flood of IP routing information into the core routers. (V) | "Root cause", p. 4 | same |
| Why it was removed | Staff deleted the filter to clean up the configuration files. The change process, which includes audits, did not flag it. (V) | "Deficiency in the change management process", p. 5 | same |
| The numbers | About 10,000 routes are advertised into the core router with the filter present. Without it, one distribution router released over 900,000 route entries. Figures are Rogers's statement. (V) | Exec. summary footnote 6, p. 5 | same |
| Speed | The core routers crashed within minutes. The full report's timeline puts the first change at 04:43 EDT and the flood at 04:58 EDT, 15 minutes later. (V) | p. 5; Annex 1, p. 66 | exec. summary and full report PDFs |
| Memory limit exceeded | The route flood exceeded the core routers' memory limit and stopped them processing traffic. (V) | Full report, Annex 1, p. 66 | full report PDF |
| No overload limit | The core routers had no overload limit on routing entries. The failure could have been prevented with one. (V) | "Absence of router overload protection", p. 5 | exec. summary PDF |
| Risk was downgraded | Rogers rated the seven-phase process as high risk at first. A risk algorithm that weighs earlier successes reduced the sixth phase to low risk. Low risk meant no lab test and no higher approval. (V) | p. 5; full report 6.3.1 | both PDFs |
| Diagnosis was slow | Staff did not initially have access to the failed routers' error logs and could not find the root cause for about 14 hours. (V) | "Timely access to critical information", p. 6 | exec. summary PDF |
| Several changes at once | Several configuration changes were made in the same maintenance window. This made it hard to choose which change ticket to roll back, and it contributed to misdiagnosis in the first hours. (V) | p. 6 and 7; full report 6.3.1 | both PDFs |
| Where staff looked first | Technicians first focused on the core routers rather than the distribution routers. (V) | Full report 6.3.1 | full report PDF |
| Management network down too | The management network depended on the failed IP core. Staff could not reach it remotely and had to go to sites. (V) | p. 6 | exec. summary PDF |
| Fixes Rogers made | Limits on routing entries in the core (BGP into OSPF, OSPF database entries), separate management network, a new risk algorithm, more lab testing. (V) | Exec. summary p. 7; full report corrective-action table | both PDFs |
| Architecture verdict | "The July 2022 outage was not the result of a design flaw in the Rogers core network architecture." (V) | "Reliability of Rogers network architecture", p. 6 | exec. summary PDF |
| Date of CRTC publication of the executive summary | Not read from a CRTC page. The report is dated 2023-12-12. The Government of Canada catalogue number carries 2024. (U) | | https://publications.gc.ca/site/eng/9.933245/publication.html |

## 2. What the source holds

The source holds up. It is an official, public document that names a clear mechanism
(a guard removed, a flood of entries, no limit in the consumer), a clear trigger time
and several things that made diagnosis hard. It is not a search summary. The executive
summary reads in full, the numbers are stated, and the key figures match between the
summary and the full report.

Limits of the source:

- The full report has many redactions. The timeline between 4:58 and the first customer
  messages is mostly redacted.
- The route counts (10,000 and 900,000) are Rogers's statement, as the footnote says.
- A network of routers is not a Kubernetes cluster. The mapping is by analogy only.

## 3. Mechanism in plain words

A guard that limits what one service sends to another is removed during a clean-up. The
service then sends a flood of entries, many times the normal count. The receiving service
has no limit of its own. It exceeds its capacity (the source says the memory limit of the core routers) and stops processing traffic. Other changes happened in the
same window, so the first rollback guess is wrong. Logs on the failed part are not at first
reachable, so the root cause takes hours to find.

## 4. How it could map to kind (INVENTED)

- `edge-feeder` (3 pods) forwards entries to `entry-registry` (2 pods). A guard that caps
  entries per feeder is part of a config the agent cannot read. That its removal shows up
  in logs as a jump in entries sent is INVENTED log visibility and (U). See open question 1.
- `entry-registry` has no cap. Its log shows entry count rising. Pod status and restart
  events (for example an OOMKilled status) are INVENTED stand-ins for a router that
  stopped processing traffic. The source does not describe Kubernetes objects.
- A second, harmless change in the same window (an unrelated rollout of `billing-sync`)
  appears in events. It is a distractor, as in the source.
- A variant with part of the `entry-registry` log missing (the source says logs were not
  at first reachable). The right answer for that variant may be "unsupported" for the
  root cause but supported for the symptom.

## Known versus invented (short)

**Known from the source (V):**

- A policy filter on distribution routers was removed during a clean-up. (exec. summary p. 4 and 5)
- A flood of route entries followed. About 10,000 entries with the filter and over 900,000
  from one router without it are Rogers's figures. (footnote 6)
- The core routers had no overload limit. The flood exceeded their memory limit. (p. 5;
  Annex 1)
- The change was phase six of seven. The risk level was lowered from high to low by an
  algorithm. (p. 5)
- Several changes were made in the same window. Staff first looked at the core routers.
  Error logs were not at first reachable. The root cause took about 14 hours. (p. 6 and 7)
- The management network depended on the failed core. (p. 6)

**Invented by the recreation:**

- All service names, the domain, all counts and ratios, and all log text.
- Kubernetes objects, restart events and any memory-failure status.
- That the guard's removal and the entry count are visible in pod logs.
- The distractor rollout and the missing-log variant, which are modelled on the source
  but written by the harness.
- Timing. The source gives 15 minutes between the change and the flood. The recreation
  seeds its own gap.

## 5. Why it differs from the first three scenarios

- Versus card 2 (Cloudflare-style): both involve a consumer with no room for a larger
  input. The difference here is a removed guard upstream, a second change in the same
  window as a distractor, and missing logs. If the harness for card 2 is reused, the
  extra cost is small. If not, the two would be too alike to add value.
- Versus card 1: that card is about a fleet member out of step, not a removed guard.
- Canada relevance: ADR 0036 notes that the first three scenarios are not
  Canada-specific. This is the only candidate with a Canadian public source.

## 6. Planned recreation notes

- Contamination: a model may remember the Rogers outage, 2022-07-08, "12 million
  customers", 9-1-1, Interac and the phrase "access control list". Do not use a telecom
  domain in the recreation. Vary the entry counts so the ratio is not 10,000 to 900,000.
- Known versus invented lists would follow the card format once the candidate is kept.
- Tone: the source concerns a real outage that affected 9-1-1 and payments. The
  recreation must not reuse those details and must stay plain.

## 7. Recommendation

**Keep, with changes to the plan.** Reasons:

1. The source is strong. It is primary, public, official and read in full (the executive
   summary), with the mechanism stated in numbers.
2. It teaches a skill the other three do not: weighing two changes in one window and
   deciding when the evidence is too thin to name a cause. This fits the "unsupported"
   rule of the product.
3. It is the only Canadian public source in the set.

Changes to the plan:

- Treat it as a variant family of card 2's harness, not a new harness. Build it only
  after card 2, and only if the card 2 harness shows that a limit and entry count can
  appear in logs without a config read. If not, drop it.
- Include the "second change in the window" distractor and the "part of the log missing"
  variant. These are what make it different from card 2.
- Keep the label "Inspired by". The source is a review of a real outage. It is not
  evidence about any system in this repository.

Estimated effort: about 8 hours if it reuses the card 2 harness (U, an estimate). ADR 0036
places the hours outside the 73-hour total and asks for an estimate at step 20.1.

The owner decides. Drop it if the card 2 harness cannot show a limit in logs, or if the
hours do not fit.

## 8. Open questions

1. (U) Can the guard's removal and the entry count show in pod logs and events without a
   read of a config object (a ConfigMap)? This is the same open question as card 2. It
   settles only when the card 2 harness exists.
2. Is the "part of the log missing" variant scorable? The expected answer would be
   "unsupported" for the root cause and supported for the symptom. A rule is needed.
3. The CRTC publication date for the executive summary is (U).
