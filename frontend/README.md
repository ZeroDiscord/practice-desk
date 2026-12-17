# Practice Desk: frontend

The web app accounting practices use to manage client workspaces, upload paperwork, inspect what was extracted, and ask questions whose answers cite the exact page they came from.

React 19, TypeScript (strict), Vite, Tailwind CSS 4, shadcn/ui (Radix), TanStack Query, React Hook Form with Zod, PDF.js and Playwright.

## Run it

Requires Node 20+ and the API at `http://localhost:8000/api/v1` (see `../backend`).

```powershell
npm install
```

```powershell
Copy-Item .env.example .env.local
```

```powershell
npm run dev
```

Open http://localhost:5173. The backend allows that origin by default (`FRONTEND_ORIGIN`). To avoid CORS entirely, set `VITE_API_BASE_URL=/api/v1` and the dev server proxies `/api` to `VITE_PROXY_TARGET`.

### Mock mode (development only)

The UI can run without a backend against a simulated API (MSW) for design and test work:

```powershell
npm run dev:mock
```

A compact "Mock API" label identifies simulated sessions in the header. Demo accounts are listed on the sign-in page. Mock mode is off by default and cannot reach a production build (see [integration notes](docs/integration-notes.md#mock-mode-safety)). **Nothing verified in mock mode proves the backend integration.**

## Checks

```powershell
npm run typecheck
```

```powershell
npm run lint
```

```powershell
npm run build
```

Run `python integration.py` from the repository root for the live Playwright suite. It builds the frontend and uses a disposable real backend with service workers blocked.

The standalone browser tests (Playwright) start the mock dev server themselves, or reuse one already on port 5173:

```powershell
npm run test:e2e
```

If Playwright's bundled Chromium is not installed, use a local browser instead:

```powershell
$env:PLAYWRIGHT_CHANNEL = 'chrome'; npm run test:e2e
```

20 browser tests across `desktop` (1440×900) and `mobile` (Pixel 7) cover: sign-in, session restore, return to the requested page, sign-out; workspace isolation across clients and practices; client creation and member errors; batch upload with accepted, duplicate and invalid files, processing to Ready, extraction failure and retry, full queue; search and filters; the viewer's fields, line items, reconciliation, source highlights, paging, zoom and JSON export; OCR notes, obscured text and warning crops; chat answers with citations, conflicting sources, insufficient evidence, single-document scope, history after reload, and reset on workspace switch; and phone layouts. A separate regression test covers upload batch limits. Screenshots are written to `docs/screenshots/`.

## Configuration

| Variable | Default | Purpose |
| --- | --- | --- |
| `VITE_API_BASE_URL` | `http://localhost:8000/api/v1` | Development override. Production always uses the same-origin `/api/v1`. |
| `VITE_PROXY_TARGET` | `http://localhost:8000` | Dev proxy target for relative API URLs. |
| `VITE_ENABLE_MOCKS` | `false` | Dev-server-only mock API. A build fails if it is `true`. |
| `VITE_MAX_UPLOAD_MB` | `12` | Client pre-check; mirrors the server's 12 MiB limit. |
| `VITE_MAX_PDFS_PER_WORKSPACE` | `50` | Client pre-check; mirrors the server. |
| `VITE_MAX_IMAGES_PER_WORKSPACE` | `50` | Client pre-check; mirrors the server. |

Only `VITE_` variables reach the browser. Never put secrets in them.

## Layout

```
src/
  api/          http client, the single typed adapter (adapter.ts), domain types, TanStack Query hooks
  auth/         session provider and token store
  app/          routes, guards, workspace context, app shell (sidebar, switchers, header)
  features/
    auth/ onboarding/ clients/ documents/ viewer/ chat/
  components/   shared UI: states, status badges, form fields, shadcn/ui primitives (ui/)
  lib/          env, formatting, PDF.js helpers, downloads
  mocks/        development-only MSW handlers and synthetic documents
e2e/            Playwright specs
docs/           ui-architecture.md, integration-notes.md, screenshots/
```

More: [UI architecture](docs/ui-architecture.md) · [Integration notes](docs/integration-notes.md)
