# Integration notes

The frontend targets the root `openapi.json` contract with bearer authentication and snake_case JSON. Application calls go through `src/api/adapter.ts`. Its HTTP transport handles authenticated JSON, file downloads and upload progress. ESLint restricts direct transport calls in UI code.

## Handoff scope

The standalone production bundle always uses same-origin `/api/v1`. Only development respects `VITE_API_BASE_URL`. The web server must preserve this prefix when proxying requests and serve `index.html` on client-side route reloads.

This handoff tests the UI with simulated data. The two branch tips have not been combined or exercised together. Before release, check sign-in, role isolation, mixed uploads, OCR progress, retries, document previews, history and citation links through the production proxy. Confirm the upload and answer assumptions below. The UI has no Gemini client or provider credentials.

Long prose answers can be expanded at a sentence boundary. Extractive answers show two statements initially. Copy always takes the complete answer. Source disagreement stays visible, and the passage comparison and surrounding context open on request. These controls affect presentation only.

## Historical observations

> The earlier implementation recorded the following local backend checks before this handoff.
>
> - **Accounts and practices:** sign up, create a practice and a client, sign out (the token is revoked on the server).
> - **Uploads:** a real batch of PDF, PNG and corrupt files, with the browser reporting no file type. The duplicate was detected, the list polled to Ready, the corrupt file failed in extraction, and Retry returned 202.
> - **Viewer:** fields, parties, 30 line items, the backend reconciliation check, and highlights on page 2. OCR transcription with recovery notes, real warning crops, and JSON export.
> - **Chat:** an answer with citations and evidence highlight, a not-found answer, seeded history, and the sources-differ state.
> - **Access:** role-aware navigation for an accountant, and a cross-practice link blocked.
>
> The automated browser tests still run against the mock, which emits the same wire shapes as `openapi.json`.

## Endpoint map

| UI | Method and path | Notes |
| --- | --- | --- |
| Sign in / sign up | `POST /auth/login`, `POST /auth/register` | Register sends `full_name` (the API also accepts `name`). The response `user.name` becomes the display name. |
| Session | `GET /auth/me`, `POST /auth/logout` | Restored on load. A 401 anywhere ends the session. |
| Practices | `GET /firms`, `POST /firms` | `role` decides navigation (owner/admin manage clients and members). |
| Clients | `GET/POST /firms/{f}/clients` | 409 means a duplicate name. |
| Members | `GET /firms/{f}/members`, `POST /firms/{f}/members` | Owners and admins only. Add by `{email, role}`. A 404 means the person must register first; a 409 means they already hold a different role. |
| Assign | `POST /firms/{f}/clients/{c}/members` | `{user_id}`. Assignments shown in the UI come from each member's `client_ids`. |
| Documents | `GET .../documents`, `GET .../documents/{d}` | Polled every 2 s while any document is processing. |
| Upload | `POST .../documents/upload` (multipart `files`) | 202 with one `Upload` per file, in order. See [Uploads](#uploads). |
| Job | `GET .../documents/{d}/job` | Attempts, last error and next attempt, shown on non-ready documents. Optional: the UI hides it if the call fails. |
| Retry | `POST .../documents/{d}/retry` | Failed documents only. Resumes at the failed stage. |
| File | `GET .../documents/{d}/file` | Fetched as a blob and rendered with PDF.js or as an image; never navigated to. |
| Extraction | `GET .../documents/{d}/extraction` | 409 while unavailable, which shows the pipeline status instead. |
| Export | `GET .../documents/{d}/export` | Saved as `<original name>.extraction.json` (the server suggests `<id>.json`). |
| Ask | `POST .../chat` | `{question, document_id}`; questions are limited to 600 characters, as on the server. |
| History | `GET .../chat/history` | Flat items: question, answer, citations, `cache_hit`, `index_version`, `created_at`, `document_id`. |
| Not used yet | `GET .../metrics`, `/healthz`, `/readyz` | |

## Adapter assumptions

| Area | Assumption | Where |
| --- | --- | --- |
| Bounding boxes | `[x0, y0, x1, y1]`, normalised 0–1, origin top-left (as the backend computes them). `{x0, y0, x1, y1}` objects are also accepted. A box outside 0–1 or with no area is dropped, and the UI falls back to locating the `anchor` text on the page. | `toBBox` |
| Confidence | Values over 1 are treated as percentages (OCR engines report 0–100); native text has none. Below 70 % a line is marked "Low confidence". | `toConfidence` |
| Invoice values | Strings. Amounts are parsed as numbers for display and reconciliation; the printed text is kept as `raw`. | `toInvoice` |
| Invoice locations | Taken from each field, or from the parallel `sources` / `fields` maps. `date` maps to invoice date and `tax` to tax. | `toInvoice` |
| Other identifiers | `buyer`, `supplier_gstin`, `manufacturer`, `registrant`, `registrant_gstin` and `original_invoice` (and any other key in `fields`) are shown under "Parties and identifiers". | `toInvoice` |
| Empty invoice | Certificates, agreements and registers come back with an empty invoice. If no values were found it is treated as "not an invoice"; if only identifiers were found, only those are shown. | `toInvoice` |
| Reconciliation | The UI recomputes rows against subtotal and total (plus tax and handling). It also shows the backend's `row_sum` and `difference` when sent. Nothing is corrected. | `Reconciliation` |
| Obscured lines | `obscured: true` is displayed as "Obscured · excluded from fields and search". The text stays in the transcription. | `toRegion` |
| OCR details | `engine`, `preprocessing`, `recovery_attempts` and `original_ocr` produce a note such as "Recovered after 1 retry (digit crop). First read as …". | `OcrNote` |
| Warnings | `{message, page, bbox, anchor, crop?}`. There is no severity or code, so all are shown as warnings. The crop is rendered only for `data:image/(png|jpeg|webp);base64` URLs. | `toWarning` |
| Answer type | The contract has no field for it. An answer is **not found** when it has no citations or matches the backend's "Not found in the indexed documents" wording. It is a **conflict** when citations span more than one document and the answer uses contrast or precedence wording (the live API writes, for example, "This specific rule overrides …" or "It does not change … the deadline"). Otherwise it is **answered**. This is a heuristic; an explicit `answer_type` field would be better. | `classifyAnswer` |
| Multi-source answers | The API answers extractively. When passages come from more than one document, each line reads `filename (p. N) — passage`; the UI lists these lines, and each opens its own citation. Any other answer is shown as plain text. | `splitSourcedAnswer` |
| Client columns | The API reports neither document counts nor creation dates for clients, so those columns are hidden unless the API sends them. | `ClientsPage` |
| Document type | Not sent. Viewer headings fall back to "Invoice" or "Identified fields". | `ExtractionPanel` |
| Media type | Not on `Document`. The viewer uses the file response's `Content-Type`; quota pre-checks count `.pdf` filenames as PDFs. | `DocumentCanvas`, `useUploadQueue` |

## Uploads

The server validates the whole request: one bad file rejects all of them. To keep good files moving, the client:

1. Pre-checks each file:
   - The stored name is no more than 200 characters.
   - The file is non-empty and no more than 12 MiB.
   - The first bytes match PDF, PNG or JPEG. A file that fails is rejected locally, with a reason.
   - The workspace quota of 50 PDFs plus 50 images is not exceeded.
2. Sends the **sniffed** type as each part's `Content-Type`. Browsers sometimes report none, and the server requires the declared type to match the signature.
3. Sends up to 50 validated files and 63 MiB of file data per request, allowing 1 MiB for multipart overhead within the 64 MiB request limit.
4. On 409, 413, 415 or 422 for a multi-file request, resends the files one at a time, so each file gets its own answer.
5. On 429, shows the server's `Retry-After` and leaves the files ready to retry. It never retries on its own.

This assumes a rejected request stores nothing (one transaction). If that is not so, a resend is still safe: the server reports already-stored files as duplicates.

## Mock mode safety

Mock mode exists for UI development and the browser tests. It must never ship or be mistaken for the integration.

1. **Opt-in.** It is off by default and needs `VITE_ENABLE_MOCKS=true`, set only by `npm run dev:mock` (`.env.mock`).
2. **Development only.** `env.mocksEnabled` also requires `import.meta.env.DEV`, which is statically false in builds. The `import('./mocks/browser')` branch and all of `src/mocks` are removed from the bundle.
3. **The build refuses.** `vite build` throws if `VITE_ENABLE_MOCKS=true`.
4. **No worker in `public/`.** The MSW service worker is served from `node_modules` by a serve-only Vite plugin, so it cannot be copied into `dist`.
5. **Labelled.** Sign-in and workspace headers show a compact "Mock API" label in simulated sessions.
6. **Checked.** The production bundle was searched for mock handlers, seed data, demo accounts and the worker; none were found.

Where service workers are unavailable (some embedded browsers), the mock falls back to in-page request interception and logs that it did.

## Security notes

- **Token storage.** The bearer token is kept in `localStorage` so sessions survive reloads. Any script on the origin can read it. Mitigations: no third-party scripts, no `dangerouslySetInnerHTML`, and document text is only ever rendered as text. A stronger option, if the backend adds it, is an httpOnly `SameSite` session cookie with CSRF protection.
- **Files.** Documents are fetched as blobs and rendered with PDF.js (no scripting) or as images. The UI never opens the file URL directly. The server also sends `Content-Disposition: attachment` and `CSP: sandbox`.
- **Access errors.** 403 and 404 on workspace resources both show "You don't have access to this workspace", so the UI never reveals whether a document exists elsewhere.
- **Redirects.** After sign-in only internal paths are honoured.

## CORS and proxy

The backend allows `FRONTEND_ORIGIN` (default `http://localhost:5173`). Running the UI on another origin needs that variable changed. Alternatively, set `VITE_API_BASE_URL=/api/v1` to go through the Vite dev proxy (`VITE_PROXY_TARGET`).

## Open questions for the backend

1. Can the API return an explicit answer type (`answered | conflict | not_found`) so the UI does not have to infer it?
2. Can `Document` include `media_type` and `size`, and `Client` a document count?
3. Are upload requests atomic (nothing stored when one file is rejected)? The client assumes so.
4. Does the job endpoint keep a row for ready documents? The UI only asks while a document is not ready.
5. Would a `document_type` (invoice, credit note, certificate, agreement) be available on the extraction?
