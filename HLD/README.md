# Practice Desk architecture

Practice Desk lets separate accounting practices review uploaded evidence during continuous intake. PostgreSQL is the system of record. API replicas serve authenticated HTTP and never run OCR. Workers pull one stage at a time. Search sees only complete document publications. An unavailable model can reduce transcription quality without cutting access to already indexed evidence.

## Context

```mermaid
flowchart LR
    O[Owner or admin] -->|Manage practice and grants| PD[Practice Desk]
    A[Accountant] -->|Review assigned clients| PD
    U[Client user] -->|Upload and ask in own workspace| PD
    PD -->|Private originals and page citations| A
    PD -->|Private originals and page citations| U
    OP[VM operator] -->|Deploy, monitor and back up| PD
    R[Public package and model repositories] -->|Provisioning only| OP
```

## Implemented deployment target

One Google Compute Engine VM with Ubuntu 24.04 x86_64 and a persistent disk runs the production Compose project. Nginx serves a compiled React build supplied by the frontend workstream and proxies same-origin API requests. Only Nginx publishes ports. Certbot runs when a hostname is configured. The operator runs setup as short-lived containers. No persistent dependency on a development machine or inference service exists.

```mermaid
flowchart TB
    Browser -->|80 or 443| N[Nginx and React assets]
    subgraph VM[Compute Engine · 2 vCPUs · 8 GB target]
        N -->|/api/v1| API[FastAPI]
        API -->|Sessions, files, jobs, search| DB[(PostgreSQL 16)]
        API <-->|Expiring answers| R[(Redis 7)]
        S[Scheduler] -->|Due count| DB
        S -->|Bounded wake-ups| R
        R -->|Generic Celery task| W[Worker · concurrency 1]
        W <-->|Claim and publish| DB
        W --- M[(OCR model cache)]
        DB --- V[(Block volume · originals and records)]
    end
```

The local `scale` profile demonstrates least-connections balancing across two API containers. Production starts one API. Replicas share opaque sessions, grants and versioned cache data. No sticky sessions are required.

## Upload and publication

```mermaid
flowchart LR
    U[Bearer and multipart] --> G[Check grant and bounds]
    G --> H[Hash and lock firm]
    H -->|Duplicate| E[Return same ID]
    H -->|New| T[Commit original and job]
    T --> ACK[202 response]
    T --> D[Scheduler sees due job]
    D --> F[Claim by least recently served firm]
    F --> X[Extract and persist JSON]
    X --> I[Separate index claim]
    I --> P[Commit passages, ready and version together]
    X -->|Interrupted| B[Backoff or failed stage]
    I -->|Interrupted| B
```

The durable queue is a PostgreSQL table. A one-second scheduler tops up to eight ephemeral Redis wake-ups. A task leases work only when it actually starts. Redis loss discards wake-ups and cached answers. Restarting Redis lets the scheduler refill. An unavailable database prevents admission and search, and readiness fails. The API verifies the database and Redis independently of worker health. A cache exception falls back to database retrieval. Writes acknowledged before an outage remain in the database volume.

Bounded work includes 200 pending documents or 960 MiB of pending originals per firm by default, one active lease per firm, three attempts per stage, 24 seconds per Tesseract process and 180/200 second Celery soft/hard limits per stage. A dead worker leaves a 215 second lease. Expiration consumes the attempt and uses the same failure policy. The lease token prevents a stale completion. Extraction and indexing share one worker queue, so a single CPU slot cannot preempt a long page. Requests continue in another process.

## Adaptive extraction

```mermaid
flowchart TD
    A[Read original] --> B{Usable native text?}
    B -->|Yes| C[PyMuPDF words and geometry]
    B -->|No| D[Bounded raster]
    C --> E{Large embedded image?}
    E -->|Yes| D
    E -->|No| T[Group baselines and cell gutters]
    D --> Q[Assess skew, size, blur, lighting and contrast]
    Q --> R[Selective OpenCV preprocessing]
    R --> O[English and Hindi OCR]
    O -->|Uncertain mixed script| M[Cached EasyOCR CPU if available]
    O --> V[Validate tokens and retain crops]
    M --> V
    V --> T
    T --> J[Page evidence, fields, Decimal checks and warnings]
```

Tesseract is the measured default for printed evidence. EasyOCR is lazy and process-local, with an explicit forced mode for comparisons. The measured comparison and routing limits are in [evaluation](../evaluation/REPORT.md). An unfilled or unavailable cache cannot trigger downloads inside a job. No language model repairs hidden values. The [detailed decisions](../LLD/README.md#extraction-and-citation-mapping) retain coordinates and distinguish recognition from review.

## Retrieval and isolation

```mermaid
flowchart LR
    Q[Question] --> A[Verify session, firm and assignment]
    A --> F[Check optional document and workspace version]
    F --> K{Answer cache}
    K -->|Miss| S[Scoped ready passages]
    S --> R[Entity roles and exact legal-name link]
    S --> P[PostgreSQL GIN and sentence ranking]
    R --> C[Bounded source evidence]
    P --> C
    C --> H[Answer or abstain]
    H --> K
    K -->|Hit or computed| L[Private history and latency]
```

Access is enforced in the application and backed by composite foreign keys. A firm membership alone does not grant a non-manager client access. Private blobs are served only after authorization, with a scoped UUID lookup. Chat history and cache entries also include the user. No uploaded passage is treated as a prompt or executable command. Search uses text and structured fields, with no vector extension or model required. Trade-offs include weaker paraphrase recall, English-oriented text ranking, and conservative matching of entities across documents.

## Capacity model for a larger installation

These are design inputs, not measured throughput. Assume 5,000 registered accountants across 500 practices, 1,000 concurrently active at peak, one question every 30 seconds per active user and a 3× short burst. Plan for 33 steady and 100 burst queries/s. At an assumed 150 ms service time that is 15 concurrent requests during a burst. Start with three API replicas behind a health-checked load balancer, measure p95 under load and increase independently. Three API pools of 5 plus 3 overflow can borrow 24 connections. Budget worker processes separately and introduce PgBouncer before approaching the database limit.

Assume 20,000 documents over a 10-hour day, four pages each and 20% scanned pages. Average intake is 0.56 documents/s, 2.22 pages/s and 0.44 OCR pages/s. At a hypothetical 4 CPU-seconds per scan and 0.08 per native page, this consumes about 1.92 cores on average. At 3× peak and 70% target utilization, round 8.24 up to **9 processing cores** before indexing and extra recovery work. Recalculate using measured document mix. Slow multilingual recognition can dominate the estimate. The single-VM demo intentionally queues bursts.

At 1 MiB per original, 20,000 daily uploads consume about 19.5 GiB/day or 586 GiB per 30 days before extracted JSON, passage indexes, WAL and backups. PostgreSQL bytea makes upload transactions and backup simple on one VM. At sustained volume use private object storage with a checksum, staged upload, authorized reads and orphan cleanup. Keep metadata and search in PostgreSQL. Price storage, backups and egress against retention. OCR costs local CPU and memory, with no per-page API bill.

## Proposed scaling and operations

* Use a managed or self-operated HTTPS load balancer across stateless API hosts. Run independent Celery pools on CPU hosts. Increase slots across firms before raising a single firm's cap. Keep one scheduler or elect a leader. At high claim rates partition scheduling by firm and replace the short global advisory lock with per-shard coordination.
* Measure admitted versus completed jobs, oldest pending age, retries, failures per stage and query p50/p95/p99. Dashboard the manager-only metrics endpoint and JSON events. Proposed alerts include queue age above five minutes for sustained periods, queries above a 750 ms p95, or less than 20% free disk. Separate web latency from search timing. Track CPU throttling, resident memory and database saturation externally.
* The worker runs one child with a 1.5 CPU and 3,584 MiB ceiling. API, scheduler, PostgreSQL, Redis and Nginx limits are 1,152, 384, 1,024, 320 and 192 MiB. Redis uses 192 MiB internally with volatile LRU. These ceilings total 6,656 MiB. Allow 256 MiB for optional certificate renewal and reserve remaining capacity for the host. Builds and one-shot model provisioning can add memory pressure on updates. Monitor host memory and worker exits, especially for dense scans. The worker recycles a child after 300 tasks or after its measured memory crosses 2 GiB at a task boundary. Separate slow multilingual work if enough capacity is available. Prefer extra replicas to unconstrained thread pools.
* The VM remains a single failure domain. Durable volumes survive container restarts, not loss of the VM disk. Schedule off-host encrypted backups, test restoration, rotate secrets, and monitor the public certificate before real use. Production-scale replication, automatic failover and distributed metrics are proposals.

## Simultaneous upload design

The [concurrent API tests](../evaluation/CONCURRENCY.md) use 100 and 1,000 separately authenticated sessions. The earlier [load report](../evaluation/BURST.md) separates the single-VM measurements from the design below. Demand in this table assumes every user begins at once. Each cell gives documents offered and minimum 50-file requests. Larger files require more requests to stay within the body limit.

| Active users | 1 each | 10 each | 100 each |
|---:|---:|---:|---:|
| 1 | 1 / 1 | 10 / 1 | 100 / 2 |
| 10 | 10 / 10 | 100 / 10 | 1,000 / 20 |
| 100 | 100 / 100 | 1,000 / 100 | 10,000 / 200 |
| 1,000 | 1,000 / 1,000 | 10,000 / 1,000 | 100,000 / 2,000 |

The 50-PDF workspace limit still applies. A 100-PDF submission requires at least two authorized workspaces with enough room. Never move files across clients automatically. If a single client must hold 100 PDFs, the product quota and UI checks must change together.

### Where the single VM stops

On this VM, uploads are acknowledged after a PostgreSQL transaction records the original and job. Native text takes the cheap path. Page content determines when mixed or raster processing is necessary. One Celery slot serializes CPU work. The per-firm admission limit of 200 pending documents or 960 MiB protects latency for other tenants, but many independent firms can still exhaust overall storage. A request containing 50 new documents needs all 50 free slots at once. A firm with 30 slots free will throttle an atomic 50-file batch. The byte budget can bind first for large scans. Return a retryable error and leave unacknowledged files in the tray. Reloading the browser loses unsent files.

### Additional infrastructure for a large installation

1. Reserve capacity by authorized firm, client, file count and bytes before transferring content. Enforce global free-space and outstanding-page budgets in addition to tenant limits. Use an expiring, idempotent upload manifest. Give the browser a bounded transfer window and resumable, short-lived write access to private staging objects. Verify checksum, size, format and scope at finalization. Expire abandoned staging data.
2. Persist a verified object reference and outbox row atomically. Return a per-file receipt after that commit. Retrying an uncertain commit looks up the receipt. Publish work from the outbox and reconcile missing messages. Refresh progress by batch using a stream or conditional polling with jitter. Never poll each of 100,000 files independently.
3. Queue text extraction, scan recognition and indexing independently. Use page-range tasks for long scans. Preserve page order, coordinates, version, warning crops and source IDs at assembly. Partition by tenant with fair scheduling weighted by predicted page cost. Bound retries and retain the existing lease checks. Publish the complete index version only after all required page results are durable.
4. Reserve a responsive pool for text and indexing. Scale OCR slots by outstanding CPU-seconds and oldest job age. Stop admitting new reservations before the estimated drain time exceeds the agreed queue budget. Apply retry delays with jitter. Keep authentication, download and search outside the upload budget.
5. Validate separately with distributed clients and production network limits, including a shared office NAT, slow uploads, worker loss, expired reservations and a single hot firm. Check the count of receipts against ready, failed and pending IDs. Track p99 for acknowledgment, readiness, rejection and concurrent search separately. An increase in rejection rate can make successful request latency look better.

For 100,000 one-page, 1 MiB documents the staging requirement is about 97.7 GiB. In a hypothetical ten-minute window the data path must sustain 167 MiB/s before overhead. With the earlier illustrative 20% scan mix, 4 CPU-seconds per scan and 0.08 per text page, processing requires 86,400 CPU-seconds. At 70% utilization that means at least 206 processing cores for the same window, excluding indexing and recovery. This sizing exercise is independent of the measured Docker Desktop timings. The present 2-vCPU design must queue or reject excess work.
