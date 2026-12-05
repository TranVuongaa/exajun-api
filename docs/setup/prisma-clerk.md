# Prisma Postgres and Clerk (historical)

Authentication has been replaced by [database authentication](database-auth.md) at the user's request. Use that guide for current setup; the notes below describe the previous integration.

The API uses Prisma ORM 7 with the PostgreSQL driver adapter and Prisma Postgres cloud. Clerk owns user authentication. Registry memberships and roles remain in PostgreSQL, scoped by organization. A Clerk account alone does not grant Registry access.

## Setup

1. Set `DATABASE_URL` to the direct PostgreSQL URL from Prisma Console (`postgres://...@db.prisma.io:5432/postgres?...`). Keep it server side. The HTTP `prisma+postgres` URL is not supported by the pg adapter.
2. Configure `CLERK_SECRET_KEY` in the API and web environment, and `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` in the web environment, from the same Clerk instance. Set `WEB_ORIGIN` and `CLERK_AUTHORIZED_PARTIES` to the allowed frontend origins.
3. Run `npm ci`, `npm run db:migrate`, `npm run build`, then `npm run start:dev` in the API repository. Set `PORT=3001`.
4. Run `npm ci` and `npm run dev` in the web repository. Open `/sign-up` to create your Clerk account.
5. For demo data, set `DEMO_USER_ID=user_...` in the API environment to the intended administrator's Clerk ID. Run `npm run db:seed`. This validates the Clerk account and grants it administrator membership in the demo organization. It inserts 24 synthetic robots without overwriting existing records. Set `REGISTRY_DEMO=true` to enable synthetic certificate operations.

The existing dashboard remains at `/`. The integrated Robot Registry is available at `/robots`, with real Clerk sessions and API data. The Robots navigation links to this route.

## API contract

Swagger: `http://localhost:3001/docs`. OpenAPI: `http://localhost:3001/docs-json`.

All business endpoints under `/api/v1` require `Authorization: Bearer <Clerk session token>`. Obtain the ordinary session token with Clerk `getToken()`, without a custom JWT template. For multiple Registry memberships, send the Registry organization's UUID in `X-Organization-Id`. This is a database UUID, not a Clerk Organization ID. The backend checks membership before using it.

Missing or invalid sessions return 401. Accounts without membership return 403. Missing configuration returns 503. An unauthenticated browser is redirected from `/` or `/robots` to `/sign-in`.

## Database maintenance

Prisma owns connection lifecycle, transactions, schema models and migration history. Existing repository SQL remains parameterized and runs through Prisma raw query APIs to preserve joins, locks and business behavior. Prisma models cover all 15 Registry tables. SQL migrations preserve constraints, expression indexes, partial indexes, audit immutability and RLS that cannot all be represented in the Prisma schema.

Prisma Postgres manages its connection roles and rejects GRANT/REVOKE statements. Database credentials stay on the API server. NestJS remains the authorization boundary; the frontend never connects directly to the database. This uses the [Prisma Postgres connection model](https://www.prisma.io/docs/postgres/faq).

The initial migration targets an empty database. Do not run it against an existing Registry database or mark it applied without comparing schemas. An existing database needs a separate data migration: export business data, convert user references to text, remove the old auth foreign key, map existing account IDs to verified Clerk users, and preserve audit attribution. No old database was exported, reset or deleted during this change.

## Verification

`npm run db:validate`, `npm run lint`, `npm exec -- tsc --noEmit`, `npm test`, `npm run test:e2e`, and `npm run build` cover the backend. `npm run check` and `npm run build` cover the frontend.

The PostgreSQL integration tests run only when `TEST_DATABASE_URL` points to a dedicated database with migrations applied. They do not use the cloud URL from `.env`. Run `TEST_DATABASE_URL=... npm test`. They cover Clerk IDs, affected row counts, advisory locks, rollback, constraints and Registry queries.

## Registry and Cloud CLI compatibility

The Cloud deploy setup uses Prisma 8 and Composer in `prisma.config.ts`, `module.mjs` and `service.mjs`. The Registry runtime and schema still use Prisma ORM 7.10.1. Use `npm run db:generate`, `npm run db:validate` and `npm run db:migrate`; these explicitly invoke the `prisma-orm` package alias with `prisma.registry.config.ts`. Do not run the deploy CLI's database commands against this existing Registry schema. Migrating the runtime/schema to ORM 8 is separate work.

`npm ci` and `npm run build` generate the ORM 7 client. `npm run test:e2e` rebuilds first, because its Registry contract tests exercise compiled Nest decorator metadata. Both the unit/integration and HTTP suites require `TEST_DATABASE_URL` for PostgreSQL coverage. Without it, database cases are skipped. Use a disposable migrated test database: fixtures preserve append-only audit records and must never be pointed at production.

The HTTP suite substitutes only Clerk verification/profile lookup. It still runs the real guard, database membership checks, services, DTO validation and error filter. Passing the HTTP suite alone does not prove a real Clerk browser sign-in. Real development sign-in and the Registry flows are separately exercised by `exajun-web/scripts/verify-registry.mjs`. A temporary administrator was created and seeded with user authorization; its credentials are stored only in the ignored `.tmp/demo-account.json`, not in documentation. For another administrator, register a Clerk account through `/sign-up` and configure its Clerk user ID before seeding.

References: [Prisma Composer configuration](https://www.prisma.io/docs/composer/getting-started), [ORM 7 generation and custom config](https://www.prisma.io/docs/cli/v7/generate).
