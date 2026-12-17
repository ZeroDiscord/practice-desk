# UI architecture

## Principles

- **Every server shape goes through one adapter.** `src/api/adapter.ts` turns the wire format into the domain types in `src/api/types.ts`. Components never read raw API JSON, so a contract change is fixed in one file.
- **The URL is the workspace.** `/f/:firmId/c/:clientId/...` decides what is shown. Every query key starts with firm and client, so switching workspace can never show another client's cached data.
- **Evidence first.** Every extracted value, warning and chat citation carries `{page, bbox, anchor}`; the viewer can always show where it came from.
- **Show what was printed.** Mismatches, missing values and obscured text are shown as such, never corrected or filled in.

## Components

```mermaid
flowchart TD
  main[main.tsx] -->|dev + VITE_ENABLE_MOCKS only| mocks[mocks/browser.ts<br/>MSW]
  main --> App[app/app.tsx<br/>QueryClient, Router, SessionProvider]
  App --> Guards{guards.tsx<br/>RequireAuth / PublicOnly}
  Guards --> Auth[features/auth<br/>sign in, sign up]
  Guards --> Onboarding[features/onboarding<br/>create practice]
  Guards --> FirmLayout[app/firm-layout.tsx<br/>sidebar, firm + client switchers]
  FirmLayout --> Clients[features/clients<br/>clients, members, assign, add member]
  FirmLayout --> WS[WorkspaceLayout<br/>WorkspaceContext]
  WS --> Docs[features/documents<br/>table, filters, upload queue + tray]
  WS --> Viewer[features/viewer<br/>DocumentPage]
  WS --> Ask[features/chat<br/>AskPage]
  Viewer --> Canvas[DocumentCanvas<br/>PDF.js page, zoom, highlight]
  Viewer --> Panel[ExtractionPanel<br/>fields, text, warnings, JSON]
  Viewer --> Pipeline[PipelineStatus<br/>stages, job attempts, retry]
  Ask --> Turns[TurnView<br/>answer, conflict, not found, citations]
  Ask --> Evidence[EvidencePanel<br/>DocumentCanvas compact + passage + context]
  Docs & Viewer & Ask & Clients --> Queries[api/queries.ts<br/>TanStack Query hooks]
  Queries --> Adapter[api/adapter.ts<br/>normalizers + endpoints]
  Adapter --> Http[api/http.ts<br/>fetch / XHR, bearer token, ApiError]
```

## Routes

| Path | Screen |
| --- | --- |
| `/sign-in`, `/sign-up` | Authentication (redirects back to the page originally requested) |
| `/onboarding` | Create the first practice |
| `/f/:firmId/clients` | Client workspaces, members and assignments (owners and admins) |
| `/f/:firmId/c/:clientId/documents` | Documents, upload |
| `/f/:firmId/c/:clientId/documents/:documentId?page=&bbox=&anchor=` | Viewer, optionally opened at cited evidence |
| `/f/:firmId/c/:clientId/ask?document=` | Questions, optionally scoped to one document |

`/` resumes the last client used in the last practice (`lib/last-workspace.ts`).

## State

| State | Where |
| --- | --- |
| Server data | TanStack Query. Keys are `['ws', firmId, clientId, ...]`. 4xx errors are never retried. |
| Processing documents | The documents and document queries poll every 2 s only while something is queued, extracting or indexing. |
| Upload queue | `useUploadQueue`: local state, one `AbortController` per drop, aborted on unmount (for example on client switch). |
| Viewer selection | Component state, seeded from `?page`, `?bbox`, `?anchor`. |
| Chat | History from the API. Pending and failed turns come from the mutation, so they never mix across workspaces. In-flight questions are aborted on unmount. |
| Session | `auth/session.tsx`; token in `auth/token-store.ts`. A 401 anywhere signs out through one listener. |

## Key interactions

### Upload

```mermaid
sequenceDiagram
  actor U as User
  participant Q as useUploadQueue
  participant API as POST /documents/upload
  participant L as Documents query
  U->>Q: drop files
  Q->>Q: per file: name, size (12 MiB), signature sniff, workspace quota
  Q-->>U: invalid files rejected immediately with a reason
  Q->>API: valid files, max 50 per request, declared type = sniffed type (XHR progress)
  alt 202
    API-->>Q: [Document + duplicate] in request order
    Q-->>U: accepted / duplicate ("View existing")
    Q->>L: merge rows, invalidate
    L-->>U: poll every 2 s until Ready or Failed
  else 409 / 413 / 415 / 422 (whole request rejected)
    Q->>API: resend each file alone to find the culprit
    API-->>Q: per-file outcome
  else 429 / network / 5xx
    Q-->>U: files marked "not sent", with Retry (Retry-After shown)
  end
```

### Inspection

```mermaid
sequenceDiagram
  actor U as User
  participant P as ExtractionPanel
  participant D as DocumentPage
  participant C as DocumentCanvas
  U->>P: click a field, row, line or warning
  P->>D: onSelect({page, bbox, anchor})
  D->>C: page + highlight
  alt bbox present
    C-->>U: box drawn on the rendered page, scrolled into view
  else anchor only
    C->>C: search the PDF.js text layer for the anchor text
    C-->>U: box around the matched text, or "Passage not located on page"
  end
  Note over D: Below the lg breakpoint the Original / Extracted tabs switch to Original automatically.
```

### Asking

```mermaid
sequenceDiagram
  actor U as User
  participant A as AskPage
  participant API as POST /chat
  participant E as EvidencePanel
  U->>A: question (+ optional document scope)
  A->>API: {question, document_id}
  API-->>A: {answer, citations, cache_hit, index_version}
  A->>A: classify: answered / conflict / not found (client-side)
  A->>E: open citation 1
  E-->>U: cited page with highlight, passage, context with the passage marked
  U->>E: another citation, or Open in viewer (?page=&bbox=)
  Note over A: Switching client unmounts the page: the request is aborted, the evidence closes, and the other workspace's own history loads.
```

## Layout and responsiveness

- **App shell:** collapsible sidebar (off-canvas below `md`). The header keeps breadcrumbs and page actions; the firm crumb appears from `xl`.
- **Viewer:** split from `lg`, with the extraction panel at 380, 440 or 500 px by breakpoint. Below `lg` it uses Original / Extracted data tabs.
- **Ask:** the evidence panel sits beside the conversation from 1280 px (44 %, 440–720 px). Between 768 and 1279 px it opens as a right sheet when a citation is chosen. Below 768 px it is a full-width sheet. Wide screens open the first citation next to a new answer. Narrow screens wait for the reader to choose one. The passage comparison uses the available column width.
- **Tables:** scroll horizontally inside their card and never widen the page; the mobile test asserts no page-level horizontal overflow.

## Visual system

Geist and Geist Mono, neutral surfaces, one deep-blue accent (`--primary`), 1px borders, rounded corners and 13 px body text in dense areas. Status colours (success, warning, destructive, info) are reserved for state. Motion is limited to short ease-out transitions on overlays and press feedback, and respects `prefers-reduced-motion`. The layered document mark identifies Practice Desk. Translucent navigation, headers, sign-in and composer surfaces sit above cool gradients. Document paper stays opaque. Reduced transparency and motion preferences are respected.

## Accessibility

- Skip link to main content, and labelled landmarks (`nav`, `main`, the "Extracted data" `aside`).
- Focus moves into dialogs and sheets and returns when they close. Every icon-only control has an `aria-label`.
- Field rows, line items and citations work with the keyboard (Enter or Space). Upload outcomes, the "searching" state of a question and the evidence position ("Source 2 of 4") are announced through live regions.
- Status is never shown by colour alone: there is always text or an icon.
