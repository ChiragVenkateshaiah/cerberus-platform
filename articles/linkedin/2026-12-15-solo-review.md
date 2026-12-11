# How do you review your own work when you are the only engineer?

*A cheaper AI model builds, a stronger one checks the decisions. Here is what it caught.*

*Published on LinkedIn, 2026-12-15. This is a one-off post, not part of the weekly series.*

<!-- OWNER: add a simple diagram here: "plan, cheaper model builds, stronger model reviews, fix, merge". Add a cropped screenshot of one real review finding. Neither exists yet. The post has no image in the body until then. Do not publish this note. -->

On a team, someone else reads your pull request.
When you are the only engineer on a project, nobody does.
You are the author, the reviewer and the person who clicks merge.

I do not have a fix for that. I do have a process that has caught real mistakes, and I want to share three of them.

The split I use:
- A cheaper AI model writes the code, the docs and the tests, from a written plan
- A stronger model reviews only the parts where a mistake is expensive: design decisions and security
- Another cheap model handles the git steps
- I approve every merge

The stronger model does not write files. It reads, checks and reports.

I keep it narrow for a reason. A model that reviews everything gets used for everything, and the stronger one is the one I want to spend carefully.
A wrong design record or a loose security setting costs far more to fix later than a typo in a README.

**Catch 1: a design record that flattered the design.**
A design record (an ADR) for a local app made a claim about how credentials were handled.
The review checked that claim against the older design. The record described a safer credential setup than the older design actually had.
I fixed the wording before the record was accepted. The new rule is now stated as new and stricter than the old one (PR #293).

**Catch 2: a live mode that would have stopped after 15 minutes.**
The app has an opt-in mode that reads from AWS with temporary credentials. The code built one temporary session, once, and kept it.
Those credentials last 15 minutes at the shortest setting.
So the mode would have worked at first and then stopped answering a quarter of an hour later.
My tests used fake sources. The review found the expiry.
The fix: the code now asks for a fresh session shortly before the old one expires (PR #305).

**Catch 3: seven small findings on the local server.**
The review of the local web server returned seven minor findings. I applied all seven (PR #298).

What it costs, and what it misses:
- I use the stronger model rarely, on purpose, so my usage stays low. I do not quote a price here because I have not measured one in a file I can show
- A review is an opinion, not proof. Tests stay required, and the review does not replace them
- The reviewer only sees what I put in front of it. A decision I never wrote down gets no review
- It can be wrong, and I have to judge each finding myself

The honest limit: I still make every merge decision.
The review gives me a second view. It does not take the responsibility away.
What changed is the order of work: write the plan, build, get the check, fix, then decide.
That order is slower than merging straight away, and it caught the three mistakes above.

I use Anthropic's Claude models as tools; no affiliation.

How do you get a real review when you work alone?

Code and notes (personal project):
github.com/ChiragVenkateshaiah/cerberus-platform

#SoftwareEngineering #AI #CodeReview #AWS #DataEngineering

<!--
EVIDENCE (not shown on LinkedIn). Every claim, with its source.
Sources are cited by file and section heading, so they do not drift with line numbers.

1. Split: cheaper model writes (executor), stronger model reviews decisions and security, cheap model for the repo steps, owner approves merges
   - .claude/agents/cerberus-decision.md (front matter, "ONLY for a decision"); .claude/agents/cerberus-executor.md; .claude/agents/cerberus-git.md (never merges without the owner's "merge #N"); .claude/commands/workflow.md (merge rule: "Merges only on the owner's merge #N"); .claude/agents/cerberus-reviewer.md (escalation to the stronger model for security or design)
2. "does not write files; reads, checks and reports"
   - .claude/agents/cerberus-decision.md ("You never write files or run commands that change state"); cerberus-reviewer.md ("never edits")
3. Catch 1, PR #293: the review found the ADR 0022 credentials claim wrong (0022 mounts static keys); ASIA-only rule now stated as new and stricter; fixed before acceptance
   - docs/adr-status.md (ADR 0037 entry: "The ADR 0022 credentials claim was wrong ... now stated as new and stricter than 0022 (Decision 6)"); docs/adr/0037-console-local-product-app.md, Decision 6; accepted 2026-12-10 (docs/adr-status.md summary table). Wording follows the owner's rule: "a safer credential setup than the older design actually had".
4. Catch 2, PR #305: the session was built once, its keys last 15 minutes, the fix refreshes it before it expires
   - console/cerberus_app/live.py (ASSUME_SECONDS = 900, REFRESH_MARGIN_SECONDS = 60, and the docstring); Phases.md, step 21.6 ("one functional finding (the 15-minute session)")
   - "My tests used fake sources. The review found the expiry.": docs/plans/2026-12-10-console-local-app.md ("Tests with fake sources") and Phases.md, step 21.6 (the review found it). Both facts are sourced; the causal link between them is an inference; owner to confirm.
   - "The code built ...": a cheaper model wrote the code (see item 1).
   - "shortest setting": live.py comment ("the minimum AssumeRole duration")
5. Catch 3, PR #298: 7 minor findings on the local server, all applied
   - Phases.md, step 21.2 ("APPROVE with 7 minor findings, all applied ... #298")
   - The individual findings are not described in any committed file, so none is described here.
6. Costs: no dollar figure used. "my usage stays low" is intent, not a measurement; "I do not quote a price ... not measured" reflects that no committed file holds a per-review cost.
7. "A review is not proof; tests stay required": Phases.md and docs/adr-status.md record tests beside the reviews (ADR 0037 entry).
8. "Another cheap model handles the git steps": .claude/agents/cerberus-git.md.
9. "it caught the three mistakes above": Catches 1 to 3 (seven minor findings count as one catch).
10. Anthropic disclosure line: wording given by the owner.

Model names are not used in the body. The word "Claude" appears once, in the disclosure line.
-->
