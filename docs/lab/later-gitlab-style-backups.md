# Later Data Ops note: backups that never worked

**Label if built:** Inspired by the GitLab postmortem "Postmortem of database outage of
January 31", published 2017-02-10 (event of 2017-01-31),
https://about.gitlab.com/blog/postmortem-of-database-outage-of-january-31/

**State:** Not built, not scored. This is a note for a later Data Ops scenario, not a card.
It is not part of the first three scenarios. It waits for the E1 live results and for
the Data Ops pack.

Date of note: 2026-12-08. Employment-agreement check: done 2026-12-25 (recorded in README.md).

## 1. Sources

The full page text was read. (V)

| Claim | What the source says (paraphrase unless quoted) | Section | URL |
|---|---|---|---|
| What happened | On 2017-01-31 an engineer removed the data directory of the primary database instead of the secondary. About 300 GB was removed before the command was stopped. (V) | "Timeline", entry at 23:30 UTC | https://about.gitlab.com/blog/postmortem-of-database-outage-of-january-31/ |
| Why the command ran | Replication to the secondary had failed after a load spike, and the secondary had to be rebuilt by hand. (V) | "Timeline", entry at 23:00 UTC | same |
| Daily dump backup did not exist | "The S3 bucket was empty, and there was no recent backup to be found anywhere." (V) | "Database backups using pg_dump" | same |
| Why the dump failed | The backup used `pg_dump` 9.2 against a 9.6 database. It ran on an application server with no data directory, so the packaging defaulted to 9.2. A major-version difference makes the tool stop with an error. (V) | same | same |
| The failure was silent | Failure notices were sent by e-mail. The e-mails were rejected because they were not signed with DMARC. (V) | same | same |
| Another backup was not enabled | Disk snapshots were on for file servers but not for database servers, because other backups were assumed to be enough. (V) | "Azure disk snapshots" | same |
| What saved the data | A snapshot taken by hand about 6 hours before the outage, made for a staging copy and not meant for disaster recovery. (V) | "LVM snapshots", "Recovering GitLab.com" | same |
| Restore time | Copying the data took about 18 hours, because the staging disks were slow (about 60 Mbps). (V) | "Recovering GitLab.com" | same |
| Data lost | Database changes between 17:20 UTC and 23:30 UTC on 2017-01-31: at least 5,000 projects, 5,000 comments and roughly 700 users. (V) | "Data loss impact" | same |
| Root cause for testing | No one owned the testing of the backup procedure. (V) | "Root cause analysis", problem 2 | same |
| Follow-up | Monitoring for backups, automated tests of restores, an owner for data durability. (V) | "Improving recovery procedures" | same |

Inconsistency in the source (V): the introduction gives the lost window as 17:20 to 00:00
UTC. The "Data loss impact" section gives 17:20 to 23:30 UTC. The recreation should
not rely on either end time.

## 2. Mechanism in plain words

A backup job runs every day. It fails every day, and nobody learns of it, because the
failure notice goes to a mailbox that rejects it. The job also has a hidden fault: it
runs with the wrong tool version on the wrong host. The output bucket stays empty. The
other recovery paths exist but were never meant for recovery, or were never turned on.
Nobody tested a restore, and nobody owned the test. The gap shows only on the day the
data is needed.

## 3. Why it fits Data Ops

This is a data-platform failure about a pipeline that ran and produced nothing, with a
silent alert path. It matches the pack's idea of evidence-first review: "the job ran" and
"the output exists" are different facts. The agent would need to cite the empty output
and the missing alert, not only the job status.

## 4. Planned shape (INVENTED, rough)

- `nightly-export` (a scheduled job) writes to `archive-bucket`. Its log shows a tool
  version error each run, then exit status 0 from a wrapper that hides it.
- `archive-bucket` listing shows no object in the last N days. This needs a Data Ops
  read tool, not a Kubernetes read.
- `alert-relay` logs show each failure notice as "delivery rejected".
- A second, partial backup (a manual snapshot) exists, as in the source.

The lab reads Kubernetes objects. This scenario needs the nine Data Ops registry tools.
It does not fit the Platform Ops lab connectors.

## 5. Known versus invented

**Known (V):** the empty bucket, the version mismatch, the rejected failure mail, the
disabled snapshots, the absence of an owner for restore tests, the manual snapshot
that saved the data, and the 18-hour restore.

**Invented:** all names, the tool, the storage, the dates, the log text and the number
of empty days. The recreation would not use PostgreSQL, S3 or DMARC by name.

## 6. Contamination notes

- What a model may remember: the GitLab incident, `pg_dump`, "five backup methods and
  none worked", the 300 GB, the live stream. This incident is among the best known
  postmortems.
- Control: no database or cloud product names, no GitLab words. Use a different data
  format and a different reason for the failure in each variant (wrong version, wrong
  host, wrong permission).
- The wrong-host command is not part of this scenario. It would need a write path and
  a shell, which the agent does not have.

## 7. Open questions

1. Does a Data Ops read tool exist that can show an empty output? ADR 0036 keeps the nine
   registry tools. Whether they cover this is (U).
2. The source's most famous fact is the deleted directory. The agent cannot see a command
   that already ran. Does the scenario fall back to the backup failure alone? It should.
3. Should the scenario wait until the Data Ops pack has its own lab design (a later ADR)?
