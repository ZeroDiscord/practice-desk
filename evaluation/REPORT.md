# Practice Desk evaluation

Local evaluation on 17 December 2026 used Linux x86_64 containers under Docker Desktop, PostgreSQL 16, Redis 7, Python 3.11, CPU OCR and the external fictional assignment pack. No inference service was contacted. The development profile had two worker slots. A separate local production-profile check used one worker slot. The laptop was a test host only.

## Reproduction

Run `python start.py` at repository root. Keep the external `UBI_SDE_Dense_Demo_Fixtures/` directory alongside it. The [README](../README.md) gives the pack replay and model provisioning commands. These checks include synchronous stage execution in pytest and asynchronous execution through live services.

```bash
docker compose run --rm --no-deps tests
docker compose run --rm --no-deps tests alembic check
docker compose run --rm --no-deps seed python -m desk.smoke
docker compose run --rm --no-deps tests env PYTHONPATH=. python tests/compare.py
```

The handoff pytest rerun with the pack produced **27 passed in 29.93 seconds** and one Starlette TestClient deprecation warning. Tests use a temporary schema and real PostgreSQL and Redis. Fixture tests skip if the pack is absent. The Alembic check reported no new upgrade operations. The independent HTTP smoke test logged in, uploaded a stable synthetic PDF, waited for ready, checked a supplier citation, obtained a cache hit and logged out. A live replay accepted 15 inputs across four workspaces. Fourteen reached ready and the intentionally broken PDF failed. A subsequent replay reused every ID.

## Extraction and retrieval

| Input | Expected | Observed | Result |
|---|---|---|---|
| Juniper steel tax invoice | Two pages, 30 linked items and reconciled total | Northforge Steelworks, NST-441, 30 rows, 112406.80 total on page 2, difference 0.00 | Pass |
| Timber scanned PDF | 24 rows and a printed discrepancy | Row sum 232036.00, tax 41766.48, total 273877.48, difference +75.00. Both pages provided review crops | Pass |
| PNG receipt invoice | Three rows, printed mismatch, visible annotation | QP-2026-031, sum 3240.00 versus 3250.00. Ink crop yielded “Recheck freight” | Pass |
| Rotated timber JPEG | Original coordinate frame and vendor | Cedarline Timber Company. Normalized vendor box around x 0.14–0.15 and y 0.34–0.94 on the sideways original | Pass |
| Meridian register | Retain separate tax lines and amendment rows | 173 rows across seven pages, 12 header-associated cells per row | Pass |
| Credit note | Preserve negatives and link to original | Original RM-071, total -2102.76, difference 0.00 | Pass |
| Mixed receiving packet | Detect page types and preserve uncertainty | Native cover and OCR register with ink review crops. Reliable transcription of every handwritten remark remains unresolved | Partial |
| Juniper combined question | Separate suppliers of steel, timber and safety shoes | Northforge Steelworks, Cedarline Timber Company and Dockstep Industrial Footwear with source rows. Timber GSTIN 05DEMOX0205T1ZX | Pass |
| Meridian steel question in a separate session | Separate supplier, manufacturer and registration | Rivetlane Metals Distribution, Arcbeam Rolling Works and 05DEMOX0105A1ZX with invoice and registration citations. Filtering to invoice alone withheld the GSTIN | Pass |
| Cedar delayed temperature-controlled claim | Specific rule and notice, avoiding standard deadline | Page 13, clause 13.2, 14 calendar days after scheduled delivery. Notice page 1 says it does not change or state the deadline. The packet cover was also returned | Pass |
| Synthetic chilled freight amendment | Preserve original and amended evidence | Both 8 business days and 6 days with distinct pages. Excluded unrelated 31-day clause | Pass |
| Lunar eclipse fine | Abstain | Not found in the indexed documents, empty citations | Pass |

## Recovery, access and search reuse

| Input | Expected | Observed | Result |
|---|---|---|---|
| Five simultaneous uploads of identical bytes | One record | One ID and four duplicate responses. A new file under the same name and a copy in another workspace produced distinct IDs | Pass |
| Invalid signature, excess batch and 81-page PDF | Reject or fail independently | 415 for false MIME, 409 for quota overflow with batch rollback, page-limit error in extraction | Pass |
| Broken PDF alongside valid files | Failed extraction isolated from healthy work | Damaged invoice failed while four valid siblings became searchable | Pass |
| Injected extraction timeout | Preserve retry state | Attempt 1 queued, forced due time and rerun advanced to indexing | Pass |
| Three injected indexing failures | Bounded attempts and explicit recovery | Failure at indexing, manual retry 202, second retry 409, one published vendor record | Pass |
| Failure immediately after index writes before commit | No partial evidence | Rolled back to zero passages and version 0. Successful retry published once at version 1 | Pass |
| Simulated dead worker and stale completion | Release lease without accepting stale writes | Expired lease rescheduled, old token rejected, other work claimed | Pass |
| Competing firms and full backlog | Limit one active lease per firm, serve the other and preserve dedup | Second firm claimed a slot and first firm could still query. Full backlog returned 429 while duplicate bytes reused an ID | Pass |
| Unassigned accountant and outside user | No files, job, extraction, retry, export, chat or history | Both received 403. Wrong document filter under another authorized workspace returned 404 | Pass |
| Separate user, workspace and revoked session | No reused history or access | Independent histories and cache misses. Logout invalidated the token with 401 on subsequent access | Pass |
| Repeat query during new upload | Prior ready answer remains available | Miss then hit, filter miss, existing supplier while indexing, version 2 miss with both suppliers after publication | Pass |
| Redis cache read and write failures | Continue retrieval | Simulated Redis errors still returned the cited supplier without claiming reuse | Pass |

Injected failure tests advance the database availability timestamp explicitly. Lease expiration is simulated in PostgreSQL. These tests exercise the actual state transitions without waiting 215 seconds or terminating a live machine.

## OCR comparison

Single runs, wall-clock seconds, same local CPU environment. The EasyOCR reader was loaded before timing. Each sample includes the page pipeline and validation. These measurements are illustrative and do not establish general accuracy. The synthetic cards in [test_extraction.py](../backend/tests/test_extraction.py) combine an invoice number, vendor and numeric total with Hindi, low contrast, a red stamp or a black mask. The supplied PNG is the fifth input.

| Input | Tesseract eng+hin | EasyOCR hi+en | Observation |
|---|---:|---:|---|
| Hindi-English | 1.31 | 54.22 | Tesseract preserved AB-451, भारत सेवा and कुल राशि १२४०. EasyOCR inserted a space in AB-451 and misread राशि |
| Low contrast | 1.02 | 41.17 | Both yielded 1240.00. EasyOCR introduced mixed numerals and an invoice-number space |
| Stamp over total | 0.93 | 40.46 | Neither yielded a defensible total. The review crop is available |
| Partially obscured total | 1.16 | 37.36 | Tesseract initially misread a fragment as 1.00. EasyOCR returned a nonnumeric fragment |
| Supplied scanned PNG | 1.57 | 42.79 | Both returned 3250.00. Tesseract produced fewer warnings, 4 versus 10 |

The first comparison exposed an unsafe interpretation of occluded digits. The final implementation excludes detected obscured lines from structured parsing and search while retaining the transcript and source crop. Rerunning automatic mode produced 1240.00 for mixed and faint cards, and null for both masked cards. The masked test still shows the erroneous 1.00 token in the review transcript. A regression test checks the structured value stays null.

Tesseract is the default given these results. Automatic mode can invoke the cached bilingual model for uncertain Hindi-script pages or an empty read. It accepts bilingual alternatives subject to confidence and script checks. Forced EasyOCR is available for inspection. The observed GSTIN recovery used a second recognition of two visible digit glyphs. For the timber supplier, the original prefix OS became an observed 05 at about 90% alternate confidence. The disagreement is preserved. These checks are format and transcription tests only. They do not establish tax-registration validity. Next priority is a larger, independently transcribed mixed-script and handwriting test set with per-field review thresholds.

## Concurrent load and deployment

The Locust scenario creates fresh workspaces and synthetic documents. Run only against an authorized disposable instance, with DEMO_PASSWORD supplied privately from its environment. The observed run used an isolated Compose project and loopback port 18091.

```bash
uv run --no-project --with locust==2.48.0 --with pymupdf locust \
  -f evaluation/locustfile.py -H http://127.0.0.1:18091 \
  --headless -u 4 -r 2 -t 35s --only-summary
```

Observed 101 requests with zero HTTP failures. Approximate Locust percentiles include network and application time.

| Scenario | Requests | p50 ms | p95 ms | p99 ms |
|---|---:|---:|---:|---:|
| Atlas search | 30 | 14 | 34 | 56 |
| Birch search | 37 | 12 | 34 | 38 |
| Atlas upload | 8 | 21 | 109 | 109 |
| Birch upload | 3 | 27 | 100 | 100 |

Post-run SQL showed all eight Atlas and three Birch documents ready. The small workload includes repeated and early empty searches. It demonstrates progress for both firms. No throughput ceiling or fairness guarantee was established. Concurrent loopback probes of the local scale profile reached both API addresses, 14 and 6 of 20 requests. Production Nginx passed syntax validation. A loopback Nginx container using that configuration reached the production-profile API and returned ready from /readyz and 401 from /api/v1/auth/me without credentials.

Linux ARM64 binary-only dependency resolution succeeded for 74 packages, including CPU torch 2.8.0, torchvision 0.23.0, EasyOCR 1.7.2, PyMuPDF and OpenCV. The local production Compose backend passed database, Redis, API, single-slot worker and scheduler health checks, reused cached models and passed smoke. Native ARM64 execution, an actual VM install, DNS, certificate issuance and public reachability remain untested. The earlier frontend TypeScript failure was resolved. See the independent checks below.

## Google Compute Engine handoff

The updated configuration targets Ubuntu 24.04 x86_64 with two vCPUs and 8 GB RAM. Both Compose files validated, including the optional setup, TLS, scale and test services. Bash syntax checks passed. The exported OpenAPI file matched a fresh generation and Alembic reported no new operations. This pass used isolated tests against the existing development dependencies. The earlier runtime figures above predate the revised memory ceilings. No new deployment, live frontend integration, Gemini request or GCE benchmark was performed.

## Web build check

The standalone React handoff at `81c2adb` passed TypeScript, ESLint, the production build and 21 Playwright checks, including a batch-size regression. Browser flows used the mock API. The compiled scripts used `/api/v1`, with no localhost API URL, mock worker or demo account data detected. A build with mocks enabled was rejected.

The Nginx image built on Docker Desktop without starting services. Explicitly excluding sibling files before allowing the required sources cut the local Docker build context from 321 MB to 711 kB in this checkout. These transfer sizes depend on local artifacts and Docker caching. The subsequent integrated run is recorded below.

## Integrated run

On the integration branch, the production UI called a real FastAPI service via the preview proxy. The test runner disabled mocks, blocked service workers and isolated PostgreSQL, Redis, the scheduler and a single Celery child. No cloud deployment was involved.

- 29 backend tests passed. Warnings concerned Starlette TestClient deprecation and a read-only pytest cache directory.
- The external synthetic pack produced 14 ready documents and the intended failure for the corrupted PDF.
- 21 Playwright tests passed in 47.8 seconds, including a phone layout and a simultaneous ten-user upload. The latter used ten independently registered accounts assigned to the same workspace. The time from release to HTTP 202 ranged from 127 to 420 ms. Each browser displayed its own file as Ready within 2.58 to 2.88 seconds.
- A separate test exceeded the 18-slot test backlog with 19 files. The UI retained all 19, retried ten in one smaller request and retained the remaining nine. The default at the time was 80 pending documents per firm. See [concurrent tests](CONCURRENCY.md) for the updated configuration.
- The real shipment example returned 14 calendar days on agreement page 13. The test opens the notice while the full answer is expanded because source ordering can change. Ranking now has a deterministic tie break.
- TypeScript, ESLint, the React build, Ruff on changed Python files and both Compose configurations passed. The live suite uses the browser preview proxy. Nginx, the public network and managed certificates were outside this run.

See the [burst matrix and measured p99 latencies](BURST.md) for separate HTTP workloads.
