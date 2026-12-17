# Initial bounded upload measurements

See the [new dedicated-session measurements](CONCURRENCY.md) for the updated pipeline and higher concurrency.

The single-worker pipeline completed every acknowledged file in this run. It throttled most offered files in the largest workloads. In the 100,000-document case only eight of 2,000 requests succeeded. A low acknowledgment time alone would misrepresent this result.

## Test boundaries

- Docker Desktop on Windows, Linux containers, local PostgreSQL and Redis, one scheduler and one Celery child per test project. These measurements used the development Compose network, with some overlap between isolated test runs on the same host. VM limits, cloud bandwidth, Nginx buffering, NAT rate limits and production TLS are outside this test.
- The load generator queues a wave locally and permits **ten concurrent HTTP upload calls**. Rows above ten represent offered work from logical users sharing ten authenticated accounts across two firms. There were no 1,000 simultaneous browser sessions. No external endpoint was contacted for inference.
- Each PDF has one synthetic invoice page with twenty lines. The scan variant renders it at 120 dpi without embedded text. Each batch has distinct file bytes to prevent within-workspace deduplication. Repeated workloads use fresh workspaces. Files in a 100-document workload are split across two workspaces per logical user to respect the original quota. This models API demand across authorized destinations, not automatic routing by the UI.
- This historical run allowed 80 pending documents per firm. A batch either fits or returns 429. The test makes one attempt, excludes setup and client-side wait for a free generator thread, and follows every accepted ID to Ready. The number throttled counts files in rejected requests. It does not measure how long they would take after retries.
- Percentiles use nearest rank. At fewer than 100 observations the reported p99 is the maximum. Acknowledgment and rejection latency are per request. Ready is per document from request start until a poll first observes indexed status. Polls run sequentially with a 350 ms pause between passes, so readiness is an upper bound. The HTTP request limit does not include the separate poller. Database commit time and subsequent UI repaint can differ.
- [Machine-readable p50, p95, p99 and counts](burst-results.json) include wave duration and OCR routing checks. [Capacity design](../HLD/README.md#simultaneous-upload-design) covers the full simultaneous demand separately.

## Results

| Input | Logical users | Files each | Ready | Throttled | Accepted requests | Ack p99 ms | 429 p99 ms | Ready p95 s | Ready p99 s |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| Text | 1 | 1 | 1 | 0 | 1 | 13.3 | — | 1.45 | 1.45 |
| Text | 1 | 10 | 10 | 0 | 1 | 27.4 | — | 2.18 | 2.18 |
| Text | 1 | 100 | 50 | 50 | 1 | 88.2 | 91.5 | 8.45 | 8.81 |
| Text | 10 | 1 | 10 | 0 | 10 | 102.8 | — | 2.29 | 2.29 |
| Text | 10 | 10 | 100 | 0 | 10 | 181.7 | — | 7.80 | 8.52 |
| Text | 10 | 100 | 100 | 900 | 2 | 164.0 | 503.4 | 14.20 | 14.62 |
| Text | 100 | 1 | 100 | 0 | 100 | 295.5 | — | 11.14 | 11.67 |
| Text | 100 | 10 | 160 | 840 | 16 | 434.5 | 821.0 | 20.53 | 21.27 |
| Text | 100 | 100 | 100 | 9,900 | 2 | 163.8 | 780.6 | 8.98 | 9.37 |
| Text | 1,000 | 1 | 314 | 686 | 314 | 576.4 | 537.3 | 16.86 | 17.21 |
| Text | 1,000 | 10 | 240 | 9,760 | 24 | 349.4 | 604.8 | 20.32 | 20.89 |
| Text | 1,000 | 100 | 400 | 99,600 | 8 | 554.0 | 686.7 | 19.99 | 23.87 |
| Scan | 10 | 1 | 10 | 0 | 10 | 716.4 | — | 21.26 | 21.26 |
| Scan | 100 | 1 | 94 | 6 | 94 | 1065.7 | 781.0 | 227.24 | 238.52 |

## Reproduction

From the repository root with Docker Desktop running and PyMuPDF installed on the host, run each command separately. Each command creates an isolated, randomly named project. Do not point the load generator at a shared database.

```bash
python integration.py --burst
python integration.py --scans
```

The first command generates the twelve text workloads and a ten-scan check. The second measures a longer 100-scan wave. Both print JSON results and remove the test volumes. The runs are single samples, so use repeated isolated runs on the target hardware before setting service objectives.

## Interpretation

The real frontend checks separately exercise upload response handling, switching workspaces, queue rejection and manual retry. The browser checks use a lower pending limit of 18 to hit the capacity path reliably. The historical API matrix used an 80-document limit. New runs default to 200. Backpressure and bounded memory keep excess requests from being recorded as successfully uploaded. A durable staging tier, admission reservations, more OCR workers and controlled retry pacing would be necessary for sustained large bursts. A single VM cannot promise immediate processing of 100,000 documents.
