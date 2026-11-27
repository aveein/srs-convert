# Coda to PDF

A TypeScript workspace for a Coda document import and PDF export application.
The platform includes a Next.js frontend, NestJS API, MySQL/Prisma persistence,
local file storage, and a durable background queue. Authentication and the
REST API are implemented. Coda discovery/extraction and PDF generation remain
under development.

## Requirements

- Node.js 24 and npm
- Docker and Docker Compose for the containerized setup

## Local development

1. Copy `.env.example` to `.env` and replace the local database passwords.
2. Install dependencies and generate the Prisma client:

   ```sh
   npm install
   npm run prisma:generate
   ```

3. Start MySQL:

   ```sh
   docker compose up -d mysql
   ```

4. Apply the checked-in migrations and start either app:

   ```sh
   npm run prisma:migrate:deploy
   npm run dev:backend
   npm run dev:frontend
   ```

The frontend is served at `http://localhost:3000`, the API at
`http://localhost:3001/api`, and Swagger at `http://localhost:3001/api/docs`.
The liveness endpoint is `/api/health`; readiness checks the MySQL connection
at `/api/health/ready`.

## API

Register with `POST /api/auth/register` or log in with `POST /api/auth/login`.
Use the returned bearer token for the protected REST endpoints. Swagger is
available at `/api/docs`.

Saved Coda tokens are encrypted and are not tested automatically when a
connection is created. Document import, discovery, extraction, and PDF
generation return a clear unavailable-feature error until their conversion
handlers are registered; the API does not return placeholder document or PDF
data.

## Docker Compose

Copy `.env.example` to `.env`, set non-default URL-safe local passwords, a
32-byte hex `CREDENTIALS_ENCRYPTION_KEY`, and a random `JWT_SECRET` of at
least 32 characters, then run:

```sh
docker compose up --build
```

The frontend is exposed on port 3000, the API on port 3001, and MySQL on port 3306. The default database is `coda_pdf_a`. The backend applies checked-in
Prisma migrations before starting. MySQL data is kept in a named volume, and
files persist under `./storage`. Redis is optional and available with
`docker compose --profile redis up --build`.

The default queue uses MySQL and makes no Redis connection. To opt in to
BullMQ with Compose, set `QUEUE_DRIVER=bullmq`, `REDIS_ENABLED=true`, and
`REDIS_HOST=redis` in `.env`, then start with
`docker compose --profile redis up --build`.
`REDIS_PORT` is the Redis service port (6379); if that host port is occupied,
change `REDIS_HOST_PORT` to select a different published host port.

## Coda access and token permissions

When Coda extraction is implemented, the planned page-content source is the
REST HTML export endpoint. The integration uses `POST` only to start the page
export; the tested token worked, but a read-only token has not been tested. Do
not assume read-only REST permissions are sufficient. REST line-content
responses are not used as the sole source because they omit rich formatting
and assets.

MCP is an optional provider. The tested account has a 30-request weekly MCP
limit, which is currently exhausted. MCP connection and access checks may
consume quota, so they must be explicit user actions rather than automatic
checks or polling. Agent A's queue worker does not make live Coda or MCP calls.

## Current scope

See [DEVELOPMENT_STATUS.md](./DEVELOPMENT_STATUS.md) for completed work,
remaining phases, and current limitations.
