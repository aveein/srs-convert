# Development status

## Completed

- Phase 1 foundation: Next.js and NestJS TypeScript workspaces.
- Prisma schema, initial MySQL migration, and automatic Compose migration step.
- Verified initial migration against a clean MySQL container through Compose.
- API liveness/readiness endpoints and Swagger documentation.
- API and worker Nest application registration for the conversion module.
- Shared storage, job, document, Coda, and export contracts plus test fakes.
- Dockerfiles, Compose configuration, optional Redis profile, Chromium, and
  `.env.example`.
- Initial responsive application landing page.

## Current implementation status

Step 0 contracts and schema are in place. The application does not yet
authenticate users, connect to Coda, import or extract documents, process
background jobs, or generate/validate PDFs. No document content is claimed to
be processed.

## Remaining work

- Phase 2: local storage service, credential encryption, auth, and secure
  downloads.
- Phase 3: durable database-backed queue, job leases/retries, and worker
  processing.
- Phase 4: official Coda API integration, discovery, manifests, and extraction.
- Phase 5: structured HTML rendering and validated PDF generation.
- Phase 6: import, inventory, progress, and export user workflows.
- Phase 7: integration/end-to-end testing and production hardening.

## Known limitations

- Authentication, Coda connections, and credential encryption are not present.
- The worker application is a bootstrap only; queue processing is pending.
- PDF generation and content completeness validation are pending.
- REST/MCP behavior and the provider comparison remain NOT VERIFIED against a
  real Coda document.
- `npm install` reported 12 dependency advisories (2 low, 4 moderate, 6 high);
  they have not yet been audited or remediated.

## Failed tests

None in final Step 0 verification.

## Next development steps

Apply and verify the migration with MySQL, implement local storage and
credential encryption, then add the durable queue before Coda integration.
