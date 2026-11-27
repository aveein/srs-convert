# Agent B status

Branch `agent-b/conversion`. Last updated 2026-11-27 (Phase 5 session).

## Phase 5: IMPLEMENTED (PDF path verified with synthetic content; NOT VERIFIED with a real Coda document)

Code is in `backend/src/conversion/pdf/`; handlers are registered in `ConversionModule.register()`.

- `PDF_GENERATION`: loads pages in tree order (parent, then children by ordinal;
  hidden pages are included and labelled). Refuses to export, with a clear error,
  while any page is not `COMPLETED`. Renders each Coda page to its own PDF with
  Playwright/Chromium from escaped HTML and CSS templates
  (`exports/{id}/individual-pages/NNNN-{hash}.pdf`). The key includes a hash of
  the page HTML, so a retry reuses only unchanged pages. Then renders the title
  page and, when enabled, the contents with real page numbers. Writes
  `exports/{id}/temporary/render-plan.json` and queues `PDF_MERGING`.
- `PDF_MERGING`: joins the parts with pdf-lib, then draws the header (document
  title) and `Page X of Y` from a Chromium-rendered overlay, so numbering runs
  across the whole document. Writes `exports/{id}/output.pdf` and queues
  `PDF_VALIDATION`.
- `PDF_VALIDATION` (pdfjs): file exists, non-empty, PDF header, opens, page count
  equals the rendered parts, text extracts, each page title is on its first
  sheet (order), the end of each page's last text is present (truncation),
  images drawn vs. downloaded, blank pages. Stores the result in
  `ExportJob.validationResult`; `VALIDATED` sets `COMPLETED` and creates the
  `ExportFile`. Problems set `NEEDS_REVIEW` (file kept) or `FAILED`.
- Security: page HTML has a CSP of `default-src 'none'`, the browser context is
  offline and aborts every request, images are inlined as `data:` URLs, raw
  unsupported HTML is never inserted (only its text), links go through `safeHref`.
- Settings: paper size, orientation, margins (millimetres), header/footer,
  page numbers, contents, image quality (re-encodes PNG/JPEG/WebP to JPEG and
  limits them to ~200 dpi of the printable width; GIF and SVG are kept), and
  page-break behaviour. `resolveSettings` merges saved settings over defaults.
- Limits and timeouts: one browser per job, one page loaded at a time (only that
  page's images in memory), `PDF_RENDER_TIMEOUT_MS` per render (default 120 s),
  browser crashes become retryable errors.

Verified on 2026-11-27 (Docker, MySQL 8.4, Redis disabled):

- Unit tests with real Chromium: every block type renders into a `VALIDATED`
  PDF; missing images, missing text and wrong page counts are caught.
- MySQL test (`test/conversion/pdf.db.spec.ts`): Coda-style HTML through the
  real normalizer and extraction handlers, then all three PDF handlers.
  `TEST_PDF_PAGES=200`: 200 pages in about 21 s.
- Full stack through the API, queue and worker: a seeded 200-page document
  (synthetic content inserted as already extracted, not from Coda) produced a
  `VALIDATED` 233-page, 10 MB PDF in 35 s and downloaded through
  `/api/exports/{id}/download`. Links stayed clickable; the contents page numbers
  matched the pages.

Phase 5 limitations:

- Each Coda page starts on a new PDF page in both page-break modes.
  `PRESERVE_SOURCE` additionally keeps code blocks, quotes and callouts from
  splitting. Coda's export has no explicit page breaks to preserve.
- Contents entries are not clickable (internal links do not survive merging);
  external links do.
- Tables are printed as they appear on the page (the HTML export snapshot).
  Structured rows from `TABLE_EXTRACTION` are stored but not printed separately.
- Images Chromium cannot decode (for example HEIC) are detected by validation
  and set `NEEDS_REVIEW`.
- Fonts available are those in the backend image; scripts without a matching
  font (for example CJK) are NOT VERIFIED.
- Nothing above was tested with a real Coda document or token.

## Markdown export (2026-11-27)

`GET /api/documents/:id/export/markdown?level=0|1` returns a ZIP built from
content already extracted (`backend/src/conversion/markdown/`). Level 0: one
file per top-level page with its subpages as nested sections; level 1: one
file per second-level page. The ZIP has `index.md`, `NN-<slug>.md` modules,
and the referenced `images/` and `attachments/`. Coda links to pages of the
same document are rewritten to `file.md#anchor` (GitHub anchor rules). It
runs in the request because it only reads MySQL and storage (about 0.5 s for
the 200-page ECC SRS document); it returns 409 until every page is extracted.
The ZIP writer is built in (`zip.ts`, no ZIP64: under 4 GiB and 65,535 files).

Verified on the real ECC SRS document: level 0 gives 14 module files, level 1
gives 19; 167 of 167 images included and referenced; all 348 internal links
resolve to existing files and headings; CRCs check. Five links stay as Coda
URLs because their targets are not pages of this document. Raw HTML of
unsupported blocks is never copied, only its text.

## Phase 4 update (2026-11-27)

REST discovery, page, table, image and attachment handlers are now registered
(merged into `main`). MCP extraction is not implemented. The remaining notes
below were written earlier in Phase 4.

## Phase 4: IN PROGRESS (not ready for integration)

Done, tested with fakes only:

- Coda URL parsing for `coda.io` and `docs.superhuman.com`.
- Read-only REST client: GET only, no redirects, full pagination, rate-limit retry.
- MCP client: read-only tool allowlist, runtime check of required tools, retry.
- `CodaGateway`, registered in `ConversionModule.register()` under `CODA_GATEWAY`.

Remaining:

- REST `CodaContentProvider` adapter first (page bodies from HTML export), then MCP.
- Discovery and extraction manifest.
- Page normalization, table extraction, asset downloads with SSRF protection.
- Job handlers (none are registered yet).

Limits of what works now:

- Live check on 2026-11-27: URL parsing, REST and MCP connection and access
  checks, REST metadata, and MCP tool compatibility passed on one document.
  Unit test data is still made up.
- **Blocker:** this account allows 30 MCP requests per week, now used up. MCP
  cannot extract 200 pages on this plan. See `docs/coda-capabilities.md`.
- REST line content drops images, links and bold. REST HTML export kept them
  in a 2-page test, so `AUTO` will use REST for everything.
- `getDocumentMetadata` works with REST only. With an MCP token it returns a
  `NOT_SUPPORTED` error, because the response format is unknown.

## Using the gateway

- Inject `CODA_GATEWAY` from `backend/src/contracts/coda.ts`.
- `testConnection` and `checkAccess` return a result for permanent failures and
  throw for temporary ones. The other methods throw.
- Thrown errors are `CodaError` (`backend/src/conversion/coda/errors.ts`) with
  `code`, `retryable`, `retryAfterMs` and a message that is safe to show. Map
  `INVALID_URL` to 400. Match on `error.name === 'CodaError'` and `code` to
  avoid importing conversion code into controllers.

## Checks (2026-11-27, Phase 5)

`tsc --noEmit`, oxlint (0 warnings), `nest build`, and `vitest run`: 109 passed,
8 skipped (MySQL/Redis integration suites not enabled). With
`TEST_DATABASE_URL`: extraction and PDF MySQL tests pass. With
`RUN_MYSQL_INTEGRATION_TESTS=true`: queue tests pass; the API test fails as in
request 9.

## Checks (earlier in Phase 4)

Unit tests 36/36, e2e 1/1, lint and build pass. `tsc --noEmit -p tsconfig.json`
reports one error in an Agent A file (request 1). It predates Agent B's code.

## Requests for the other agent

Added in the Phase 5 session:

8. **Download for `NEEDS_REVIEW`:** `ExportsService.getDownload` only serves
   `COMPLETED`. A `NEEDS_REVIEW` export keeps its `ExportFile` so a person can
   review it; please allow downloading it (with the status shown in the UI).
9. **Stale API integration test:** `test/api/api.integration.spec.ts` expects
   document import to return 503 (it now gets 502 from the registered Coda
   gateway; this fails on `main` before Phase 5) and expects
   `PDF_FEATURE_UNAVAILABLE` from `POST /api/exports` (PDF handlers now exist).
10. **Environment:** optional `PDF_RENDER_TIMEOUT_MS` (default 120000) for the
    worker in `.env.example` and Compose.
11. **Worker hotfix to merge:** branch `hotfix/worker-queue-exports` makes
    `QueueModule` export `FileCleanupHandler` and `BullMqQueueTransport`; the
    worker crashed at startup without it. It was committed at the user's request.
12. **Export defaults:** every PDF setting is required by `PdfExportSettingsDto`.
    Defaults are in `DEFAULT_PDF_SETTINGS` (`backend/src/conversion/pdf/settings.ts`)
    if you want to make the fields optional.

Earlier requests:

1. **Type check fails** in a fresh `npm ci` of commit `5030212`:
   `backend/test/app.e2e-spec.ts(4,21)`: cannot find module `supertest/types`.
2. **CredentialProvider:** register it under `CREDENTIAL_PROVIDER` in a
   `@Global()` module imported by both the API and worker apps. `ConversionModule`
   cannot see it otherwise. Until then, saved connections fail with a clear error.
3. **StorageService:** likewise export `STORAGE_SERVICE` from a `@Global()`
   module in both apps. Job handlers will need it.
4. **Job handler registry:** confirm how the worker gets handlers. Proposed:
   `ConversionModule` exports `JOB_HANDLER_REGISTRY`, and the worker injects it.
   Say if you expect something else.
5. **Environment:** add `CODA_API_URL` (default
   `https://docs.superhuman.com/apis/v1`) and `CODA_MCP_URL` (default
   `https://docs.superhuman.com/apis/mcp`, unconfirmed) to `.env.example` and
   Compose. Both must be https.
6. **UI and API:** handle `CodaError` code `QUOTA_EXCEEDED` (weekly MCP limit;
   do not retry the job automatically). Warn that MCP connection and access
   checks may use quota, so do not run them automatically or poll with them.
7. **Token guidance (UI and README):** page bodies need REST HTML export, which
   is a `POST`. It worked with the tested token; a read-only token is untested.
   Do not tell users that a read-only REST token is sufficient. Tell them the
   app uses `POST` only to export pages.
