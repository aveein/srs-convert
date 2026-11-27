# Development status

## Completed

- Phase 1 foundation: Next.js and NestJS TypeScript workspaces.
- Prisma schema, initial MySQL migration, and automatic Compose migration step.
- Phase 2: local storage with traversal/symlink protection, atomic writes, and
  persistent filesystem paths.
- Verified the initial migration against a clean MySQL 8.4 database
  (`coda_pdf_a`).
- AES-256-GCM credential encryption and a database-backed CredentialProvider
  are registered globally for the API and worker applications.
- API liveness/readiness endpoints and Swagger documentation.
- API and worker Nest application registration for the conversion module.
- Shared storage, job, document, Coda, and export contracts plus test fakes.
- Dockerfiles, Compose configuration, optional Redis profile, Chromium, and
  `.env.example`.
- Initial responsive application landing page.

## Current implementation status

Step 0 and Phase 2 are complete. Credential encryption and saved-connection
lookup are available to backend code, but user authentication and connection
management endpoints are not implemented. The application does not yet connect
to Coda, import or extract documents, process background jobs, or
generate/validate PDFs. No document content is claimed to be processed.

## Remaining work

- Phase 3: durable database-backed queue, job leases/retries, recovery,
 cancellation, cleanup, and worker processing.
- API layer: authentication/authorization, Coda connection management, rate
 limiting, secure downloads, and the Section 13 endpoints.
- Phase 4: official Coda API integration, discovery, manifests, and extraction.
- Phase 5: structured HTML rendering and validated PDF generation.
- Phase 6: dashboard, connections, import, inventory, progress, and export
 workflows.
- Phase 7: integration/end-to-end testing and production hardening.

## Known limitations

- Authentication and Coda connection management are not present.
- The worker application is a bootstrap only; queue processing is pending.
- PDF generation and content completeness validation are pending.
- REST/MCP behavior and the provider comparison remain NOT VERIFIED against a
  real Coda document.
- `npm install` reported 12 dependency advisories (2 low, 4 moderate, 6 high);
  they have not yet been audited or remediated.

## Failed tests

No unresolved failures in Phase 2 verification.

## Next development steps

Implement the MySQL-backed queue and worker, then build the API layer before
starting the frontend workflows.
