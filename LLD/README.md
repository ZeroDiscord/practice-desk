# Practice Desk implementation guide

The executable interfaces are [OpenAPI](../openapi.json), the [initial migration](../backend/migrations/versions/a4b670c4c697_practice_desk.py) and [Pydantic schemas](../backend/desk/schemas.py). The SQLAlchemy Core schema lives in [db.py](../backend/desk/db.py). Times use PostgreSQL time zones. UUIDs are public identifiers. Possessing an ID conveys no authority.

## Process boundaries on Compute Engine

On the Ubuntu 24.04 x86_64 target, Docker Compose runs one Celery child with a 3,584 MiB container limit. PostgreSQL has a 60-connection ceiling. Each Python process that uses SQLAlchemy can open up to five pooled connections plus three overflow connections. The API, scheduler and active worker child normally need at most 24 in total. The processing function releases its connection before CPU work. A memory-limit kill leaves the lease available for timed recovery. Deployment runs migrations and checks for schema drift before the idempotent seed. The model provisioning command has a 20-minute timeout. A failure checks both Tesseract languages before continuing.

## Data model

```mermaid
erDiagram
    USERS ||--o{ SESSIONS : authenticates
    USERS ||--o{ MEMBERS : joins
    FIRMS ||--|{ MEMBERS : contains
    FIRMS ||--o{ CLIENTS : owns
    MEMBERS ||--o{ ASSIGNMENTS : receives
    CLIENTS ||--o{ ASSIGNMENTS : restricts
    CLIENTS ||--o{ DOCUMENTS : stores
    DOCUMENTS ||--|| JOBS : tracks
    DOCUMENTS ||--o{ PASSAGES : publishes
    MEMBERS ||--o{ CHATS : asks
    CLIENTS ||--o{ CHATS : scopes
    DOCUMENTS o|--o{ CHATS : filters
    CLIENTS {
        uuid id PK
        uuid firm_id FK
        int index_version
    }
    DOCUMENTS {
        uuid id PK
        uuid firm_id FK
        uuid client_id FK
        string content_hash
        string status
        bytea original
        jsonb extraction
    }
    JOBS {
        uuid document_id PK
        string stage
        int attempts
        timestamp available
        uuid lease
        timestamp until
    }
    PASSAGES {
        uuid id PK
        uuid document_id FK
        int page
        string kind
        string entity
        jsonb bbox
        tsvector terms
    }
```

| Relation | Invariant and lookup |
|---|---|
| users, sessions | Lowercase unique email, Argon2id hash, opaque token digest primary key, user and expiry indexes |
| firms, members | One role per firm and user, user index for switching firms, last claim time on firm |
| clients, assignments | Unique firm and name, composite firm/client and firm/user foreign keys, unique grant triple |
| documents | SHA-256 unique within firm/client, status check, scoped status and creation index. Bytes stay private in the database volume |
| jobs | One row per document. Indexed availability and lease expiration. Null availability is terminal |
| passages | Composite document scope FK, scoped document/kind index and GIN over a stored English tsvector |
| chats | Scoped membership, workspace and optional document FKs. History index includes user and creation time. JSON answer snapshot and measured search milliseconds |

## Authorization and API

```mermaid
flowchart LR
    T[Bearer digest] --> S{Live session?}
    S -->|No| X[401]
    S -->|Yes| M{Firm role?}
    M -->|Missing| D[403]
    M -->|Manager| W[Client under firm]
    M -->|Other| A{Assigned?}
    A -->|No| D
    A -->|Yes| W
    W -->|Missing| D
    W -->|Allowed| R[Scope resource by both IDs]
    R -->|Wrong document| N[404]
    R -->|Found| P[Perform operation]
```

| Capability | Owner | Admin | Accountant | Client |
|---|---|---|---|---|
| Create a new independent firm | Yes | Yes | Yes | Yes |
| List members, create clients and grant workspaces | Yes | Yes | No | No |
| Add a new admin at firm level | Yes | No | No | No |
| List and use workspaces | All | All | Assigned | One assigned per firm |
| Upload, inspect, retry, download, export and chat | All | All | Assigned | Own |
| Read history | Own | Own | Own | Own |
| View workspace metrics | Yes | Yes | No | No |

Every self-registration starts with no memberships. Tokens expire after 24 hours. Logout deletes the presented session. Production hashes tokens with an application HMAC key. Local development also supports plain SHA-256 of high-entropy random tokens. Membership is resolved afresh. Account email verification and invitation delivery are outside the prototype. A manager grants an already registered account by UUID or email. Adding a grant takes a row lock on membership and rejects role changes or a second client assignment for a client user.

All business routes use `/api/v1`. Arrays are bare. Registration accepts email, password and optional name or full_name. Login and registration return access_token, token_type and user. Firm creation returns a firm with the caller's role. Client creation accepts name. A member grant accepts exactly one of email and user_id, plus optional role. Client routes share `/firms/{firm_id}/clients/{client_id}`.

| Workspace operation | Response |
|---|---|
| POST /documents/upload | Repeated multipart files, 202 array in request order with duplicate flag |
| GET /documents and GET /documents/{id} | List or individual status including timestamps and failure stage |
| GET /documents/{id}/job | Stage, attempt count, availability, lease deadline and sanitized error |
| GET /documents/{id}/file | Authenticated original bytes as attachment |
| GET /documents/{id}/extraction or /export | Same page, invoice and warning JSON. Export sets attachment disposition |
| POST /documents/{id}/retry | 202 after resetting a failed stage, 409 otherwise |
| POST /chat | Question and optional document_id in, answer, citations, cache_hit and index_version out |
| GET /chat/history | Caller’s last 100 turns, oldest first |
| GET /metrics | Manager-only backlog count, oldest job age, hits, misses and search latency percentiles |

The body requires Content-Length. Admission failures reject the batch before commit. Limits use 413, signature failures 415, validation errors 422, capacity conflicts 409 and temporary backpressure 429. Decode failures are asynchronous per file. Failed documents retain their bytes, hash and workspace slot. Retrying does not bypass limits.

## Lifecycle and transactions

```mermaid
stateDiagram-v2
    [*] --> queued
    queued --> extracting : lease extraction
    extracting --> indexing : commit JSON
    indexing --> ready : commit passages and increment version
    extracting --> queued : transient error or lease expiry
    indexing --> queued : transient error or lease expiry
    queued --> indexing : resume retained extraction
    extracting --> failed : invalid input or attempt limit
    indexing --> failed : attempt limit
    failed --> queued : explicit retry of saved stage
    ready --> [*]
```

```mermaid
sequenceDiagram
    actor U as Authorized user
    participant A as API
    participant P as PostgreSQL
    participant S as Scheduler
    participant Q as Redis
    participant W as Celery
    U->>A: Multipart batch
    A->>P: Lock firm, store bytes, document and job
    P-->>A: Commit
    A-->>U: 202 and stable IDs
    S->>P: Count due or expired work
    S->>Q: Bounded wake-ups
    Q->>W: Process one stage
    W->>P: Claim with lease then release connection
    W->>W: Transcribe and validate
    W->>P: Commit JSON and schedule indexing
    U->>A: Ask during processing
    A->>P: Search previously ready documents
    S->>Q: Wake next slot
    Q->>W: Process one stage
    W->>P: Lease saved JSON
    W->>W: Build passages
    W->>P: Replace passages, bump version and mark ready in one transaction
    U->>A: Ask again
    A-->>U: Evidence under new version
```

```mermaid
sequenceDiagram
    participant A as Upload A
    participant P as PostgreSQL
    participant B as Upload B
    participant W as Worker
    A->>P: Lock firm and insert SHA-256
    B->>P: Wait for same firm lock
    P-->>A: Commit document ID
    P-->>B: Hash exists, reuse ID
    W->>P: Claim stage with unique lease
    W->>P: Failure, clear lease and delay
    W->>P: Reclaim due stage with fresh lease
    alt Valid unexpired token
        W->>P: Publish once
    else Late worker
        P-->>W: Discard result
    end
```

The scheduler never owns a job. Each worker briefly serializes selection under a transaction advisory lock, reaps expired leases and skips locked job rows. The oldest last-served eligible firm wins, then due time, creation time and ID break ties. A successful extraction resets the next stage's counter. Retry delays are 2 and 4 seconds, then a failure. Manual retry locks the failed document, resets attempts and retains completed extraction. If publication rolls back, readers see the prior state. Work can be repeated after a crash. The committed index and version change together.

## Extraction and citation mapping

```mermaid
flowchart TD
    A[Original bytes] --> N{Native words?}
    N -->|Yes| X[Preserve PDF spans and positions]
    N -->|No or large image| R[Bounded render]
    R --> O[Measure skew, orientation and resolution]
    O --> D[Rotate or resize if indicated]
    D --> Q[Measure contrast, illumination and Laplacian variance]
    Q --> C[Select shadow correction, CLAHE, median filter or none]
    C --> OCR[Tesseract English and Hindi]
    OCR -->|Uncertain mixed page| E[Try cached EasyOCR]
    E --> V[Validate visible tokens]
    OCR --> V
    V -->|Uncertain numeric region| T[Padded crop and bounded alternative]
    T --> B[Inverse affine coordinates]
    V --> B
    X --> L[Rows, cells and tables]
    B --> L
    L --> J[Fields, line items and review evidence]
```

Native PDF words are grouped by baseline and PDF line identity. Scans use geometric gutters. A large raster can trigger OCR even on a native page. Overlap with native lines is suppressed. Page lines store cells, anchor, text, normalized box, engine, confidence, preprocessing, recovery count and any original retry token. Tables reference header and row evidence. Page order and source language survive serialization. Script handling uses NFC and Devanagari-to-ASCII digits for numeric parsing. Names remain in their source language.

Rendering caps the longest side at 1,900 pixels before selective resizing. Hough line angles estimate skew. Landscape pages compare two quarter turns and the original orientation using OCR evidence. The inverse rotation and scale map all four corners to an axis-aligned box in the original display frame. Normalized coordinates run from the top left to the bottom right. PDF rotation metadata is applied to native boxes. Each field has a matching source entry. The optional fields map embeds source plus value for the React inspector. Row sums and differences are derived from cited line items and printed charge fields.

```mermaid
sequenceDiagram
    participant V as Validator
    participant R as Region reader
    participant E as Extraction
    V->>R: Invalid GSTIN or uncertain numeric token
    R->>R: Preserve source rectangle and crop with padding
    R->>R: Digit glyph pass or adaptive threshold pass
    R-->>V: Candidate, confidence and strategy
    alt Valid GSTIN candidate at required confidence
        V->>E: Use observed candidate and retain original disagreement
    else Ambiguous or invalid
        V->>E: Preserve observation and flag review
    end
    V->>E: Exclude detected occlusions from structured figures
```

At most four tokens per page enter numeric recovery. For a malformed 15-character GSTIN the reader can isolate the leading two visible glyphs and use digit-only OCR. A format-valid candidate needs at least 65% alternate confidence. Format checks do not verify a registration. Ink and overlay heuristics preserve review crops. Low-confidence rows are flagged. Opaque areas cannot be recovered from arithmetic. The original remains available. A review crop may be deskewed for legibility.

Invoice parsing associates cells with header labels, reads conventional and Indian digit grouping, and compares Decimal quantities, rates, row totals, displayed subtotals and recognized charges. Null differs from zero. Exact repeated rows stay visible with a warning. Unrecognized layouts, discounts, split tax components and severely degraded scans require review.

## Retrieval, cache and history

```mermaid
sequenceDiagram
    actor U as User
    participant A as API
    participant P as PostgreSQL
    participant R as Redis
    U->>A: Question with optional document
    A->>P: Verify membership, scope, filter and version
    A->>R: Read authorized versioned key
    alt Fresh cache entry
        R-->>A: Cited answer
    else Miss or cache failure
        A->>P: Scoped role rows or ranked sentence candidates
        P-->>A: Ready evidence with parent context
        A->>A: Match roles, test support and select citations
        A->>R: Best-effort write with expiry
    end
    A->>P: Commit personal history and latency
    A-->>U: Answer with reuse flag
```

Sentence passages carry the paragraph rectangle and nearby heading. Structured passages use the source field or item rectangle. The index uses the PostgreSQL English configuration, up to 40 expanded terms and 120 ranked sentence candidates. The reranker checks subject coverage, durations, disclaimers and amendment words. It returns up to four prose citations. A manufacturer GSTIN requires a matching registrant legal name. Document filtering excludes other evidence, even if that leaves the question unresolved. A citation opens the authenticated file path within its original workspace at the one-based page.

Redis keys include the retrieval version, firm, client, user, role, document filter, client index version and SHA-256 of the normalized question. A hit skips retrieval and still records a turn. Publication increments the client version, making previous keys unreachable to subsequent requests. Old entries expire after 300 seconds by default. Bump the retrieval version on ranking changes. History is a record of what was shown at the time. It is never fed into another search.

## Integration and overload behavior

Upload requests pass through a per-process ASGI guard before multipart parsing. Six active requests share a 96 MiB declared-body budget. A FIFO queue holds up to 192 additional requests with a separate aggregate 96 MiB declared-body ceiling. Each can wait up to three seconds without a database connection. This limits admitted payload bytes, not total memory. The proxy can already have buffered an upload. Exhaustion returns HTTP 429 with Retry-After 3. Release counters in a finally block, including on cancellation.

Under the firm admission lock, count outstanding documents and the bytes in their originals, then look up the submitted hashes in one query. Count each new hash once. Bulk insert originals and jobs in the same transaction. Reconstruct the response in multipart order by hash because SQL returning order can vary. A full firm queue returns HTTP 429 with Retry-After 15. Workspace quota violations return 409. Duplicate entries reuse the first document ID. The browser retains failed files for individual retry or group retry in sets of up to ten and does not replay successful uploads on group retry.

The scheduler checks every 500 ms when idle and every 150 ms while work is due, replenishing up to 24 wake-ups. Claims order by least recently served firm, then prefer a pending index publication to the next extraction in that firm. Long CPU stages remain non-preemptive. Full-text candidates break rank and page ties by filename, passage and document ID. Retrieval cache version 5 isolates rankings produced before this change.
