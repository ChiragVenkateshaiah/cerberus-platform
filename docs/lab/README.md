# Incident Replay Lab: source pass (step 20.1)

Date: 2026-12-08. Status: draft for owner review. Nothing here is built or scored.

This folder holds the planning cards for the Incident Replay Lab described in
[ADR 0036](../adr/0036-cerberus-product-ops-packs-incident-lab.md) (Proposed) and
[the plan](../plans/2026-12-08-cerberus-product.md). It is the output of step 20.1, the
source pass. It is documentation only. There is no code, no cluster, no model call and
no result in this folder.

Employment-agreement check: pending, to be recorded by the owner.

Order note: ADR 0036 and ADR 0031 D3 place the employment-agreement check before step 20.1
starts. The cards in this folder were drafted before the check was recorded. Nothing is
built on them until the owner records the check. The owner records only "done <date>" here.

## What is in the folder

| File | What it is |
|---|---|
| [01-partial-deploy-drift.md](01-partial-deploy-drift.md) | Card 1. Knight-style partial deploy drift. |
| [02-config-grows-past-limit.md](02-config-grows-past-limit.md) | Card 2. Cloudflare-style config that grows past a limit. |
| [03-retry-storm.md](03-retry-storm.md) | Card 3. Retry storm, a failure pattern with no single source. |
| [candidate-04-rogers-inspired.md](candidate-04-rogers-inspired.md) | Candidate note for a fourth scenario, with a keep-or-drop recommendation. |
| [later-gitlab-style-backups.md](later-gitlab-style-backups.md) | Short note for a later Data Ops scenario. |

## Label rules

Every card carries exactly one label.

- "Inspired by <source, date, URL>": the scenario recreates the mechanism of a real,
  public event. The source, the date and the URL are named on the card.
- "Failure pattern, no single source": a general pattern. No single event is claimed.
- "This project's own history": a failure from this repository. None is in this folder.

A label states where the idea came from. It never says the recreation is the real system.

## State rules

Every card carries exactly one state.

- "Not built, not scored": nothing exists except this card. All cards are in this state.
- "Built, not scored": a harness and manifests exist, but no scored run.
- "Scored <date>, n=": a pre-registered run was scored. The card then links the report.

A card moves to a later state only in the PR that does the work. No card makes a claim of
coverage, accuracy or result before it reaches "Scored".

## Honesty rules (ADR 0031 D3, applied here)

- The services in every recreation are invented. No real company name appears in a
  scenario object, log line or prompt. Real names appear only in these planning cards,
  as the source of an idea.
- A real event appears only with its year, its date and a source, or the mark (U).
- Every date and number in a "sources" table comes from the source itself. Numbers in
  the recreation are marked INVENTED.
- Each card ends with a list of what is known and what the recreation invents.
- Marks: (V) verified from the source text that was read; (U) unverified or not readable in full.

## Sources index and reading status

These sources were read on 2026-12-08. "Read in full" means the whole document was read as text, not
a search summary. Images and charts inside a page are not text and were not read.

| Source | URL | Status |
|---|---|---|
| SEC order, Knight Capital Americas LLC, Release No. 34-70694, 2013-10-16 | https://www.sec.gov/litigation/admin/2013/34-70694.pdf | Read in full (18 pages, text extracted from the PDF). (V) |
| SEC press release 2013-222, 2013-10-16 | https://www.sec.gov/news/press-release/2013-222 | Read only through a summarising fetch. The site refuses direct download. (U). No fact on a card rests on it alone. |
| Cloudflare, "Cloudflare outage on November 18, 2025", Matthew Prince | https://blog.cloudflare.com/18-november-2025-outage/ | Read in full as page text, including the timeline table. The code screenshot and the chart images are not read. (V) text, (U) images |
| GitLab, "Postmortem of database outage of January 31", published 2017-02-10 | https://about.gitlab.com/blog/postmortem-of-database-outage-of-january-31/ | Read in full as page text. Linked issues not followed. (V) |
| Xona Partners, "Assessment of Rogers Networks for Resiliency and Reliability Following the 8 July 2022 Outage - Executive Summary", dated 2023-12-12, published by the CRTC (catalogue BC92-130/2-2024E) | https://publications.gc.ca/collections/collection_2024/crtc/BC92-130-2-2024-eng.pdf | Read in full (16 pages). (V) |
| Same review, full report (catalogue BC92-130/1-2024E, 67 pages) | https://publications.gc.ca/collections/collection_2024/crtc/BC92-130-1-2024-eng.pdf | Read in part: the executive summary text, section 6.3, the corrective-action tables and Annex 1 (timeline). Many passages are redacted in the published report. The rest is (U). |
| CRTC pages for the same review | https://crtc.gc.ca/eng/publications/reports/xona2024.htm and https://crtc.gc.ca/eng/publications/reports/xonarp2023.htm | Not read. The CRTC site returned HTTP 403 to automated fetches. The same two documents were read from publications.gc.ca (the Government of Canada publications catalogue). The CRTC HTML pages themselves were not read. (U) |

Not used: the AWS us-east-1 event of October 2025 named in ADR 0036 was out of scope for
this pass. Its source was not read. It stays (U) and has no card.

## Open items for the owner

- Record the employment-agreement check (ADR 0031 D3). ADR 0036 and ADR 0031 D3 place it before step 20.1 starts. It is still pending.
- Decide the Rogers candidate (see the candidate note).
- Confirm that the CRTC page date for the executive summary can be left as (U), or read
  the CRTC page by hand in a browser.
