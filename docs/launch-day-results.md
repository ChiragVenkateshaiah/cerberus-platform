# Launch-day results

Written by `launch/results_render.py` from the run records, the cost ledger and the extracts of `launch/results_pull.py`. A number with no input reads "not measured". Each number carries a source tag in square brackets.

Extracts: exercise run `dl-100000000-20261128t115822z`, sessions `s1127092135-a`, `s1127100843-a`, `s1128094243-bcd`, pulled 2026-12-02 [extracts/manifest.json].

## The runs

| Run | Scenario | HOLD | Start (UTC) | End (UTC) | k6 requests | curl requests |
|---|---|---|---|---|---|---|
| `s1127092135-a` | a | yes | 2026-11-27T09:22:26Z | 2026-11-27T09:29:35Z | not measured | 1 |
| `s1127100843-a` | a | yes | 2026-11-27T10:09:08Z | 2026-11-27T10:32:34Z | 105 | 4 |
| `s1128094243-bcd` | bcd | yes | 2026-11-28T09:53:32Z | 2026-11-28T10:59:08Z | 1005321 | 4 |

[run.json] The session's own `curl` checks also reach the edge, so the CDN logs of a small run (Run A) read a few lines higher than the k6 request count (`launch_session.sh`, `curl_requests`).

## 1. Release window (synthetic telemetry)

![Release window](img/launch/release-window.svg)

For everyone: a release does not hit all players at once. Each zone opens at its own midnight, so demand arrives in waves, one per zone. Licences granted: 1,973,374; busiest minute in one zone: 16620; licence requests refused before release: 26053 [extracts/release_window.csv].

## 2. ISP load (modelled)

![ISP heatmap](img/launch/isp-heatmap.svg)

For network and capacity planning: which ISP would carry the most traffic, and when. This is modelled from synthetic telemetry, not measured. Busiest ISP: isp_17_a at 9932.99 Gbps, 2026-11-18 22:29 UTC; all ISPs together peak at 34178.75 Gbps [extracts/isp_peak.csv]. The heatmap shows the highest minute of each hour [extracts/isp_hour.csv].

## 3. Cache offload (single metro, 50 virtual clients)

![Cache hit ratio](img/launch/cache-offload.svg)

For finance and operations: every request the cache answers is a request the origin does not pay for. Request-based offload by POP and URI class, HOLD run(s) `s1127092135-a`, `s1127100843-a`, `s1128094243-bcd` [extracts/cdn_class.csv, run.json].

| POP | URI class | Hit ratio |
|---|---|---|
| BLR | build | 0.0% |
| BLR | other | not measured |
| IAD | build | 95.8% |
| IAD | other | not measured |
| IAD | patch | 97.1% |

Run D is a cold patch (`d-0`, 50 clients at T0) then a warm repeat (`d-1`, one client). Edge results inside each sub-run window:

| Run | Sub-run | Window (UTC) | Requests | Hits | Origin misses | Hit ratio |
|---|---|---|---|---|---|---|
| `s1127100843-a` | a-0 | 2026-11-27T10:12:40Z to 2026-11-27T10:31:51Z | 107 | 0 | 104 | 0.0% |
| `s1128094243-bcd` | b-0 | 2026-11-28T09:57:22Z to 2026-11-28T10:27:08Z | 3,233 | 3,072 | 160 | 95.0% |
| `s1128094243-bcd` | c-0 | 2026-11-28T10:27:09Z to 2026-11-28T10:57:36Z | 1,001,681 | 1,672 | 8 | 99.5% |
| `s1128094243-bcd` | d-0 | 2026-11-28T10:57:37Z to 2026-11-28T10:57:51Z | 401 | 392 | 8 | 98.0% |
| `s1128094243-bcd` | d-1 | 2026-11-28T10:57:52Z to 2026-11-28T10:57:54Z | 8 | 8 | 0 | 100.0% |

[extracts/cdn_subrun.csv, results/*.window.json]

Run C: about 1,000,001 of its requests are licence checks answered by the edge Function [extracts/cdn_subrun.csv]; the ratio above covers only its chunk requests (Hit, RefreshHit, Miss). Whole session, all chunk requests: edge hit ratio 96.7% [release-window.json].

Cold 98.0%, warm 100.0% [extracts/cdn_subrun.csv].

## 4. Time to first byte

![Time to first byte](img/launch/ttfb.svg)

For product and operations: how long a player waits before data starts. The client numbers and the server numbers use different clocks and are never mixed.

| Run | Instance p50 / p99 (ms) | Probe P p50 / p99 (ms) |
|---|---|---|
| `s1127100843-a` | 122 / 216 | 757 / 1097 |
| `s1128094243-bcd` | 2 / 67 | 742 / 884 |

Instance p50 / p99 is the summary with the most requests in each run, not the whole run (`s1127100843-a`: a-0; `s1128094243-bcd`: c-0) [results/*.json, probe-p.json].

| POP | Edge TTFB p50 / p99 (ms) |
|---|---|
| BLR | 704 / 771 |
| IAD | 1 / 2 |

[extracts/cdn_run.csv, run `s1128094243-bcd`]

## 5. Cost

![Cost](img/launch/cost.svg)

For finance: what the launch cost and whether it stayed inside the limits. Attributable spend (November Usage minus the baseline) $4.17 of $25: within the $25 stop rule. Account total $15.38 of $40: within the $40 ceiling. Ledger sum $6.63, shown beside these and not added [extracts/cost.json, launch/cost_baseline.json, ledger.jsonl].

| Run | Kind | Ledger estimate | Ledger corrected | Cost Explorer that day |
|---|---|---|---|---|
| `dl-1000000-20261127t125900z` | exercise | $1.00 | $0.38 | not separable (3 runs that day) |
| `dl-100000000-20261128t115822z` | exercise | $1.50 | $0.68 | not separable (3 runs that day) |
| `s1127092135-a` | session | $1.60 | $1.26 | not separable (3 runs that day) |
| `s1127100843-a` | session | $1.60 | $1.36 | not separable (3 runs that day) |
| `s1128041638-bcd` | session | $1.20 | $1.23 | not separable (3 runs that day) |
| `s1128094243-bcd` | session | $1.80 | $1.72 | not separable (3 runs that day) |

Cost Explorer that day is the whole account for that date, background spend included, and is shown only when the run is the only ledger run that day.

| Unit cost | Value | Basis |
|---|---|---|
| Per GB | $0.011 | all attributable spend / k6 bytes (upper bound) |
| Per million events | $0.010 | exercise ledger cost / 101,000,000 events requested |

[k6 bytes counters, ledger.jsonl, run.json]

### Bytes: planned, quota, k6 and CloudWatch

| Run | Planned [run.json planned_gb] | Budget = nftables quota [run.json budget_bytes] | k6 bytes, instance [results/*.json] | k6 bytes, probe P [probe-p.json] | CloudWatch BytesDownloaded [run.json] |
|---|---|---|---|---|---|
| `s1127092135-a` | 6.845 GB | 5.315 GB | not measured | not measured | not measured |
| `s1127100843-a` | 6.845 GB | 5.315 GB | 4.832 GB | 2.013 GB | 6.316 GB |
| `s1128094243-bcd` | 356.902 GB | 390.378 GB | 354.889 GB | 2.013 GB | 330.147 GB |

Planned GB include probe P. The budget is the planned instance bytes x 1.10 and is the quota the instance enforced (`launch/plan_bytes.py`). CloudWatch is the highest sum the layer 4 poll read; it lags, so a short run can read low or not measured. It is an independent count of what the edge sent: compare it with k6 bytes of instance and probe P together.

`s1127092135-a`: nftables quota comparison not measured (no k6 summary or no budget).
`s1127100843-a`: instance k6 body bytes 4.832 GB are 90.9% of the nftables quota 5.315 GB: within the quota (nft also counts headers, the seed and SSM, so this reads slightly low).
`s1128094243-bcd`: instance k6 body bytes 354.889 GB are 90.9% of the nftables quota 390.378 GB: within the quota (nft also counts headers, the seed and SSM, so this reads slightly low).

## 6. Scale

![Scale](img/launch/scale.svg)

For leadership: how far this test is from the real thing. One region; 33.03 Tbps is a total exchange peak, so this is the shape of a launch, not its size. Measured: highest one-minute average 13.44 Gbps (s1128094243-bcd at 2026-11-28 10:47 UTC) [extracts/cdn_minute.csv]; highest 10-second average 15.3 Gbps from T0 [release-window.json]; modelled peak 34178.75 Gbps, separate and synthetic [extracts/isp_peak.csv]; target 33,030 Gbps [docs/plans/2026-11-25-launch-day.md, section 2, R2].

The synthetic model peaks about 3.5% over the target figure and is not a measurement.
