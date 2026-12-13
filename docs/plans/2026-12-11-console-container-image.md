# Plan: console container image (local, recorded data only)

_Opus plan of 2026-12-11. Marks: (V) checked in the repo by the planner, (U) unverified._

## 1. Question

Can the console app ship as a Docker image when ADR 0037 D5 says it binds 127.0.0.1 only? The owner wants a one-command start. A Sonnet planner stopped at this conflict, because a container needs a non-loopback bind: it changes ADR 0037 D5, so it is a decision.

## 2. Facts

- `console/cerberus_app/server.py` main: a `--host` other than `127.0.0.1` returns 2; `uvicorn.run(host=HOST, proxy_headers=False, ws="none")` (V, server.py:318-379).
- `Guard` allows only the Host values `127.0.0.1:<port>` and `localhost:<port>` and only the matching Origin values (V, server.py:97-135), so `-p 127.0.0.1:9000:8765` gets a 400: the host port must equal `--port`.
- The recorded data is `observability/showcase/explorer.json` (96 KB, already in the public repo); it passes `explorer.gate` at start (V, data.py). The image needs `cerberus_landing` and `cerberus_console` (stdlib imports only, V) and `console/app/dist` (372 KB, V).
- Live mode needs boto3 from `requirements-app-live.txt` and refuses `AKIA` keys (V, live.py:37-72). `requirements-app.txt` is hash-pinned (V).
- There is no Dockerfile or `.dockerignore` today. Dependabot covers npm, pip and github-actions, not docker (V). `code-ci.yml` pins only `setup-node` by SHA; `checkout@v4` and `setup-python@v5` are tag-pinned (V).
- The ADR 0037 amendment for step 21.9 (PR #310, merged 2026-12-11) lists SBOM, provenance and the image as out of scope. ADR 0037 D11 sets "local means owner only, on loopback" (ADR 0035 D5). The highest ADR is 0037 and no open PR holds 0038 (V).
- (U) With Docker's default userland proxy the container sees the bridge gateway as the client address for loopback and wide publishes alike. A wide publish on Linux also bypasses ufw, because Docker writes its own iptables rules.

## 3. Constraints

$0 idle (GHCR and Actions are free on a public repo). No AWS resource, nothing in dev-standing or dev-compute. Must not contradict ADR 0022, 0024 or 0031. Wording: "controls I added and tested". The E1 owner steps come first.

## 4. Options for the bind conflict

Threat if published wide (`-p 8765:8765` or 0.0.0.0): any LAN host and any container on the same bridge can send `Host: 127.0.0.1:8765` and read every endpoint. The Host allowlist stops DNS rebinding in a victim's browser; it is not authentication, because a direct client writes any Host header. The Origin check stops only browser cross-site requests. A wide publish exposes, in recorded mode, only data already public, plus the GET surface for scans and DoS; in live mode it would expose Athena reads under the owner's session keys (cost and data). So the safe line is "no live mode in the container", not network detection. The app cannot reliably detect a wide publish: it cannot see the host's port mappings without the Docker socket (which must never be mounted), and the peer address is the proxy's (U). Binding to the container's own eth0 address changes nothing.

- (a) Container opt-in, RECOMMENDED: `--container` allows bind 0.0.0.0 (IPv4 only). (Corrected 2026-12-13: the first text also allowed an environment variable form; it was dropped, see the correction in ADR 0038.) Guard unchanged. In container mode the app refuses `--live` and refuses to start if any `AWS_*` variable is set (exit 2); it prints the fixed warning "publish with -p 127.0.0.1:PORT:PORT only"; the Makefile and compose file hard-code the `127.0.0.1:` publish. Cost $0, about 2 h. Gives up the process-level loopback guarantee; a wrong `docker run` still exposes public data.
- (b) `--network host`: no code change and the same posture on Linux, but it drops network-namespace isolation and Docker Desktop on macOS and Windows supports host mode only as an opt-in in recent versions (U), so it fails "one command" for reviewers.
- (c) A loopback proxy inside the container: same exposed surface as (a) plus one binary and one supply-chain item; it is theatre, not a control.
- (d) No Docker: `make app` works but needs Node 24, uv and Python 3.12; loses the one-command start and the SBOM and provenance evidence.

## 5. Recommendation: (a), recorded data only

It keeps every tested control (Host, Origin, CSP, fixed errors) unchanged and moves the loopback guarantee to the host publish, where Docker enforces it. With live mode refused, the worst wrong-publish case exposes only public data.

Image design: multi-stage build. Stage 1 `node:24-bookworm-slim@sha256:…` (tag in a comment) runs `npm ci --ignore-scripts && npm run build`. Stage 2 `python:3.12-slim-bookworm@sha256:…` runs `pip install --no-cache-dir --require-hashes --no-deps -r console/requirements-app.txt`; the live requirements are never installed. It copies only `cerberus_app`, `cerberus_landing`, `cerberus_console`, `explorer.json` and `dist`. `USER 10001:10001`, `PYTHONDONTWRITEBYTECODE=1`. Documented run flags: `--read-only --tmpfs /tmp --cap-drop ALL --security-opt no-new-privileges --pids-limit 64 --memory 256m`. `HEALTHCHECK` uses `python -c` with urllib and sends `Host: 127.0.0.1:8765` (no curl). Allowlist-style `.dockerignore` (`*` then `!` entries). No ARG or ENV secrets. Size target 200 MB or less uncompressed (U at build).

Publishing: registry `ghcr.io/<owner>/cerberus-console`. A manual `console-image-release.yml` on `workflow_dispatch` behind a `release` environment that needs the owner's review. Immutable `console-vX.Y.Z` tags, no automatic `latest`, docs cite the digest. Actions pinned by SHA. Permissions `contents: read`, `packages: write`, `id-token: write`, `attestations: write`. SBOM by syft (SPDX JSON). Provenance by `actions/attest-build-provenance` and `actions/attest-sbom`; verify with `gh attestation verify oci://ghcr.io/…@sha256:… --owner <owner>`. Scan by Grype (`anchore/scan-action`) or a checksum-verified Trivy binary, report-only SARIF; pin the scanner by SHA (U: check the 2026 trivy-action tag-compromise report before choosing Trivy). Dependabot `docker` ecosystem, `/console`, weekly, grouped, with a cooldown.

Honest limits for docs and posts: "Local only, recorded data, owner on one machine. Not production, no authentication. Publish to 127.0.0.1 only; a wide publish exposes the app to your network." Never "secure".

## 6. ADR outline

ADR 0038, "Console container image: local, recorded data only", status Proposed. A new ADR, not a second amendment to 0037: distribution is a separate decision with its own options and exit, and the 0037 amendment for 21.9 (PR #310) merged on 2026-12-11.

- Context: the facts, the one-command goal, the threat paragraph.
- D1 Container mode flag: bind 0.0.0.0 only with the flag; Guard unchanged; host port equals container port.
- D2 No live mode in the image: refuse `--live` and any `AWS_*` variable; no boto3 in the image.
- D3 Image: digest-pinned bases, non-root, read-only root, HEALTHCHECK, allowlist `.dockerignore`, 200 MB target.
- D4 Publish only to `127.0.0.1:`; the Makefile and compose file enforce it; docs and a banner warn.
- D5 CI: build and smoke on every console change, no push.
- D6 Release: manual GHCR release behind the environment gate, no automatic `latest`, docs cite the digest.
- D7 Supply-chain evidence: SBOM, provenance attestation, `gh attestation verify`, report-only scan.
- D8 Dependabot docker ecosystem.
- D9 Stages 21.10a to 21.10f with a 150 percent stop rule.
- D10 Exit: delete the Dockerfile, the workflows and the GHCR package; no AWS cleanup.
- D11 Amends by name: ADR 0037 D5 (the bind rule gets the container-mode exception), D6 (live mode is not allowed in the container), D3 (digest pins and the docker ecosystem), D9 (adds step 21.10), D11 and its ADR 0035 D5 sentence ("loopback" means the host loopback publish), and the 21.9 amendment's "Out of scope" (the image, SBOM and provenance move into scope). Not changed: ADR 0024 rules 1 to 9, ADR 0022, ADR 0031.
- D12 ADR 0031 selection rule: FDE-relevant, a container is how an app reaches a customer laptop.
- Consequences: a wrong publish exposes public data only; Docker supply-chain upkeep; a new public artifact to maintain.

Well-Architected table: Security (Guard unchanged, no live mode, no AWS variables, non-root, read-only, attestations; a wrong publish exposes public data only); Reliability (bridge mode, not host mode; HEALTHCHECK; CI smoke); Operational Excellence (`make app-docker`, Dependabot docker, manual release, one verify); Cost ($0: GHCR free on a public repo); Performance (200 MB target, 96 KB recorded JSON; minor); Sustainability (release on demand, no nightly pushes; minor).

## 7. Build steps (Phase 21, new step 21.10, about 13 h)

1. 21.10a (2 h, Opus security pass): the `--container` flag, the live and `AWS_*` refusals, the banner; pytest: `--host 0.0.0.0` without the flag still returns 2; the flag with `--live` returns 2.
2. 21.10b (3 h): Dockerfile, `.dockerignore`, `make app-docker` (`-p 127.0.0.1:8765:8765` plus the hardening flags); verify with `docker build`, then `id` shows uid 10001 and a write to `/` fails.
3. 21.10c (2 h): a `code-ci.yml` job `console-image`, build and smoke, no push: health with the right Host returns 200 and `mode: recorded`; `Host: evil.example:8765` returns 400; a foreign Origin returns 403; CSP with a nonce and nosniff present; `-e AWS_ACCESS_KEY_ID=…` exits 2.
4. 21.10d (1.5 h): the Dependabot docker entry and the report-only image scan as SARIF.
5. 21.10e (3 h, Opus security pass on permissions): the release workflow with GHCR, SBOM and attestations; verify `gh attestation verify` on the first release.
6. 21.10f (1.5 h): README "Run in Docker" with the honest limits, the ADR acceptance-evidence rows and the `docs/adr-status.md` row.

Ordering: merge #308 first (#310 merged 2026-12-11). The E1 owner steps come first in any week. Agents may build 21.10a to 21.10d while the E1 terminal steps run (the 21.1 to 21.3 precedent). 21.10e waits until after E1-Core (about 2026-12-20).

Owner GitHub settings: create the `release` environment with the owner as required reviewer; after the first push set the package visibility to Public (GHCR packages are private by default) and link the package to the repo.

## 8. Owner answers (2026-12-11)

1. Accept option (a) with no live mode in the container: ACCEPTED.
2. Publishing: local build first (21.10a to 21.10d), GHCR in 21.10e after the owner reads the first scan report.
3. Timing: 21.10a to 21.10d during the owner's E1 week, agent-built; 21.10e after E1-Core.
4. The image scan is report-only until 2027-01-15, then fails on fixable Critical findings only.
