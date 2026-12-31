# 24. Demo console: a serverless read-only terminal and landing page, live Grafana per session

Date: 2026-10-27

## Status

Accepted (2026-10-27). Amends [ADR 0007](0007-vpc-network-design.md),
[ADR 0011](0011-ci-cd-github-actions-oidc.md),
[ADR 0016](0016-prometheus-for-eks-spark.md),
[ADR 0021](0021-pipeline-status-and-alerting.md) and
[ADR 0022](0022-live-observability-for-a-recorded-run.md)
(see the Amends list in the Decision). The build steps and the facts behind
this ADR are in [the plan](../plans/2026-10-27-demo-console.md).

Amended 2026-11-02: no reserved concurrency; classic
hosted UI (see Amendment below).

Amended 2026-11-12 (Accepted 2026-11-12): the terminal is a plain DOM terminal, not
xterm.js; session rules for the page (see Amendment below).

Amended by ADR 0027 (2026-11-20): a public, anonymous, static
metrics and comparison view on the standing edge; the terminal and the live
Grafana stay invite-only. See [ADR 0027](0027-public-showcase.md).

Amended by [ADR 0035](0035-cerberus-console-v2.md) (Accepted 2026-12-08): a chat route, a role, a table and a group, plus the PWA files.

Amended by [ADR 0037](0037-console-local-product-app.md) (Accepted 2026-12-10): a second, local surface (React and FastAPI on 127.0.0.1); rules 1 to 9 and the 2026-11-12 amendment apply to it; the no-npm practice in `code-ci.yml` (a CI convention, not an ADR rule) does not bind `console/app`.

Amended by [ADR 0039](0039-console-investigator.md) (Accepted, 2026-12-13): token-checked POST routes on the local surface, where rules 1, 2, 8 and 9 are restated for one free-text message field. The Decision text is unchanged.

Amendment 1 of 2026-12-30 (Accepted 2026-12-31): rule 4 also masks a bare run of 12 digits. See "Amendment 1 (2026-12-30)" at the end of this record.

## Context

Phase 9's goal is to show Cerberus in a browser to someone who will not read
the repo. The Done-when in `docs/plan.md` is that a signed-in visitor, from a
clean browser, sees the architecture, the latest run and the dashboards, and
runs each allowlisted command. Escape and injection tests must pass in CI,
and the stack must cost $0 when stopped. Today the demo is the AWS console, a
Grafana on `127.0.0.1` and JSON files in git.

The forces:

- $0 idle and no idle billed resources (user, 2026-10-27). The budget is
  $20 a month; the forecast is about $17.2 including the 8.10 take.
- "No public inbound port" (Phases.md 9.2).
- A terminal that is safe to expose to the public internet behind a sign-in.
- Data that outlives `dev-compute`, which is destroyed after each exercise.
- Open Grafana items: ADR 0021 left "where the shared Grafana runs" to 9.1
  ("one Grafana, not two"). ADR 0022 left a read-only Grafana role and the
  removal of the in-cluster Grafana to 9.1. ADR 0023 lists both as
  follow-ups.

Findings from reading the repo, AWS (read-only, 2026-10-27) and the AWS docs:

- CloudFront VPC origins point at an ALB, NLB or EC2 instance in a private
  subnet, by ARN. Creating or updating one "can take up to 15 minutes". An
  origin must be disassociated before it is updated. Whether a public-subnet
  instance works is not documented.
- The private subnets have no egress unless `dev-compute` is up: the NAT
  gateway lives in `dev-compute` (`terraform/modules/vpc_nat/main.tf`).
- There is no domain, so a public EC2 origin has no certificate. CloudFront
  would reach it over plain HTTP across the internet, carrying session
  cookies.
- App Runner has been closed to new customers since 2026-04-30.
- `cerberus-admin` is denied `cloudfront:ListDistributions`,
  `cognito-idp:ListUserPools`, `ec2:DescribeManagedPrefixLists`,
  `ec2:DescribeImages`, `ssm:GetParameter` and `route53:ListHostedZones`.
  So 9.2 needs a root-console policy change, and whether a custom domain
  exists is unknown.
- `cerberus-ci-apply` has `apigateway:*` on `/apis` (the lineage pattern,
  ADR 0013) but no CloudFront, Cognito or EC2-instance statements.
- All three dashboards default to the last 30-60 minutes, so with
  `dev-compute` down they are empty unless opened on a past run's window.
- AMP retention is 90 days (`terraform/modules/prometheus_workspace`). The
  2026-10-13 100M run stays in AMP "until about 2027-01-11" (ADR 0022). The
  8.10 take would leave around the end of January 2027, while the
  portfolio is still in active use.
- The run records (`observability/scale/runs/*.json`, 14 files) are
  permanent and in git.

The two tensions:

- *Security against cost at the edge.* A private VPC origin is the secure
  shape but needs NAT and a slow build. A public origin is cheap but cannot
  use HTTPS without a domain.
- *"Not a shell" by hardening against "not a shell" by construction.* A web
  terminal that runs a program on a PTY is hardened. A structured API has no
  shell to harden.

The audience is hiring managers and non-engineers, invited by the owner.

## Decision

**Option C: a standing serverless terminal and landing page, with a live
Grafana built per session.** The decisions below include the user's three
answers of 2026-10-27.

**Standing resources in `dev-standing` (CI-applied).** Each is pay per
request or free, with no hourly fee:

| Resource | Why it is $0 idle |
|---|---|
| S3 site bucket | Storage only: static files, cents at most |
| CloudFront distribution (OAC to S3, `/api/*` to the API, response-headers policy) | Billed per request and per GB out; no fixed fee |
| Cognito user pool, self sign-up off, managed login | 10,000 free monthly active users for direct sign-in (Cognito pricing, read 2026-10-27); whether the Lite tier includes managed login is unverified, and Essentials has the same free allowance |
| API Gateway HTTP API with a JWT authorizer and throttling | List price $1.00 per million requests (2026-10-27); no requests, no charge |
| The `cerberus` command Lambda | Billed per invocation and duration; no provisioned concurrency |
| IAM roles `cerberus-console-cli` and `cerberus-grafana-read` | IAM has no charge |
| Athena workgroup `cerberus_platform_console` | Billed per query ($5/TB list price, 10 MB minimum per query, 2026-10-27); no queries, no charge |
| A console private subnet and route table | Subnets and route tables have no charge. The route table has no NAT route at rest |
| Log groups and the Athena result prefix | Storage cents at most; the result prefix has a 1-day lifecycle |

The `/api/*` behaviour of the distribution does not cache and forwards the
`Authorization` header (an origin request policy), so the JWT authorizer
receives the token.

Estimated idle cost is cents a month at most. This is an estimate, not a
bill reading. The list prices are list prices as of 2026-10-27 and are
rechecked in 9.2. Check Cost Explorer after the first full month.

**Per session in `envs/dev-console` (human-run, a third Terraform root).**
It follows the `dev-compute` contract: destroy leaves nothing. It creates a
t4g.small with no key pair and no public IP, a NAT gateway for the console
route table only, a CloudFront VPC origin, a distribution, a Cognito app
client, and `live.json` (the live link shown on the landing page). The
instance's security group allows inbound only from the CloudFront
service-managed group `CloudFront-VPCOrigins-Service-SG`, on the Grafana
port. Outbound is 443 only. There is no SSH and no port 22. The owner's
debug path is SSM Session Manager.
The command is `make console-session MINUTES=90`. It destroys the root from an
EXIT trap and then runs the account-wide check used by `exercise.sh`. The
check also counts tagged distributions.

Session cost is about $0.067 an hour at list prices (t4g.small $0.0168/h,
NAT $0.045/h plus $0.045/GB, public IPv4 for the NAT's EIP $0.005/h; 2026-10-27, not read from
a bill). The wake time is up to 15 to 20 minutes, because a VPC origin
"can take up to 15 minutes". That time is **unverified** until the 9.2
spike measures it. Live Grafana is for scheduled demos.

**User decisions (2026-10-27).**

1. Live Grafana is built per demo (`envs/dev-console`, $0 idle), not kept as
   a stopped instance. The stopped-instance alternative would cost about
   $0.64 a month idle for an 8 GiB gp3 disk (root size unverified) and wake
   in about 2 to 3 minutes. It stays available if the trigger in "Revisit
   if" fires.
2. One invited Cognito account per visitor. The owner creates each with
   `admin-create-user`, outside Terraform. No emails, passwords or tokens
   enter the repo.
3. AMP retention goes from 90 to 400 days.

**The command set (9.3).** `status`, `runs`, `run <id>`, `cost`, `dq`,
`slo` and `help`. Sources:

- Run records in git: `runs`, `run <id>`, `cost`, `dq`, `slo`, and the
  landing page's "latest run".
- Step Functions read APIs: `status`, and `run <id>` detail while the
  execution history lasts. Standard history lasts 90 days after close; this
  is unverified for this account.
- One fixed `status` freshness query on the gold tables, in the
  `cerberus_platform_console` workgroup with a small cutoff. The cutoff
  value and the bytes scanned are unverified.
- Never Cost Explorer from a visitor request ($0.01 per request, list
  price). `cost` reads the run record.

One Python package serves the CLI and the Lambda, so 10.5's `make status`
reuses it, as ADR 0021 requires.

**The "not a shell" rules.** The terminal is xterm.js in the browser. It
sends each command as `POST {"argv": [...]}` to the API. There is no PTY, no
host and no interpreter of visitor text on this path. The rules:

1. Input limits: `argv` has at most 8 tokens, each at most 64 characters. A
   wrong type, an empty list or a longer input gets the fixed refusal.
2. Allowlist table: the first token must be a command in the table. Each
   command has its own argument patterns (for example `run <id>` accepts one
   run id matching a fixed pattern). Anything that does not match gets a
   fixed refusal message that does not echo the input.
3. Fail closed: any exception returns the same fixed message. No stack trace
   or internal error text leaves the Lambda.
4. Output sanitising: control characters (ANSI escapes, OSC 52 and others)
   are stripped from data-derived output, to stop escape injection into
   xterm.js.
5. Banned calls: the package has no `subprocess`, `os.system`, `eval` or
   `exec`. Ruff's `S` rules enforce this in CI.
6. Fixed SQL: Athena runs only fixed statements in the dedicated workgroup
   with `enforce_workgroup_configuration`. No visitor text enters a query.
7. IAM: the role `cerberus-console-cli` is read-only. It has no
   `glue:UpdateTable` and no `s3:PutObject` on gold. The one write is
   Athena's own result object, in a dedicated prefix with a 1-day lifecycle.
8. Rate and size bounds: HTTP API throttling (for example 2 requests per
   second, burst 5; the values are to be set in 9.2), Lambda reserved
   concurrency of 2, and a 25 s timeout (the HTTP API maximum is 30 s).
9. Audit: access logs include the Cognito `sub`. This stands in for the
   missing CloudTrail trail (ADR 0023, item 14) on this path.

**Sign-in and sessions.**

- The SPA uses Cognito managed login with PKCE. The API checks tokens with
  the API Gateway JWT authorizer (no code). Whether Cognito access tokens
  validate with `client_id` rather than `aud` is to be confirmed in build.
- Terminal: a 60-minute token with no refresh in the SPA, and a 15-minute
  idle drop in the page.
- Grafana: `generic_oauth` to Cognito, everyone mapped to Viewer, login form
  off, `login_maximum_lifetime_duration` 2 h and an inactive limit of
  30 min. The instance self-terminates at the session limit
  (`instance_initiated_shutdown_behavior = terminate` plus a timer). This is
  why the session needs NAT: Grafana's server must reach the managed-login
  token endpoint.
- The landing page is public on purpose. Each origin enforces its own
  sign-in, so Lambda@Edge is not needed.

**Grafana: one file set, two hosts.** The repo's `observability/grafana/`
loads in two places:

- *Local Compose*: the owner's dev loop and recording host, with admin, the
  Editor token and the annotations from `exercise.sh`. `make grafana-up`
  assumes a new read-only role, `cerberus-grafana-read` (AMP query plus
  CloudWatch read), and passes short-lived credentials (up to 12 h) as
  environment variables. `~/.aws` is no longer mounted. The keys stay on the
  laptop.
- *The session Grafana*: visitors, Viewer only, the instance role, and an
  AMP-only datasource. The datasource file is split into `amp.yaml` and
  `cloudwatch.yaml`, so the console mounts only AMP. The reason: a Viewer can
  send any datasource query through `/api/ds/query`, and CloudWatch
  `GetMetricData` is billed per metric ($0.01 per 1,000 metrics, list price
  2026-10-27). Annotations are rebuilt at boot from the run records. The
  story dashboard's CloudWatch Mixed panel gets an annotation-based
  fallback; the 1-minute CloudWatch data for the 100M run expires around
  2026-10-28 anyway (ADR 0022 amendment).

The in-cluster Grafana and the `cerberus-grafana` IRSA role are removed
after the 8.10 take, never before. Nothing in `dev-compute` changes before
then.

**AMP retention: 400 days** (one line in `prometheus_workspace`, CI-applied).
The 2026-10-13 100M run would otherwise leave Grafana around 2027-01-11.
Storage is $0.03 per GB-month (list price, 2026-10-27). About 15 exercise
windows of at most about 10k series is an estimated well under 1 GB, so
under $0.03 a month. This is an estimate. The ADR 0021 queries (`[30d]`, a
90-day window) do not change. Whether raising retention keeps existing
samples is unverified; build step 5 checks it.

**Rejected:**

- Option A, one start/stop EC2 hosting everything (about $0.64 a month idle,
  landing dark when stopped, a PTY on a host), unless the revisit trigger
  fires.
- Option B, a per-session stack for everything (the landing page would be
  dark, and the URL unstable).
- Option D, "serverless Grafana": App Runner is closed; Fargate cannot be a
  VPC origin, and a public origin needs a certificate for a domain we do not
  have; Lambda gives one SQLite per instance and a cold-start fan-out per
  panel.
- Option E, an SSM port-forward only. A visitor would need an AWS identity
  in the platform account. It stays as the owner's debug path.
- ttyd, GoTTY and WeTTY. They run a program on a PTY or a login, so the
  escape surface is the program plus anything it starts. An allowlist is
  the wrong fit.
- A public-subnet EC2 origin with a CloudFront prefix-list security group
  (no certificate, above); Lambda@Edge auth (not needed, and it adds
  replica-deletion lag); an ALB with Cognito (needs a domain and a
  certificate; a standing ALB is about $16 a month, estimate); Cloudflare
  Tunnel (a third-party vendor in an AWS portfolio).

**Amends:**

- ADR 0007: a console subnet and a session NAT.
- ADR 0011: a third root, `dev-console`, with the `dev-compute` contract.
- ADR 0016: "Viewing" (the in-cluster Grafana is removed) and retention
  (90 to 400 days).
- ADR 0021: the shared Grafana is settled, and the file set is split by
  datasource.
- ADR 0022: the read-only role replaces the mounted keys, and console
  annotations come from the run records.

Each amended ADR gets a one-line note in its Status. Their Decisions are not
rewritten. If this ADR is not accepted, the notes are removed.

**Build steps** (details and checks are in
[the plan](../plans/2026-10-27-demo-console.md), section 7):

1. This ADR, the plan file and the Phases.md and `docs/plan.md` wording.
2. IAM prerequisites: a seventh `cerberus-admin` policy by root paste, and
   CI role statements.
3. A spike of about $0.10: measure VPC origin create and destroy times, the
   WebSocket upgrade and leftover ENIs.
4. Read-only roles, the console subnet and local Grafana on short-lived
   credentials.
5. AMP retention to 400 days.
6. The command set package, with fixtures and ruff `S` rules.
7. The standing edge, applied locally first, then by CI.
8. The landing page.
9. The terminal panel.
10. The live Grafana session.
11. Remove the in-cluster Grafana, only after the 8.10 take.
12. Safety suite and live check (9.6).
13. Well-Architected pass, the next free ADR number, and milestone (9.7).

## Consequences

**Good**

- *Cost:* $0 idle, with every standing resource listed above and why each is
  $0. Per-session cost is about $0.067 an hour (list prices).
- *Reliability:* the terminal and landing page are always available, even
  when `dev-compute` and the Grafana session are down.
- *Security:* "not a shell" is true by construction. The visitor-path costs
  are hard-bounded by throttling, reserved concurrency, fixed SQL, a
  workgroup cutoff and no Cost Explorer calls. Static admin keys leave the
  Grafana container, which removes the Grafana part of ADR 0022's accepted
  risk. ADR 0023's `identities` question stays HIGH, because the access
  keys are still not rotated.
- *Operational Excellence:* history is viewable for 400 days. One Grafana
  file set serves both hosts. Graviton (t4g) also starts ADR 0023's
  "Graviton never evaluated" item.

**Given up**

- No PTY: no tab completion beyond our own and no real terminal feel.
- The Grafana URL changes per session. The landing page shows the live link
  while a session is up.
- Up to about 20 minutes to bring Grafana up (unverified, above).
- A third Terraform root.
- The console Grafana has no CloudWatch datasource.
- The Grafana-path cost is bounded by invitation only, because a Viewer has
  API access.
- A running session trips `exercise.sh`'s account-wide check, which is
  correct but noisy.
- If `make console-session` dies before its EXIT trap (laptop sleep, crash
  or lost network), the instance still terminates itself, but the NAT
  gateway and its EIP keep billing at about $1.20 a day (list price:
  $0.045/h plus $0.005/h, 2026-10-27) until `terraform destroy` runs in
  `envs/dev-console`. The AWS Budgets alerts are the backstop. Re-run the
  account-wide check after any interrupted session.
- IAM work: a new `cerberus-admin-console` policy pasted at the root
  console (the `iam-and-governance` policy file is 5,954 bytes against the
  6,144-character limit, so the new one is a seventh file), CI role
  statements, and a local first apply.

**To confirm in build** (each in the plan's section 8):

- VPC origin create and delete times, leftover ENIs or security groups, and
  an HTTP and WebSocket path to a private-subnet instance.
- Grafana and AMP plugin 3.2.0 `linux_arm64` builds (otherwise t3.small at
  about $0.0208/h, list price).
- Grafana 13 `generic_oauth` with Cognito managed login, the Viewer role
  mapping, and a Viewer's access to Inspect.
- Whether Cognito Lite includes managed login, and JWT authorizer behaviour
  with access tokens.
- Step Functions read APIs are not billed, and the `status` Athena query's
  bytes scanned and cutoff.
- Whether the AMP plugin and CloudWatch datasource read session credentials
  from environment variables in Compose.
- All list prices, rechecked in 9.2 and against Cost Explorer.

**Revisit if**

- The session takes more than 20 minutes up, or its teardown leaves
  resources. Then switch the Grafana host to a stopped instance (option A).
  That needs the user's consent to about $0.64 a month idle.
- A domain is acquired (a public origin with HTTPS becomes possible).
- Invites go beyond a handful of people.
- Phase 10 series replace the run-record annotations.

## Amendment (2026-11-02): rate bounds and sign-in pages for the standing edge

Status: Accepted (2026-11-09). The plan is
[2026-11-02-standing-edge.md](../plans/2026-11-02-standing-edge.md). It
changes the text of rule 8 (reserved concurrency), the first "Sign-in and
sessions" point (managed login), and the "reserved concurrency" bound in
Consequences (Security). The original text stays as written.

### Context

- The account Lambda concurrency limit is 10 and adjustable, measured
  2026-10-27 and read again 2026-11-02 (plan F2 and F11). You can reserve at
  most the unreserved account concurrency minus 100 ([Lambda reserved
  concurrency](https://docs.aws.amazon.com/lambda/latest/dg/configuration-concurrency.html),
  plan F16), so reserving 2 needs a limit of at least 102. New accounts get
  reduced quotas that AWS raises with usage, and the timing is unknown
  ([Lambda quotas](https://docs.aws.amazon.com/lambda/latest/dg/gettingstarted-limits.html),
  plan F17). `cerberus-admin` cannot file a quota request.
- AWS provider 5.100.0 has no managed-login branding resource (schema dumped
  2026-11-02, plan F10). Managed login without a style does not work
  ([DeleteManagedLoginBranding](https://docs.aws.amazon.com/cognito-user-identity-pools/latest/APIReference/API_DeleteManagedLoginBranding.html),
  plan F20).
- The HTTP API JWT authorizer checks `client_id` only when `aud` is absent.
  It cannot tell ID tokens from access tokens without a route scope ([JWT
  authorizers](https://docs.aws.amazon.com/apigateway/latest/developerguide/http-api-jwt-authorizer.html),
  plan F21).

### Decision

1. No reserved concurrency. `command_reserved_concurrency` stays a variable,
   with the default unreserved.
2. Stage throttling of 1 request per second, burst 3, replaces the example
   values in rule 8.
3. In-function bounds: ListExecutions cached 30 s, freshness 300 s, a 60 s
   negative cache, and Athena result reuse for 5 minutes.
4. The classic hosted UI (`managed_login_version = 1`) on the Essentials
   tier, until the AWS provider moves to 6.x.
5. The JWT audience is the app client ID, and the route requires the
   `openid` scope.

### Consequences

- Good: `terraform apply` works in any account, and no root action is
  needed. The worst month at the throttle is about $3.4 with result reuse
  and about $7.7 without (plan section 10).
- Given up: no per-function ceiling. A signed-in abuser can crowd out other
  visitors (one shared throttle) and, during slow Athena calls, use several
  of the account's 10 slots shared with the pipeline Lambdas. The sign-in
  pages keep the classic look. Grafana's `generic_oauth` sign-in (step 10)
  uses the same classic pages.
- Revisit if: the account limit reaches at least 102 (then reserve 2); the
  provider is on 6.x (then managed login); invites go beyond a handful
  (already a trigger above).
- It closes two "To confirm in build" items: Cognito Lite has no managed
  login ([feature plans](https://docs.aws.amazon.com/cognito/latest/developerguide/cognito-sign-in-feature-plans.html),
  plan F18), and access tokens validate by `client_id` (plan F21).

## Amendment (2026-11-12): a plain DOM terminal instead of xterm.js

Status: Accepted (2026-11-12). The user chose option B and accepted it on
2026-11-12 (#149). The plan is
[2026-11-12-terminal-panel.md](../plans/2026-11-12-terminal-panel.md). It
replaces "The terminal is xterm.js in the browser" and rule 4's "to stop
escape injection into xterm.js" (now "into the page"); rule 4 itself and
the original text stay as written.

### Context

- xterm.js 6.0.0 creates `<style>` elements at run time, so it needs
  `style-src 'unsafe-inline'`. The CSP is `style-src 'self'` today (plan F1,
  F17). A static S3 origin cannot send a per-response nonce, and a hash fails
  on dynamic content.
- Rule 4 strips every ANSI and control sequence on the server, so the
  escape-sequence renderer in xterm.js would get no input (plan F18).
- The terminal page holds the access token, so it is the most sensitive page.
  The audience is hiring managers and other non-engineers, some on phones.

### Decision

1. The terminal is a plain DOM terminal: same-origin `terminal.js` and
   `terminal.css`, an output log (`role="log"`, lines added with
   `textContent` only) and one input. The CSP does not change. In rule 4,
   "to stop escape injection into xterm.js" now reads "to stop escape
   injection into the page".
2. Sign-in is authorization code with PKCE S256. The verifier, the state and
   the creation time live in one `sessionStorage` key during the redirect
   only, at most 5 minutes (an authorization code is valid for 5 minutes).
   The page reads and deletes the key first, and rejects a state mismatch.
3. The access token lives in memory only. The ID and refresh tokens are
   discarded at once and never stored or refreshed. A reload means a new
   sign-in.
4. The hard limit is min(sign-in + 60 minutes, the access token `exp`).
   The idle drop is 15 minutes without a keypress or command. Both are
   checked on wall-clock time (an interval, visibility and focus events,
   and before each send), not on timers alone.
5. At the idle drop, at the hard limit, and on Sign out, the page clears the
   token and redirects to the Cognito `/logout` endpoint, because the hosted
   UI cookie would otherwise sign the visitor back in without a password.
   This needs one more registered logout URL,
   `https://<cf>/terminal/index.html`.
6. The client ID and the auth domain come from a runtime `config.json`
   that the publish script writes from Terraform outputs. They are not in
   git.
7. The page does no client-side filtering of input. The server is the only
   judge (rules 1 to 3).

### Consequences

- Good: `style-src 'self'` on every page, no third-party code on the token
  page, an estimated 10 KB instead of about 496 KB (the xterm.js 6.0.0 JS and
  CSS), and native input and screen readers work on phones.
- Given up: the xterm.js name, and cursor-addressed terminal behaviour. Both
  are unused: there is no PTY, there is one request per line, and the output
  is plain text. The idle drop is client-side only: a token copied out of the
  page still works until its 60-minute `exp` and cannot be refreshed. The
  server enforces the 60 minutes through the JWT authorizer.
- Unverified: the hosted UI cookie lifetime (believed 1 hour) and whether
  `/logout` clears the classic hosted UI cookie (plan F8). The live check
  tests it. Verified 2026-11-12 (live step 7): `/logout` clears it, and the
  next sign-in asks for the password.
- Revisit if: the server ever sends styled or ANSI output, or a PTY returns;
  the live check shows the classic hosted UI cookie survives `/logout` (then
  accept and document it, about 1 hour, or wait for managed login with
  `prompt=login`); or the provider is on 6.x (managed login, as in the
  2026-11-02 amendment).

## Amendment 1 (2026-12-30): rule 4 masks a bare 12-digit run

Status: Accepted (2026-12-31). The owner answered "I accept Amendment 1" on 2026-12-31 for the text as written (option (a) of O1: a bare 12-digit run only). Rule 4 is not rewritten; this amendment adds to it. Owner choice O1 stays open as a later add-on: masking the dashed 4-4-4 form would be a new small amendment. The build is not done.

### Summary for the PR

- Adds a bare-run mask (exactly 12 ASCII digits, no digit on either side) in both sanitisers. The ARN rule does not change.
- Changes the shared fixture case `digits_outside_arn` (`sanitize_parity.json`, lines 84 to 85) to `run <ACCOUNT_ID> is not an ARN`.
- States the limits in "Scope of the guarantee".
- Open owner choice O1: also mask the dashed form `1234-5678-9012`?
  - (a) Bare 12 digits only. The owner's 2026-12-30 answer and the current text.
  - (b) Bare plus dashed 4-4-4. The Sonnet review recommends (b). Cost: the regex `_DASHED_ID` (`agents/cerberus_core/masking.py`, line 106) in `sanitize.py` and `sanitize.ts`, plus fixture cases. Low false-positive cost: run ids, ISBN-13 with uneven groups, 16-digit card numbers and 3-3-4 phone numbers do not match.
  - Space and dot groups stay unmasked under both options. The owner decides.

### Context

Finding F-9. The Phase A test phase of [ADR 0050](0050-console-product-shell.md) found that the terminal client hides a run of 12 or more digits only inside an `arn:aws` string. A bare 12-digit number, such as an AWS account ID on its own, reaches the screen as plain text. The Python sanitiser behaves the same way.

Rule 4's text mentions xterm.js. It is outdated (plain DOM terminal since the 2026-11-12 amendment) and is not changed here.

Facts, with the file paths (V = checked in the repo on 2026-12-30):

- Rule 4 in the Decision covers control characters only. It does not name the account mask. The sanitiser code cites rule 4 for the ARN mask (V: `console/client-core/src/sanitize.ts` header; `console/cerberus_console/sanitize.py` docstring).
- The TypeScript sanitiser `clean()` hides `\d{12,}` only inside `arn:aws[a-z-]*:\S*`. The constants are `ARN` and `LONG_DIGITS` (V: `console/client-core/src/sanitize.ts`).
- The Python sanitiser `_chars()` does the same with `_ARN` and `_LONG_DIGITS` (V: `console/cerberus_console/sanitize.py`).
- The replacement text is `<ACCOUNT_ID>` in both (V).
- Two other masks already hide a bare 12-digit run with digit boundaries, `(?<!\d)\d{12}(?!\d)`: `agents/cerberus_core/masking.py` (`_ACCOUNT`) and the Rust oracle `rust/cerberus-core/src/mask.rs` (fn `account`) (V).
- The export file mask `maskExport` in `console/client-core/src/export.ts` already hides every run of 12 or more digits as `[ACCOUNT_ID]` (V). It is outside this amendment.
- CLAUDE.md states: "Mask 12-digit numbers in pasted output." (V)
- The owner's answer of 2026-12-30, given as a dialog answer, was "Mask bare 12-digit numbers only (recommended)". The owner chose the recommended option. It widens the mask in both sanitisers to a bare 12-digit run. A token-looking string stays as text.

### Decision

Rule 4 also masks a bare run of 12 digits: exactly 12 ASCII digits with no digit directly before or after them. Each such run in the text the sanitiser returns becomes `<ACCOUNT_ID>`.

The ARN rule does not change. Inside an `arn:aws` string, any run of 12 or more digits stays hidden (ADR 0026 gap 7, as the code comments say).

Why exactly 12 for a bare run, and not 12 or more:

1. It is the rule that `agents/cerberus_core/masking.py` and the Rust oracle already use. They share the same length and boundary rule. The core masking (`agents/cerberus_core/masking.py`) and the Rust oracle also mask Unicode digits; the sanitisers cannot see them, because they turn every non-ASCII character into `?` before the bare rule runs.
2. CLAUDE.md says "12-digit numbers", not "12 or more".
3. A longer digit run is not one account ID. A 13-digit epoch-millisecond value (a general fact, not from this repo) stays readable. The existing test `console/client-core/src/sanitize.test.ts` expects `12345678901234` (14 digits) to stay as text, and that test still passes.

Order: the ARN rule runs first, then the bare rule runs on the rest. The bare rule runs after the control-character step, which turns every non-ASCII character into `?`. So a non-ASCII digit never reaches it. Neither sanitiser does this order yet; slices S1 and S2 implement it.

### Scope of the guarantee

The bare rule is a safety net for accidental display. It is not a defence against an adversary. These split forms stay visible, and the tests pin them as known limits:

- a newline between digit groups, for example `123456` newline `789012`;
- a zero-width character, which becomes `?`; the digits on both sides stay visible;
- a space, for example `123 456 789 012` (documented not masked);
- a dot, for example `123.456.789.012` (documented not masked);
- a hyphen, for example `123456-789012` (the dashed 4-4-4 form is open choice O1);
- a letter between digit groups, for example `1234a56789012`.

What protects the account ID otherwise:

- CLAUDE.md (Safety): no account IDs in data or files. This governs what we write.
- The core mask before the model call: `mask` in `console/cerberus_investigator/context.py` (line 43).
- The sanitiser is display-side. It cleans output: `clean()` in the client-core API path (`console/client-core/src/api.ts`), and `clean_text` and `clean_data` in `console/cerberus_console/api.py` (lines 51 to 52). It is not the control for stored data or for model input.

### False-positive analysis

| Input | Masked by the new rule? | Reason |
|---|---|---|
| `123456789012` alone | yes | exactly 12 digits |
| `12345678901` (11 digits) | no | under 12 |
| `1234567890123` (13 digits) | no | a longer run |
| `12345678901234` (14 digits) | no | a longer run; `sanitize.test.ts` pins it |
| 13-digit epoch milliseconds (general fact) | no | a longer run |
| 10-digit epoch seconds (general fact) | no | under 12 |
| run id `demo-100m-20261108T135119Z` | no | digit groups of 3, 8 and 6, split by `-` and `T` |
| `arn:aws:iam::123456789012:role/x` | yes, by the ARN rule | unchanged rule |
| `arn:aws:s3:::123456789012-data` | yes, by the ARN rule | unchanged rule |
| `ab123456789012cd` | yes | letters are not digits (a decision: fail closed) |
| a run of twelve fullwidth digits (written out, not pasted here) | no digit reaches the rule | each becomes `?` first |
| `123456` newline `789012` | no | a newline ends the run; the digits stay visible (R2) |
| `1234` zero-width space `56789012` | no | the space becomes `?` first; the digits stay visible (R2) |
| 12-digit byte count in a run record | yes, if printed as text | run records hold such counts (V: ADR 0027); the terminal does not print them (unverified); see R3 |

### Numbers printed to the screen

Decision: client meters get no exemption, and no thousands separators are added to them.

- The status line runs `clean()` over its items (V: `console/tui/src/status.tsx` line 66), so a meter with a bare 12-digit number is masked. Separators are not added to avoid the mask.
- Cost meters stay under 12 digits: the caps are $20 a month (CLAUDE.md) and the $3 E1 ceiling (V: `docs/adr-status.md`). The ledger's `MAX_WHOLE_DIGITS = 12` is a storage bound, not a cap.
- Token limits were not read (unverified). A 12-digit token count shows as `<ACCOUNT_ID>`, a visible fail-closed result that S3 tests and reports.

### Where it applies

| Surface | Change | Files |
|---|---|---|
| Client sanitiser (TUI and web) | yes | `console/client-core/src/sanitize.ts`, `clean()` |
| TUI | no code change; uses `clean()` and `pasteText()` | `console/tui/src/app.tsx`, `console/tui/src/draft-file.ts`, `console/tui/src/status.tsx` |
| Web | no code change; uses `clean()`; S3 adds a test | `console/web/src/composer.tsx`, `console/web/src/bound.ts` |
| Python sanitiser (server) | yes | `console/cerberus_console/sanitize.py`, `_chars()` |
| Export file mask | no | `console/client-core/src/export.ts`, `maskExport` (already 12 or more) |
| Investigator masking | no | `agents/cerberus_core/masking.py` (already exact 12) |
| Rust oracle (ADR 0049) | no | `rust/cerberus-core/src/mask.rs`, fn `account`; `rust/cerberus-core/corpus/mask.jsonl` |

The Rust oracle's `account` rule already equals the new bare rule for ASCII digits. Its tests (`account_is_twelve_unicode_digits_alone`, and the corpus lines) pin the money-core behaviour, which does not change. The oracle and its corpus do not change.

### What stays unchanged

- The ARN rule: 12 or more digits inside `arn:aws`.
- No token rule is added. A bare 12-digit run inside a token-looking string is masked at the digits only. The control-character rule, the `<ACCOUNT_ID>` text, the export mask, the marks note check and the ledger do not change.

### Consequences

- A paste in the TUI (`pasteText`) shows `<ACCOUNT_ID>` for a bare 12-digit run. The draft text that reaches the server changes. The owner should know this. It is the intent of "mask pasted output".
- The test `console/tui/src/app.test.tsx` (lines 511 to 514) pins the old paste text. It must change in slice S3.
- The shared parity fixture `console/tests/fixtures/sanitize_parity.json` gains new cases. Both languages run it. The existing case `digits_outside_arn` changes: `run 123456789012 is not an ARN` becomes `run <ACCOUNT_ID> is not an ARN` in Python and TypeScript (S1 and S2).
- Threat model row 47 and the terminal sanitiser rows need the new test names after the slices.
- The Python rule covers strings only. `clean_data` keeps an `int` as it is (R3).

### Risks

- R1. A 12-digit account ID glued to more digits is not masked, for example `1234567890123`. A longer number is not one account ID, and an ARN string is still hidden in full.
- R2. A control character or a newline inside an account ID splits the run. The digits stay visible. The tests pin this, so it is a known limit and not a silent one. Decision: digits on both sides of a removed character do not join. The `?` that replaces a removed non-ASCII character would act as a wildcard, so hostile text such as `12?34...` would be masked. The limit stays documented (see "Scope of the guarantee").
- R3. Accepted. `clean_data` keeps a Python `int` unchanged, so a 12-digit `int` in server data is not masked there. A client must print server numbers through `clean()`. Whether each client does this is unverified. S3 checks the runs, replay and security screens for byte counts, as a checked item (run records hold such counts, ADR 0027).
- R4. A 12-digit whole-dollar cost or token count shows as `<ACCOUNT_ID>` (fail closed). The caps make a 12-digit cost unlikely; the token limits are unverified.

### Tests needed

1. A bare 12-digit run becomes `<ACCOUNT_ID>`, in `clean()` (TypeScript) and `_chars()` (Python).
2. An 11-digit run stays.
3. A 13-digit run stays (`1234567890123`).
4. A 14-digit run stays (`12345678901234`; the existing `sanitize.test.ts` case).
5. Digits inside words: `ab123456789012cd` becomes `ab<ACCOUNT_ID>cd`.
6. A run id, `demo-100m-20261108T135119Z`, stays.
7. A 13-digit epoch-millisecond value stays.
8. An ARN keeps the full-run mask (`console/tests/test_sanitize.py`, the 13-digit ARN test).
9. A 12-digit number split by a newline stays as digits (R2).
10. A 12-digit number split by a zero-width character stays as digits, with `?` in place of the character (R2).
11. A fullwidth digit run leaves no digit in the output.
12. A token-looking string (for example `AKIAIOSFODNN7EXAMPLE`) stays as text.
13. The parity fixture cases pass in both languages, including the changed case `digits_outside_arn`.
14. The TUI paste test expects `<ACCOUNT_ID>` (`console/tui/src/app.test.tsx`).
15. A 12-digit Python `int` stays an `int` in `clean_data` (R3).
16. A status-line meter with a 12-digit count shows `<ACCOUNT_ID>` (R4).
17. A space split (`123 456 789 012`) and a dot split (`123.456.789.012`) stay as text. Documented not masked.
18. A hyphen split (`123456-789012`) and a letter split (`1234a56789012`) stay as text. Documented not masked.
19. A web test through `clean()` shows a bare 12-digit run as `<ACCOUNT_ID>` (S3).

### Slices

| Slice | Files | Hours |
|---|---|---|
| S1 Python sanitiser | `console/cerberus_console/sanitize.py`; `console/tests/test_sanitize.py`; `console/tests/fixtures/sanitize_parity.json` | 1 (U) |
| S2 Client sanitiser | `console/client-core/src/sanitize.ts`; `console/client-core/src/sanitize.test.ts` | 1 (U) |
| S3 TUI and web tests | `console/tui/src/app.test.tsx`; `console/tui/src/hostile.test.tsx` if it pins the old text; web tests if they pin it | 1 (U) |
| S4 Rust oracle | none | 0 |
| S5 Threat model rows | `docs/security/console-threat-model.md` | 0.5 (U) |

(U) means unverified: an estimate, not a figure from a source.

- S1 and S2 both change the shared fixture case `digits_outside_arn` (`sanitize_parity.json`, lines 84 to 85) to `run <ACCOUNT_ID> is not an ARN`. Both test suites must pass with it.
- S3 adds a web test through `clean()` in `console/web/src/composer.tsx` and `console/web/src/bound.ts`. It is a required test, not a test that only pins old text. Exports are already covered: `maskExport` (`console/client-core/src/export.ts`) masks 12 or more digits after `clean()`. The marks note check (`checkNote`, `console/client-core/src/marks.ts`) stays "not verified".
- S3 also checks byte counts on the runs, replay and security screens (R3).

Sonnet security review needed: yes. The rule is part of rule 4. R2 and R3 carry the decisions above; the review checks them and R1, and O1 stays with the owner.

### Acceptance evidence

| Claim | Evidence | State |
|---|---|---|
| The owner's dialog answer of 2026-12-30 | this record, Context | done 2026-12-30 |
| The owner says "I accept" for this text | owner word | done 2026-12-31 ("I accept Amendment 1"; text as written, option (a)) |
| Owner choice O1 (bare only, or also dashed 4-4-4) | this record, "Summary for the PR" | option (a) accepted as written; the dashed form stays open as a later add-on |
| Slices S1 to S3 with their tests | per-slice evidence | pending |
| S4: the Rust oracle is unchanged and stays green | `make rust-oracle-test` output | pending |
| Sonnet security review | review record | pending |
| Threat model rows updated | `docs/security/console-threat-model.md` | pending |
