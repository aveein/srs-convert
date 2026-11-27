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

The REST/MCP capability comparison remains **NOT VERIFIED**; no live Coda
credentials or document were provided.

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

None currently.
