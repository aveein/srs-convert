# Agent B status

Branch `agent-b/conversion`. Last updated 2026-11-27.

## Phase 4: IN PROGRESS (not ready for integration)

Done, tested with fakes only:

- Coda URL parsing for `coda.io` and `docs.superhuman.com`.
- Read-only REST client: GET only, no redirects, full pagination, rate-limit retry.
- MCP client: read-only tool allowlist, runtime check of required tools, retry.
- `CodaGateway`, registered in `ConversionModule.register()` under `CODA_GATEWAY`.

Remaining:

- REST and MCP `CodaContentProvider` adapters.
- Discovery and extraction manifest.
- Page normalization, table extraction, asset downloads with SSRF protection.
- Job handlers (none are registered yet).

Limits of what works now:

- **NOT VERIFIED against real Coda.** No token or document has been used. Test
  responses are made up from the documentation.
- `getDocumentMetadata` works with REST only. With an MCP token it returns a
  `NOT_SUPPORTED` error, because the response format is unknown.
- `testConnection` over MCP returns `accountName` only if `whoami` returns JSON
  with a `name` field.

## Using the gateway

- Inject `CODA_GATEWAY` from `backend/src/contracts/coda.ts`.
- `testConnection` and `checkAccess` return a result for permanent failures and
  throw for temporary ones. The other methods throw.
- Thrown errors are `CodaError` (`backend/src/conversion/coda/errors.ts`) with
  `code`, `retryable`, `retryAfterMs` and a message that is safe to show. Map
  `INVALID_URL` to 400. Match on `error.name === 'CodaError'` and `code` to
  avoid importing conversion code into controllers.

## Checks (2026-11-27)

Unit tests 36/36, e2e 1/1, lint and build pass. `tsc --noEmit -p tsconfig.json`
reports one error in an Agent A file (request 1). It predates Agent B's code.

## Requests for the other agent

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
