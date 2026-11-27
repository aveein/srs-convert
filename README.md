# Coda to PDF

A TypeScript workspace for a Coda document import and PDF export application.
The first implementation phase establishes the Next.js frontend, NestJS API,
MySQL/Prisma configuration, health endpoints, and Docker Compose deployment.
Document import, extraction, background processing, and PDF exports are not
implemented yet; the application does not currently process documents.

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

4. Apply the initial migration and start either app:

   ```sh
   npm run prisma:migrate:deploy
   npm run dev:backend
   npm run dev:frontend
   ```

The frontend is served at `http://localhost:3000`, the API at
`http://localhost:3001/api`, and Swagger at `http://localhost:3001/api/docs`.
The liveness endpoint is `/api/health`; readiness checks the MySQL connection
at `/api/health/ready`.

## Docker Compose

Copy `.env.example` to `.env`, set non-default URL-safe local passwords and a
32-byte hex `CREDENTIALS_ENCRYPTION_KEY`, then run:

```sh
docker compose up --build
```

The frontend is exposed on port 3000, the API on port 3001, and MySQL on port
3306. The default database is `coda_pdf_a`. The backend applies checked-in
Prisma migrations before starting. MySQL data is kept in a named volume, and
files persist under `./storage`. Redis is optional and available with
`docker compose --profile redis up --build`.

## Current scope

See [DEVELOPMENT_STATUS.md](./DEVELOPMENT_STATUS.md) for completed work,
remaining phases, and current limitations.
