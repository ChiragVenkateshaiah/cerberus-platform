# 38. Console container image: local, recorded data only

Date: 2026-12-11

## Status

Proposed (2026-12-11). Not Accepted. The owner takes status only. This ADR amends
[ADR 0037](0037-console-local-product-app.md) Decisions 3, 5, 6, 9 and 11 by name and in
part (see Decision 11). One "Amended by ADR 0038 (Proposed, 2026-12-11)" note is in the
Status of ADR 0037, and no Decision text is rewritten.

The ADR 0037 amendment for step 21.9 (PR #310) merged on 2026-12-11 and is Accepted.
Decision 11 amends its Out of scope list by name.

[ADR 0024](0024-demo-console.md) (rules 1 to 9),
[ADR 0022](0022-live-observability-for-a-recorded-run.md),
[ADR 0027](0027-public-showcase.md),
[ADR 0031](0031-fde-engagement-program.md) and
[ADR 0032](0032-e1-rtr-participant-readiness.md) do not change. The 19.2 and 21.7 gate is
unchanged: the image has no chat panel and no model call. The facts, the options and the
build steps are in [the plan](../plans/2026-12-11-console-container-image.md) (an Opus plan
of 2026-12-11). The acceptance record will be in [adr-status.md](../adr-status.md). Marks:
(V) verified from a file in the repository; (U) unverified.

## Context

The owner wants a one-command start of the console app on a laptop. A Docker image is the
usual way. A Sonnet planner stopped at a conflict: ADR 0037 Decision 5 says the server
binds `127.0.0.1` only, and a container needs a non-loopback bind inside its own network
namespace. That changes a rule in an Accepted ADR, so it is a decision.

Facts this ADR relies on.

- (V) `console/cerberus_app/server.py` `main`: a `--host` other than `127.0.0.1` prints a
  fixed refusal and returns 2. `uvicorn.run` runs with `proxy_headers=False` and
  `ws="none"` (lines 318 to 379).
- (V) `Guard` (server.py, lines 97 to 135) allows only the `Host` values
  `127.0.0.1:<port>` and `localhost:<port>`, and only the matching `Origin` values.
  A publish such as `-p 127.0.0.1:9000:8765` therefore gets a 400: the host port must
  equal `--port`.
- (V) The recorded data is `observability/showcase/explorer.json` (96 KB, already in the
  public repo). It passes `explorer.gate` at start (`console/cerberus_app/data.py`). The
  image needs `cerberus_landing` and `cerberus_console` (standard-library imports only)
  and `console/app/dist` (372 KB).
- (V) Live mode needs boto3 from `requirements-app-live.txt` and refuses `AKIA` keys
  (`live.py`, lines 37 to 72). `requirements-app.txt` is hash-pinned.
- (V) There is no Dockerfile and no `.dockerignore`. Dependabot covers npm, pip and
  github-actions, not docker. `code-ci.yml` pins only `setup-node` by SHA; `checkout@v4`
  and `setup-python@v5` are tag-pinned.
- (V) ADR 0037 Decision 11 sets "local means owner only, on loopback" (ADR 0035 D5). The
  highest ADR before this one is 0037, and no open PR holds 0038.
- (U) With Docker's default userland proxy, the container sees the bridge gateway as the
  client address for loopback and for wide publishes alike. On Linux a wide publish also
  bypasses `ufw`, because Docker writes its own iptables rules. On Linux, the host-loopback
  publish guard against LAN peers depends on the Docker Engine version (U). Record the
  engine version in 21.10b.

Threat if the container is published wide (`-p 8765:8765` or `0.0.0.0`). Any LAN host and
any container on the same bridge can send `Host: 127.0.0.1:8765` and read every endpoint.
The Host allowlist stops DNS rebinding in a victim's browser. It is not authentication,
because a direct client writes any Host header. The Origin check stops only browser
cross-site requests. In recorded mode a wide publish exposes only data that is already
public, plus the GET surface for scans and denial of service. In live mode it would
expose Athena reads under the owner's session keys (cost and data). So the safe line is
"no live mode in the container", not network detection. The app cannot reliably detect a
wide publish: it cannot see the host's port mappings without the Docker socket (which must
never be mounted), and the peer address is the proxy's (U). Binding to the container's own
eth0 address changes nothing.

Constraints: $0 idle (GHCR and Actions are free on a public repo). No AWS resource, and
nothing in `dev-standing` or `dev-compute`. The ADR must not contradict ADR 0022, 0024 or
0031. Wording: "controls I added and tested". The E1 owner steps come first.

Tensions:

- A one-command start against the process-level loopback guarantee of ADR 0037 D5.
- A reviewer's convenience (a pulled image) against a new public artifact and supply chain.
- Evidence (SBOM, provenance) against upkeep for one person.

## Decision

The owner answers of 2026-12-11 are folded in: option (a) is accepted with no live mode in
the container; local build first and GHCR later; agents build 21.10a to 21.10d during the
owner's E1 week and 21.10e after E1-Core; the scan is report-only until 2027-01-15.

1. **D1. Container mode flag.** `--container` (or `CERBERUS_APP_CONTAINER=1`) is the only
   way to bind `0.0.0.0` (IPv4 only). Without the flag, a `--host` other than `127.0.0.1`
   still returns 2. `Guard` does not change. The host port must equal the container port,
   so the `Host` check passes. In container mode the port is fixed at 8765: `--port` is
   refused with exit 2, so the `HEALTHCHECK` `Host: 127.0.0.1:8765` and the
   host-port-equals-container-port rule cannot drift. This is a refinement inside option
   (a), which the owner accepted.
2. **D2. No live mode in the image.** In container mode the app refuses `--live` and
   refuses to start if any `AWS_*` variable is set (exit 2, fixed sentences). The match is
   a prefix match, case-sensitive, on any value including empty. It covers
   `AWS_CONTAINER_*`, `AWS_WEB_IDENTITY_TOKEN_FILE`, `AWS_PROFILE` and
   `AWS_SHARED_CREDENTIALS_FILE`. boto3 is not installed: `requirements-app-live.txt` is
   never used in the image. The absence of boto3 is a tested control (see D5), so a mounted
   `~/.aws` is unusable.
3. **D3. Image.** A multi-stage build. Stage 1 is `node:24-bookworm-slim@sha256:...` (the
   tag in a comment) and runs `npm ci --ignore-scripts && npm run build`. Stage 2 is
   `python:3.12-slim-bookworm@sha256:...` and runs
   `pip install --no-cache-dir --require-hashes --no-deps -r console/requirements-app.txt`.
   It copies only `cerberus_app`, `cerberus_landing`, `cerberus_console`, `explorer.json`
   and `dist`. `USER 10001:10001`, `PYTHONDONTWRITEBYTECODE=1`. A `HEALTHCHECK` uses
   `python -c` with urllib and sends `Host: 127.0.0.1:8765` (no curl). The `.dockerignore`
   is an allowlist (`*`, then `!` entries). No ENV holds a secret, and stage 2 has no ARG at
   all. `EXPOSE 8765` only, and no `VOLUME`. The `ENTRYPOINT` is in exec form with
   `--container` built in. The app files are owned by root and are not writable by uid
   10001. The builder stage is not in the final image. The image runs with the default
   seccomp profile: never `--security-opt seccomp=unconfined`, never `--privileged`.
   Never mount `/var/run/docker.sock`. The size target
   is 200 MB or less uncompressed (U until built). The documented run flags are
   `--read-only --tmpfs /tmp --cap-drop ALL --security-opt no-new-privileges
   --pids-limit 64 --memory 256m`.
4. **D4. Publish to `127.0.0.1:` only.** `make app-docker` and the compose file hard-code
   `-p 127.0.0.1:8765:8765`. The app prints the fixed warning "publish with
   -p 127.0.0.1:PORT:PORT only". The README says the same. `make app-docker` and the
   compose file run the app on a dedicated user-defined network named `cerberus-console`,
   not the default bridge. Docker enforces only the host side: a `127.0.0.1:` publish keeps
   the host's other interfaces from reaching the port (U on Linux, see Context). Docker
   does not stop a container on the same network from reaching `<container-ip>:8765`
   directly, with an allowed Host header. The process no longer guarantees loopback.
5. **D5. CI.** A `code-ci.yml` job `console-image` builds the image and runs a smoke test
   on every console change. It does not push. The smoke test checks: health with the right
   Host returns 200 and `mode: recorded`; `Host: evil.example:8765` returns 400; a foreign
   Origin returns 403; a CSP with a nonce and `nosniff` are present; `-e
   AWS_ACCESS_KEY_ID=...` exits 2; `-e AWS_PROFILE=x` exits 2; `--live` exits 2;
   `python -c "import boto3"` fails in the image.
6. **D6. Release.** A manual `console-image-release.yml` on `workflow_dispatch`, behind a
   `release` environment that needs the owner's review. Registry
   `ghcr.io/<owner>/cerberus-console`. Immutable `console-vX.Y.Z` tags, no automatic
   `latest`, and the docs cite the digest. Actions are pinned by commit SHA. Permissions:
   `contents: read`, `packages: write`, `id-token: write`, `attestations: write`. Owner
   GitHub settings: create the `release` environment with the owner as required reviewer;
   after the first push set the package visibility to Public (GHCR packages are private by
   default) and link the package to the repository.
7. **D7. Supply-chain evidence.** An SBOM by syft (SPDX JSON). Provenance by
   `actions/attest-build-provenance` and `actions/attest-sbom`. Verify with
   `gh attestation verify oci://ghcr.io/...@sha256:... --owner <owner>`. An image scan by
   Grype (`anchore/scan-action`) or a checksum-verified Trivy binary, with the scanner
   pinned by SHA. The scan is report-only (SARIF) until 2027-01-15. After that date it
   fails the build on fixable Critical findings only. (U: check the 2026 trivy-action tag
   compromise report before choosing Trivy.)
8. **D8. Dependabot.** Add the `docker` ecosystem for `/console`, weekly, grouped, with a
   cooldown (U: the cooldown option, as in ADR 0037 D3).
9. **D9. Stages and timeboxes.** Phase 21 adds step 21.10, about 13 h, in six sub-steps.
   The hours are estimates (U). A sub-step that passes 150 percent of its hours stops for
   an owner decision, as in ADR 0035 D6.

   | Sub-step | Content | Hours |
   |---|---|---|
   | 21.10a | `--container` flag, fixed port, live and `AWS_*` refusals (pytest cases for `AWS_CONTAINER_*`, `AWS_WEB_IDENTITY_TOKEN_FILE`, `AWS_PROFILE`, `AWS_SHARED_CREDENTIALS_FILE`), banner (Opus security pass) | 2 |
   | 21.10b | Dockerfile, `.dockerignore`, `make app-docker`; `docker build`, uid 10001, write to `/` fails | 3 |
   | 21.10c | `console-image` CI job: build and smoke, no push | 2 |
   | 21.10d | Dependabot docker entry; report-only image scan as SARIF | 1.5 |
   | 21.10e | Release workflow, GHCR, SBOM, attestations; `gh attestation verify` on the first release (Opus security pass on permissions) | 3 |
   | 21.10f | README "Run in Docker" with the honest limits; acceptance rows; `adr-status.md` row | 1.5 |

   Order: the E1 owner steps come first in any week. Agents may build 21.10a to 21.10d
   during the owner's E1 week (the 21.1 to 21.3 precedent). 21.10e waits until after
   E1-Core (about 2026-12-20) and until the owner has read the first scan report. Merge
   PR #308 first (#310 merged 2026-12-11).
10. **D10. Exit and rollback.** Delete the Dockerfile, `.dockerignore`, the compose file,
    the `console-image` job, the release workflow, the Dependabot docker entry and the GHCR
    package. `make app` keeps working. There is no AWS cleanup. Kill rule: if a wrong
    publish can expose more than recorded public data, stop and withdraw the image.
11. **D11. Amends, by name.**
    - ADR 0037 D5: the bind rule gets one exception, the container mode of Decision 1,
      for IPv4 `0.0.0.0` inside the container only.
    - ADR 0037 D6: live mode is not allowed in the container.
    - ADR 0037 D3: Actions in the new workflows are pinned by SHA, and Dependabot adds the
      docker ecosystem.
    - ADR 0037 D9: Phase 21 adds step 21.10.
    - ADR 0037 D11 and its ADR 0035 D5 sentence: "loopback" means the host loopback publish
      when the app runs in the container.
    - The ADR 0037 amendment for step 21.9 (PR #310, Accepted 2026-12-11), in two places:
      (a) the bullet under "D9 amended (stages)": "SBOM, provenance and ZAP are out of
      scope until the Docker image exists"; (b) the "Out of scope and not decided here"
      item "SBOM, provenance and the Docker image." The image, SBOM and provenance move
      into scope. ZAP stays out of scope. Earlier text unchanged.
    - Not changed: ADR 0024 rules 1 to 9, ADR 0022, ADR 0031. Nothing is superseded.
12. **D12. ADR 0031 selection rule.** The work is FDE-relevant: a container is how an app
    reaches a customer laptop. It parks nothing and replaces nothing.

Honest limits for docs and posts: "Local only, recorded data, owner on one machine. Not
production, no authentication. Publish to 127.0.0.1 only; a wrong publish exposes the app
to your network, and it then exposes public data only." The words "secure" and
"production" are never used for the app, except in the negative "not production".

Out of scope and not decided here: live mode in a container, the Docker socket, a
Kubernetes or ECS deployment, a public hosted instance, image signing beyond attestations,
and multi-architecture builds.

## Consequences

**Good**

- A one-command start for a reviewer, with the same Host, Origin, CSP and fixed-error
  controls that the tests already cover.
- Evidence a reader can verify: a digest, an SBOM and a provenance attestation (after
  21.10e).
- $0 idle and no AWS resource.
- A wrong publish exposes recorded public data only.

**Given up**

- The process-level loopback guarantee. Docker enforces only the host publish. A wrong
  `docker run` (a wide publish) exposes the app to the network, and no code can detect or
  stop it (see Context). A container on the same Docker network reaches the app whatever
  the publish; it gets public data only.
- Upkeep: base image digests, Dependabot docker PRs and scan triage for one person.
- A new public artifact (a GHCR package) to maintain.
- Owner time in the E1 week for review, against the rule that E1 comes first.

**Risks**

- A wide publish. Mitigated by no live mode, no `AWS_*` variables, the hard-coded
  `127.0.0.1:` in the Makefile and compose file, the warning and the README.
- A flaw in the Guard that a bridge peer can use. Mitigated by the Guard tests and by the
  recorded-only data.
- The scan floods the owner with findings. Mitigated by report-only until 2027-01-15.
- The scanner action is compromised (U). Mitigated by the SHA pin and a checksum check.
- The image grows past 200 MB (U). Mitigated by the multi-stage build.
- A container on the same network reaches the app whatever the publish; it gets public
  data only. The dedicated `cerberus-console` network limits the peers to that network.
- A mounted `~/.aws` is unusable: no boto3, no live mode.
- `--network host` misuse: the `0.0.0.0` bind lands on every host interface. The Makefile
  and compose file never use host mode, and the README warns against it.
- IPv6: a bare `-p 8765:8765` also binds `[::]`. The `127.0.0.1:` prefix avoids it.
- Denial of service: uvicorn has no rate limit. `--pids-limit 64 --memory 256m` bounds it,
  and public data makes it acceptable.

**Reversal triggers.** A wide publish can expose anything beyond recorded public data. The
Guard accepts a wrong `Host` in the container smoke test. A step passes 150 percent of its
hours. A Critical finding has no fix after the date in Decision 7. The exit is Decision 10.

## Well-Architected

| Pillar | Question it asks | Answer |
|---|---|---|
| Security | What if the container is published to the network? | `Guard` unchanged. No live mode, no `AWS_*` variables, no boto3. Non-root, read-only root, dropped capabilities. Attestations. A wrong publish exposes public data only. The app has no authentication |
| Reliability | Does the demo start on any laptop? | Bridge mode, not host mode. A `HEALTHCHECK`. A CI smoke test on every console change. `make app` stays as the fallback |
| Operational Excellence | Upkeep for one person | `make app-docker`. Dependabot docker. A manual, gated release. One `make verify` |
| Cost | Idle cost, CI minutes, registry | $0. GHCR is free on a public repo. A few CI minutes per console change (U). No AWS resource |
| Performance | Image size and start time | 200 MB target (U). The recorded JSON is 96 KB. Minor |
| Sustainability | Minor | Release on demand, no nightly pushes. Follows Cost |

Tension: a one-command start (reliability, operations) against the loopback guarantee
(security). The resolution is to rely on the host publish for what Docker enforces, remove
the dangerous data mode from the image, and say plainly what is given up.

## Alternatives considered

| Option | Idle and per use | Effort | Gives up |
|---|---|---|---|
| **(a) A container-mode flag, no live mode (chosen)** | $0 / $0 | About 2 h for the flag | The process-level loopback guarantee; a wrong `docker run` still exposes public data |
| (b) `--network host` | $0 / $0 | No code change | The same posture on Linux, but no network-namespace isolation. Docker Desktop on macOS and Windows supports host mode only as an opt-in in recent versions (U), so it fails "one command" for reviewers |
| (c) A loopback proxy inside the container | $0 / $0 | More than (a) | The same exposed surface as (a) plus one binary and one supply-chain item. It is theatre, not a control |
| (d) No Docker | $0 / $0 | None | `make app` needs Node 24, uv and Python 3.12. Loses the one-command start and the SBOM and provenance evidence |

## Acceptance evidence

Status: Proposed. This section lists what is verified, what is unverified (U) and what is
not built. The owner takes status only. Nothing in the image is built or tested on
2026-12-11.

| Claim | Evidence | State on 2026-12-11 |
|---|---|---|
| Owner decision | Owner answers of 2026-12-11 (option (a), local first, timing, scan policy) are in the plan, section 8. Status acceptance is not given | answers given; ADR not Accepted |
| Plan reviewed | The Opus plan `docs/plans/2026-12-11-console-container-image.md` | (V) |
| Facts about the bind, the Guard and live mode | `server.py` lines 97 to 135 and 318 to 379; `live.py` lines 37 to 72; `data.py` | (V) |
| No Dockerfile, no `.dockerignore`, no docker Dependabot entry | the repository on 2026-12-11 | (V) |
| Amend note present | one note in the Status of ADR 0037 (`grep -n "Amended by \[ADR 0038" docs/adr/0037-*.md`) | done |
| ADR 0024, 0022, 0031 unchanged | a diff of those files against `origin/main` | tested: empty diff |
| `make verify` | run on this branch (record in the PR) | see the PR |
| Docker bridge client address, `ufw` bypass | a run with a probe container (21.10b) | not tested (U) |
| Docker Desktop host-mode support | Docker documentation and a macOS check | not tested (U) |
| Trivy action compromise report of 2026 | read the report before choosing a scanner (21.10d) | not tested (U) |
| Dependabot `docker` `cooldown` option | check at 21.10d | not tested (U) |
| Image size at or under 200 MB | `docker image ls` (21.10b) | not tested (U) |
| CI minutes for the image job | first CI runs (21.10c) | not tested (U) |
| `--container` flag, live and `AWS_*` refusals | pytest (21.10a) | not built |
| Non-root, read-only root, healthcheck | `docker build` and run checks (21.10b) | not built |
| Smoke test: Host 400, Origin 403, CSP, exit 2 on `AWS_*` | `console-image` job (21.10c) | not built |
| Scan report as SARIF | scan job (21.10d) | not built |
| Release, SBOM, provenance, `gh attestation verify` | first release (21.10e) | not built |
| README "Run in Docker" with the honest limits | 21.10f | not built |

Plan: [docs/plans/2026-12-11-console-container-image.md](../plans/2026-12-11-console-container-image.md).
