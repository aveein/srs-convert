# Development status

## Completed

- Phase 1 foundation: Next.js and NestJS TypeScript workspaces.
- Prisma schema, initial MySQL migration, and automatic Compose migration step.
- Phase 2: local storage with traversal/symlink protection, atomic writes, and
  persistent filesystem paths.
- Phase 3: MySQL-backed queue with transactional concurrent claims, leases,
  heartbeats, retries, cancellation, recovery, settlement callbacks, and
  optional BullMQ/Redis dispatch.
- Worker service with graceful shutdown and `FILE_CLEANUP` processing.
- Verified the initial migration against a clean MySQL 8.4 database
  (`coda_pdf_a`).
- Verified Phase 3 migrations and queue integration against MySQL 8.4,
  including concurrent claims and settlement recovery.
- Verified optional BullMQ dispatch with Redis 7; the default queue path runs
  with Redis disabled.
- AES-256-GCM credential encryption and a database-backed CredentialProvider
  are registered globally for the API and worker applications.
- API liveness/readiness endpoints and Swagger documentation.
- API and worker Nest application registration for the conversion module.
- Shared storage, job, document, Coda, and export contracts plus test fakes.
- Dockerfiles, Compose configuration, optional Redis profile, Chromium, and
  `.env.example`.
- Initial responsive application landing page.

## Current implementation status

Step 0, Phase 2, and Phase 3 are complete. Credential encryption and
saved-connection lookup are available to backend code, and the worker can
process registered handlers. User authentication, connection management
endpoints, Coda discovery/extraction handlers, and PDF generation are not yet
implemented. No document content is claimed to be processed.

## Remaining work

- API layer: authentication/authorization, Coda connection management, rate
  limiting, secure downloads, and the Section 13 endpoints.
- Phase 4: official Coda API integration, discovery, manifests, and extraction
  (Agent B is implementing this in parallel).
- Phase 5: structured HTML rendering and validated PDF generation.
- Phase 6: dashboard, connections, import, inventory, progress, and export
  workflows.
- Phase 7: integration/end-to-end testing and production hardening.

## Known limitations

- Authentication and Coda connection management are not present.
- No Coda conversion job handlers are registered yet; queued conversion jobs
  cannot run until Agent B provides them.
- PDF generation and content completeness validation are pending.
- Agent B reports REST HTML export preserved content in a 2-page test. A
  read-only REST token was not tested; do not assume it is sufficient because
  export starts with `POST`. Broad REST/MCP completeness remains NOT VERIFIED.
- MCP is optional because the tested account's 30-request weekly quota is
  exhausted. Do not automate MCP connection/access checks or polling.
- `npm install` reported 12 dependency advisories (2 low, 4 moderate, 6 high);
  they have not yet been audited or remediated.

## Failed tests

No unresolved failures in Phase 2 or Phase 3 verification.

## Next development steps

Implement the API layer, including explicit quota handling and non-automatic
connection checks, before starting the frontend workflows.
