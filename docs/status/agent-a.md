STEP 0 COMPLETE

# Agent A status

## Step 0 verification

- `npm run build`, `npm test` (4 unit tests and 1 e2e test), and `npm run lint`
  passed.
- Prisma schema validation and generated-migration consistency checks passed.
- Docker Compose configuration validation passed.
- A clean Compose MySQL deployment applied the initial migration; Prisma
  reported the database schema up to date.
- The backend health and readiness endpoints passed, and Chromium is present
  in the backend image.
- `.env` is absent, `storage/.gitkeep` is preserved, and `.env`/storage outputs
  are covered by `.gitignore`.

## Phase 2 — complete

- Implemented `LocalStorageService` with key validation, symlink rejection,
  exclusive temporary files, atomic publish, and storage operations.
- Added AES-256-GCM credential encryption and a database-backed
  `CredentialProvider`; both storage and credential tokens are exported from
  global modules imported by the API and worker.
- Verified migration on a fresh MySQL 8.4 database named `coda_pdf_a`.
  Compose project: `agent-a-phase2`; MySQL host port: `13306`. API and frontend
  services were not started.
- Verified an encrypted saved-credential round trip through that MySQL
  database. Coda connectivity itself remains **NOT VERIFIED**.
- Final checks passed: `npm run build`, `tsc --noEmit -p backend/tsconfig.json`,
  `npm test` (12 unit tests and 1 e2e test), `npm run lint`, Compose config,
  Prisma validation, and migration status.

## Phase 3 — complete

- Implemented the MySQL queue with deterministic fallback idempotency keys,
  `delayMs`, transactional `SELECT ... FOR UPDATE SKIP LOCKED` claims, leases,
  heartbeats, progress, cancellation, retry-after/backoff, maximum attempts,
  and expired-lease recovery.
- Added a durable settlement outbox so terminal completion/failure callbacks
  are retried after a worker crash. Verified a callback can enqueue and finish
  the next stage.
- Added optional BullMQ dispatch with a MySQL dispatch outbox, worker polling,
  graceful shutdown, and `FILE_CLEANUP`. Redis remains disabled by default.
- Verified MySQL 8.4 migrations and queue integration tests, including
  concurrent claims, retry exhaustion, cancellation, crash recovery, and
  settlement delivery. Project: `agent-a-phase3`; MySQL host port: `13306`.
- Verified BullMQ dispatch with Redis 7. Redis host port `16379` was used
  because `6379` was already occupied; Redis was stopped after validation.
- `npm run build`, `./node_modules/.bin/tsc --noEmit -p backend/tsconfig.json`,
  `npm test`, `npm run lint`, and Compose configuration validation passed.
- All Coda access remains outside Agent A's queue. No live Coda or MCP calls
  were made by Agent A.

## Agent B requests checked after Phase 2

At session start `docs/status/agent-b.md` did not exist. It became available
later in the session; the five requests there are handled as follows:

1. **Done — type check.** Removed the unavailable `supertest/types` import and
   used the framework's non-generic `INestApplication` type.
2. **Done — CredentialProvider.** Added and exported `CREDENTIAL_PROVIDER`
   from a global `CredentialsModule` imported by API and worker. Saved
   credentials are owner/type/status-checked and decrypted with AES-256-GCM;
   unavailable saved connections fail explicitly.
3. **Done — StorageService.** `StorageModule` is global, exports
   `STORAGE_SERVICE`, and is imported by both applications.
4. **Done — handler registry handoff confirmed.** The existing
   `JOB_HANDLER_REGISTRY` contract is the worker handoff. Agent B's
   `ConversionModule.register()` should provide and export it; Agent A's Phase 3
   worker will inject it.
5. **Done — endpoint configuration.** Added HTTPS defaults for
   `CODA_API_URL` and `CODA_MCP_URL` to `.env.example` and the backend/worker
   Compose environments.

## Agent B draft contract/schema review

Read `docs/coda-capabilities.md` in full before finishing Step 0. No
`docs/status/agent-b.md` existed at the start of this work.

1. **Accept — enqueue idempotency.** `JobContext.enqueue` accepts optional
   `{ idempotencyKey, delayMs }` options. Retried handlers should provide
   stable keys; the database queue must derive a deterministic fallback when
   options are omitted because `QueueJob.idempotencyKey` is unique and
   required.
2. **Accept — retry classification.** `PermanentJobError` and
   `RetryableJobError` distinguish terminal failures from retryable failures;
   the latter can carry `retryAfterMs`.
3. **Accept — stage fan-in and terminal attempts.** `JobContext` exposes
   `attemptNumber`, `maxAttempts`, and `isFinalAttempt`. `JobHandler.onSettled`
   receives persisted completion/failure outcome; the queue calls it after a
   successful completion or terminal failure, including a permanent error or
   exhausted retry count. Handlers can check sibling states and enqueue the
   next stage with a deterministic idempotency key.
4. **Accept — background credentials.** Queue payloads carry no tokens. A
   discovery handler loads the document and its owner/connection references
   through `extractionJobId`. Inline tokens are request-scoped only; before
   enqueueing work, the API must encrypt and save them as a connection.
5. **Accept — dual provider connections.** Documents have separate optional
   REST and MCP connection references so AUTO can use either or both.
6. **Accept — table-cell assets.** Image and attachment records, and
   `NormalizedAsset`, include nullable table-row and table-column references.
7. **Accept — asset retry identity.** Both asset tables have unique
   `(documentId, sourceKey)` keys. Adapters should use stable source IDs or
   deterministic hashes within the 191-character key limit.
8. **Accept — additional content fidelity.** The block model/schema include
   CALLOUT, pull-quote and collapsible-list distinctions.
9. **Accept — fidelity warnings.** Pages and blocks persist structured
   warnings for content that was read but could not be represented faithfully.
10. **Accept — anonymous preflight.** `checkAccess` receives the requested
    provider and anonymous credential variant and returns
    `authenticationRequired`; adapters must report known authentication
    requirements without probing a route that has no documented anonymous
    access.

Agent B's updated findings report a partial comparison: REST HTML export
preserved images, links, and bold in a 2-page test, while REST line content
omitted them. The 30-request weekly MCP quota on the tested account is
exhausted. Broad content completeness remains **NOT VERIFIED**; Agent A made
no live Coda or MCP calls.

## Latest Agent B requests checked after Phase 3

1. **Accepted — quota handling.** The Phase 3 worker makes no Coda calls and
   does not automatically retry Coda connection/access checks. API error
   mapping and user-facing quota warnings are scheduled for the API/UI phases,
   before those flows are available.
2. **Done — README token guidance.** It says page export uses `POST` only to
   start the export, a read-only token was not tested, and read-only access
   must not be assumed sufficient. The UI must repeat this guidance when
   connection screens are implemented.

## API layer — complete

- Added registration/login with scrypt password hashes, one-hour bearer JWTs,
  protected API routes, and throttling. Saved Coda tokens are encrypted and
  connection creation does not test or poll Coda.
- Implemented Section 13 routes for connections, documents, jobs, exports,
  health and readiness, with DTO validation, ownership checks, Swagger, and
  consistent error responses.
- Document import/discovery/extraction and PDF generation fail clearly while
  Agent B's gateway or handlers are unavailable; no placeholder data is
  returned. Export downloads use storage streams and do not expose storage
  paths. Export file sizes are serialized as decimal strings for JSON.
- `QUOTA_EXCEEDED` maps to a non-retryable HTTP 429 and is not automatically
  retried by the worker. Connection creation and API startup do not make Coda
  or MCP calls.
- Retry requests create a new queue job and reset the associated extraction
  or export state to pending.
- Checks passed: backend type check, all unit tests (18 passed, 8 skipped),
  e2e (1 passed), backend/frontend lint, backend/frontend production build,
  Compose config validation, and the API integration test against MySQL 8.4
  with Redis disabled. No Coda/MCP calls were made.
- API/frontend services were not started. MySQL remains on host port `13306`
  under Compose project `agent-a-phase3`; Redis was disabled for API tests.

## Agent B requests rechecked for API phase

1. **Done — type-check issue.** The `supertest/types` import was removed from
   the e2e test; the backend type check passes.
2. **Done — CredentialProvider.** The global credentials module exports
   `CREDENTIAL_PROVIDER` and is imported by both API and worker applications.
3. **Done — StorageService.** The global storage module exports
   `STORAGE_SERVICE` and is imported by both applications.
4. **Confirmed — handler registry handoff.** Both applications import the
   `ConversionModule` extension point. The worker and API consume
   `JOB_HANDLER_REGISTRY`; Agent B supplies the gateway and handler providers
   through the conversion module, without app-module edits.
5. **Done — endpoint configuration.** HTTPS defaults for `CODA_API_URL` and
   `CODA_MCP_URL` are in `.env.example` and Compose.
6. **API done; UI pending Phase 6 — quota and no-polling guidance.** API
   errors classify `QUOTA_EXCEEDED` as non-retryable HTTP 429, and the worker
   does not retry it automatically. Connection creation does not trigger
   checks; MCP checks/polling remain explicit user actions. The frontend must
   present the quota warning when connection workflows are implemented.
7. **README done; UI pending Phase 6 — token permissions.** README states
   page export uses POST, the tested token worked, a read-only token is
   untested, and read-only permissions must not be assumed sufficient. The UI
   must repeat this guidance.

Agent B's latest status still reports Phase 4 **IN PROGRESS** with the REST
HTML content provider, discovery/extraction handlers, and asset work remaining.
Its account-level checks are Agent B's findings; broad content fidelity and
full conversion remain **NOT VERIFIED**. Agent A made no live Coda/MCP calls.

## Step 0 implementation

- Fix the template e2e test and anchor relative `STORAGE_ROOT` to the project
  root regardless of npm workspace working directory.
- Define Agent A-owned Prisma schema (including separate REST/MCP references,
  table-cell assets, stable asset keys, and fidelity warnings), initial
  migration, shared contracts, conversion-module extension point, API/worker
  registration, and test fakes.
- Install shared backend dependencies, including Playwright, MCP SDK, PDF,
  Markdown, and HTML libraries.
- Validate the Prisma schema and generate the migration; apply it via the
  documented local command or automatically on Docker backend startup.
- The conversion module is a dynamic extension point. Both applications
  import it once; Agent B supplies the gateway and handler providers/exports in
  that module after Step 0, without editing either application module.

## Requests for the other agent

No new Agent A requests. Phase 6 must carry the listed MCP quota, explicit
check, and REST POST/token-permission warnings into the connection UI.
