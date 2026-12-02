# Run D verdict: two meters (ADR 0030 Decision 15)

Run `s1128094243-bcd`, Saturday 2026-11-28. The rule is applied as written in
Decision 15. Numbers come from the CloudFront standard logs (collected to bronze,
`cdn_logs_collected: true`) and from the S3 request metrics filter
`cerberus-launch-patch` (prefix `patch/`, Sum, 60 s), read with
`cloudwatch get-metric-statistics` after the run. The bucket name is not written here.

## Windows (UTC)

| Sub-run | Start | End |
|---|---|---|
| C patch at T0 (`release_at`) | 10:47:04 | (part of `c-0`, ends 10:57:36) |
| d-cold, 50 clients on `patch2` | 10:57:37 | 10:57:51 |
| d-warm, 1 client | 10:57:52 | 10:57:54 |

## The two meters

| Meter | C patch | d-cold | d-warm |
|---|---|---|---|
| CloudFront logs: `Miss` / `Hit` | 8 / 392 | 8 / 392 | 0 / 8 |
| S3 `GetRequests` | 8 (10:47–10:48) | 8 (10:57–10:58) | inside the d-cold window |
| S3 `BytesDownloaded` | 536,870,912 | 536,870,912 | inside the d-cold window |

- Each of the 8 `patch2` chunks has exactly one `Miss` in d-cold.
- All d-cold requests were served by one POP (`IAD61-P15`), so `P = 1`.

## Verdict

- Quiet guard: S3 `BytesDownloaded` on `patch/` is 0 for 10:54:37–10:57:37. Pass.
- `F` = 536,870,912 / 67,108,864 = **8.0** over [10:57:00, 11:00:54].
- `F >= 0.95 × 8`, so the meter did not lose data.
- `F / (8 × P)` = 1.0 ≤ 1.25: **PASS**.
- Agreement: S3 `GetRequests` (8) ≤ log `Miss` × 1.05 + 1 (9.4). The meters agree.
- Collapse factor: 400 viewer cold requests / `F` = **50**.

## Notes

- Run C's patch shows the same result: 50 clients at T0, 8 origin fetches.
- Probe P (laptop) used `BLR50-P2`. All 31 of its edge requests were `Miss`
  (no other client used that POP), so its TTFB (p50 742 ms, p99 884 ms) is a
  cold Bengaluru edge with the origin in us-east-1, not a warm edge.
- CloudWatch `BytesDownloaded` for the distribution read 330.1 GB at the last
  poll, against 358.1 GB received by k6 and the probe. Run D ran after the last
  poll; Run A showed the same gap.
- `results_pull` (plan step 3, `origin_subrun.csv`) is not built. This file
  records the verdict by hand from the same numbers.
