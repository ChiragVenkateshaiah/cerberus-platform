# GitHub settings checklist (owner)

Status: NOTHING in this list is claimed done. The owner switches each item on
in the GitHub UI and records the date. Agents do not change repo settings.

Context: step 21.9c adds `.github/workflows/security.yml` (report-only).

## Settings > Code security

- [ ] Private vulnerability reporting: Enable
- [ ] Dependency graph: Enable
- [ ] Dependabot alerts: Enable
- [ ] Dependabot security updates: Enable
- [ ] Secret scanning: Enable
- [ ] Push protection: Enable
- [ ] Code scanning, CodeQL analysis: leave the **default setup OFF**.
  The workflow `security.yml` uploads the CodeQL results itself. If default
  setup is on, the SARIF upload is refused (the job summary shows it).

## Settings > Actions > General

- [ ] Workflow permissions: select "Read repository contents permission"

## Branch protection

- [ ] Do not add the `codeql (...)` or `pip-audit` checks as required until
  each one has 3 green runs. The workflow is report-only until then.

## Where to read results

- CodeQL: Security tab > Code scanning (needs the settings above).
- pip-audit: job summary of the run, and artifact `pip-audit-json` (30 days).
