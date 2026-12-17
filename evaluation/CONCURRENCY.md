# Concurrent user tests

## Outcome

Each wave used **100 or 1,000 distinct authenticated users** with an independent HTTP client per user, all released together. Every accepted ID reached Ready. No unacknowledged rows or missing receipts were observed. Capacity was still substantially below demand for the larger bursts. These runs measure direct API concurrency on Docker Desktop. They do not establish production throughput, simultaneous browser rendering or public network behavior.

## Measured results

Each admission column counts documents. The first column uses commit `d326dc1` with 80 pending per firm. The middle column applies the code changes with that same limit. The last uses 200 pending per firm with a separate 960 MiB ceiling. All latencies below use the final configuration. See [raw p50, p95 and p99 results](concurrent-results.json) for all three runs.

| Users | Files each | Original | Tuned, 80 | Tuned, 200 | Throttled files | 202 requests | 202 p99 ms | 429 p99 ms | Ready p99 s |
|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 100 | 1 | 30 | 100 | 100 | 0 | 100 | 1255.6 | — | 6.21 |
| 100 | 10 | 160 | 160 | 400 | 600 | 40 | 725.4 | 1412.9 | 23.88 |
| 100 | 100 | 100 | 200 | 400 | 9,600 | 8 | 297.1 | 1662.3 | 17.55 |
| 1,000 | 1 | 20 | 182 | 198 | 802 | 198 | 2586.7 | 387.4 | 10.64 |
| 1,000 | 10 | 80 | 180 | 400 | 9,600 | 40 | 1182.8 | 2688.3 | 31.36 |
| 1,000 | 100 | 100 | 200 | 400 | 99,600 | 8 | 2740.7 | 3381.0 | 33.88 |

The 100-user single-file run went from rejecting 70 uploads to accepting all 100. Acknowledgement p99 increased from 329 ms to 1,256 ms. The 1,000-user single-file run admitted 198 instead of 20 and raised acknowledgement p99 from 972 ms to 2,587 ms. More requests wait for a slot, and accepted work takes longer to drain. The acceptance and rejection percentiles cover different populations. Fewer rejections can raise either percentile. At fewer than 100 samples nearest-rank p99 is the maximum.

## Latency comparison

Values are in seconds. Ready includes queueing for accepted work only. Rejection latency and sample counts are reported separately above.

| Users | Files each | Original ack p99 | Final ack p99 | Original Ready p99 | Final Ready p99 |
|---|---|---|---|---|---|
| 100 | 1 | 0.329 | 1.256 | 3.07 | 6.21 |
| 100 | 10 | 0.397 | 0.725 | 14.48 | 23.88 |
| 100 | 100 | 0.370 | 0.297 | 13.13 | 17.55 |
| 1,000 | 1 | 0.972 | 2.587 | 3.15 | 10.64 |
| 1,000 | 10 | 0.933 | 1.183 | 12.52 | 31.36 |
| 1,000 | 100 | 2.675 | 2.741 | 12.11 | 33.88 |

## Test design and limitations

- Run `python integration.py --concurrent` from the root with Docker Desktop and host Python packages `aiohttp` and `PyMuPDF`. It builds the local image, starts a disposable Compose project, runs six waves, prints JSON, then removes its volumes. No target URL is accepted. The loopback port must belong to the test project.
- The harness creates distinct synthetic users, real application sessions and memberships through the application database and token issuer. Setup and login costs are outside the timed phase. Two new firms split the load evenly per wave. Each user has one client workspace per batch. Normal API authorization is exercised on upload.
- Each HTTP client warms up on the health endpoint before the start barrier. The warmup has a 32-connection limit. There is no shared ten-request upload pool. Peak in-flight counts measure outstanding calls on the client, not simultaneous execution inside FastAPI. The server allows six active parsers and handlers.
- Each file is a synthetic one-page text PDF. The same data set is reused across workspaces, with distinct file bytes within each batch. The harness verifies no duplicate acknowledgements. One and ten files use one request. A hundred use two sequential 50-file requests to different authorized workspaces, even if the first is rejected. The UI cannot put 100 PDFs in the same workspace. No retry or redirection to another tenant occurs.
- Ack and rejection percentiles cover individual HTTP calls through response body receipt. Ready measures elapsed time from the synchronized wave release for each document, including the first request for second-batch documents. A database observer checks indexed status every half second plus Compose command time, so these are upper bounds. Each wave drains before the next. Test assertions reconcile database IDs with receipts.
- Each configuration ran once with one Celery slot. The laptop shared CPU with other local processes and some test setup. Timing differences are indicative. No GCE resource limits were imposed. Nginx limits, remote transfer time, scan recognition, mixed pages, large files, a single shared workspace and sustained retries need separate benchmarks. See [earlier OCR measurements](BURST.md) for a different bounded workload.

## Changes and remaining bottleneck

The admission gate wakes waiters in order instead of polling. It allows 192 waiters and 96 MiB of waiting request bodies, with a three-second timeout. Processing still shares six active slots and a separate 96 MiB active-body budget. PostgreSQL inserts documents and jobs in batches while preserving hash deduplication, original result order and atomic rejection. Worker recycling now accounts for memory use and the scheduler refills wake-ups earlier. Setting `MAX_PENDING=80` preserves the former count limit.

An idle firm can now take four complete 50-file requests if the original bytes fit. Two firms can therefore fill the entire initial 400-document backlog with eight requests. More admission alone would move the delay to processing and storage. For sustained high volume use [the staged upload design](../HLD/README.md#simultaneous-upload-design) and validate the downstream CPU and storage budget before lifting these bounds.
