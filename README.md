# Practice Desk

A self-service accounting workspace for private document intake, inspectable extraction and evidence-backed questions. This branch supplies the FastAPI backend, PostgreSQL migrations, workers, deployment tooling and evaluation. React development is maintained independently in `frontend/`.

[Architecture](HLD/README.md) · [Implementation and API](LLD/README.md) · [OpenAPI](openapi.json) · [Evaluation](evaluation/REPORT.md) · [Ubuntu deployment](DEPLOYMENT.md)

## Run locally

Windows development uses Docker Desktop in Linux container mode. Use Python 3.11+ on the host for the launcher and Docker Engine with the Compose plugin. Allow at least two CPU cores, roughly 6 GiB of Docker memory and space for images, model weights and uploaded files. No GPU, inference credentials or paid services are needed. The first build needs network access to package repositories.

```bash
python start.py
```

This creates local secrets in the ignored `.env`, builds the backend image, runs migrations and starts the API, PostgreSQL, Redis, scheduler and Celery. It seeds synthetic accounts. Running the command again preserves existing data. Visit [interactive API docs](http://localhost:8000/docs) or [readiness](http://localhost:8000/readyz). The base is `http://localhost:8000/api/v1` and local CORS permits `http://localhost:5173`. Use your own registered account or the generated DEMO_PASSWORD in `.env`. The UI uses VITE_API_BASE_URL and must run without mocks.

For optional local EasyOCR weights run the following once. Production provisions them automatically. A worker that has cached a failed model load needs a restart.

```bash
docker compose run --rm --no-deps worker python -m desk.models
docker compose restart worker
```

Tesseract English and Hindi are installed in the image. Automatic mode uses it first based on the [measured comparison](evaluation/REPORT.md), with EasyOCR recovery for uncertain multilingual pages. Set OCR_ENGINE to `easyocr` or `tesseract` to force an engine. The CPU reader is lazy and process-local. Missing weights trigger a review warning and fallback when the reader is requested. No job downloads a model.

## Demo walkthrough

* Use `atlas.owner@example.com` for Juniper Transit and Meridian Venue Works. Use `birch.owner@example.com` for Cedar Fulfilment and OCR and Recovery. Replacing `owner` with `admin`, `accountant` or `client` selects another account. Non-managers start with only the first client in their practice. These accounts share the generated demo password. Use only fictional data.
* Alternatively POST to `/auth/register` with email, password and optional full_name. Copy access_token into the Swagger Authorize dialog. POST a name to `/firms`, then to `/firms/{firm_id}/clients`. Add a registered accountant or client by email and role at `/firms/{firm_id}/clients/{client_id}/members`. Only the owner can add admins through the firm members endpoint.
* Use repeated multipart `files` fields at the workspace's `/documents/upload`. Poll `/documents/{id}` or `/documents/{id}/job`. The UI can open the authenticated file, inspect extraction and download JSON. Queued documents move through extracting and indexing before ready. A failed document reports its stage. POST to its retry endpoint after correcting a transient issue.
* Ask “Who supplied our steel?” in the two Atlas workspaces. Compare the answers, then ask about the manufacturer and its GSTIN in Meridian. In Cedar, ask for the delayed temperature-controlled shipment claim deadline. Check the specific clause and notice. A second identical question returns cache_hit=true until another publication, a changed scope, expiry or eviction.
* A chat filter accepts a document UUID or null. Citations include the excerpt, parent context, original filename, one-based page and normalized rectangle. The caller must still be authorized to fetch the original. A known document ID from another workspace cannot grant access.

The external fictional fixture bundle is intentionally excluded from the repository. Place the supplied unpacked directory at `UBI_SDE_Dense_Demo_Fixtures/` beside this README. To upload its four folders and print observed statuses, answers and metrics using the real HTTP and worker paths, run the following from a shell with the project as its current directory.

```bash
docker compose run --rm --no-deps -v "${PWD}/UBI_SDE_Dense_Demo_Fixtures:/fixtures:ro" seed python -m desk.demo
```

## Limits and recovery

| Input | Default |
|---|---|
| Types | PDF, single-frame PNG and JPEG, matching MIME and signature |
| Upload | 1–50 files, 12 MiB each, 64 MiB total request |
| Workspace | 50 unique PDFs plus 50 unique images, including failed files |
| Extraction | 80 pages, 20 megapixels per standalone image, one million transcript characters |
| Backpressure | 200 pending documents or 960 MiB pending per firm, one active lease per firm |
| Worker | Two local slots, one on the VM. Three attempts per stage, 180 s soft and 200 s hard timeout |
| Session and answer reuse | 24-hour bearer session, 300-second cache key lifetime |

Admission errors reject the batch. Corrupt, encrypted, repaired, empty or over-limit content that passes signature validation fails independently in a worker. The SHA-256 constraint is scoped by firm and client. Exact repeats return the same ID even after failure. Use explicit retry for the same bytes or upload corrected bytes. A worker crash leaves a recoverable lease. Database publication is atomic. Redis loss may delay new work and discard cache hits. Originals, history and pending work remain on the PostgreSQL volume.

## Integrated verification

Install frontend dependencies with `npm --prefix frontend ci`. Use Docker Desktop with Linux containers, Python 3.11+, Node and Playwright Chromium or set `PLAYWRIGHT_CHANNEL=chrome` for installed Chrome. Keep the fictional fixture pack at the repository root. Run `python integration.py` from that directory. It builds React, runs backend tests and the pack replay, then runs Playwright against a loopback preview of the production bundle with mocks off. Port 14173 must be free. A randomly named Compose test project and its volumes are removed on exit. The normal development environment stays separate.

For [synchronized concurrent uploads](evaluation/CONCURRENCY.md), install PyMuPDF and aiohttp on the host and run `python integration.py --concurrent`. This creates up to 1,000 authenticated HTTP sessions in an isolated local test project.

For [upload latency and capacity checks](evaluation/BURST.md), install PyMuPDF on the host and run `python integration.py --burst` or `python integration.py --scans`. These commands use disposable databases and generate synthetic one-page documents.

## Verify and operate

```bash
docker compose run --rm --no-deps tests
docker compose run --rm --no-deps tests alembic check
docker compose run --rm --no-deps seed python -m desk.smoke
docker compose run --rm --no-deps tests python -m desk.openapi > openapi.json
docker compose run --rm --no-deps tests env PYTHONPATH=. python tests/compare.py
docker compose logs --tail=50 worker scheduler
docker compose --profile scale up -d --no-build api replica proxy
docker compose --profile scale down
```

Tests run in a temporary PostgreSQL schema. Pack-specific checks skip when the files are unavailable. The comparison requires the pack and pretrained weights. The smoke test adds one stable synthetic invoice in OCR and Recovery. The scale profile exposes [Nginx on port 8080](http://localhost:8080/readyz). Inspect X-Upstream for routing. Compose down without volume removal preserves the database and model cache. Worker replicas can also be increased with `docker compose up -d --no-build --scale worker=2`.

The production command on an authorized Google Compute Engine VM running Ubuntu 24.04 x86_64 with 2 vCPUs and 8 GB RAM is `bash deploy.sh`. It uses [one production Compose file](docker-compose.prod.yml), a React release build, Nginx and optional automated TLS. The full checkout needs the separately developed frontend. See [deployment instructions](DEPLOYMENT.md) for networking, model provisioning, updates, backups and verification. No cloud demo URL is claimed.

An optional [Gemini reranking prompt](evaluation/GEMINI_PROMPT.md) is provided for offline review. There is no API call, SDK, API key or model deployment associated with it.

## Tool and API disclosure

Python, FastAPI, Pydantic, SQLAlchemy Core, Alembic, PostgreSQL full-text search, psycopg, Redis and Celery form the application. PyMuPDF provides text and page geometry, with custom baseline and gutter grouping for tables. OpenCV, Pillow, Tesseract and optional EasyOCR with CPU PyTorch handle images. Decimal arithmetic preserves reported values. Search is extractive and uses local ranking rules. No remote language model, hosted OCR, vector store or per-request external API is used. Docker Compose and Nginx serve the application. Certbot contacts the certificate authority only when enabled. GitHub Actions, pytest, HTTPX and Locust support verification.

OpenAI Codex assisted implementation, documentation and local evaluation. The supplied assignment PDF and fictional fixtures informed test expectations. The integration branch includes the React frontend. The application contains no Codex or Claude inference dependency. Review the licenses of the pinned libraries, OCR models and packaged fonts before distribution.
