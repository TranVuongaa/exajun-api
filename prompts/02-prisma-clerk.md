# Prisma Postgres and Clerk, Backend

Status: done

**Request:** tiếp tục loại bỏ supabse và dùng prisma.io, clerk

## Goal

Complete the existing provider migration. The user confirmed Prisma Postgres cloud on 2026-12-03.

## Decisions

Clerk owns authentication. Registry organization UUIDs and database roles retain the existing API contract. Prisma owns the database connection and transactions; existing bound SQL stays in repositories. No Clerk Organizations feature is enabled. A new empty cloud database receives the 15 table schema. Existing business data is not deleted or remapped.

## Context

Builds on the approved Robot Registry plan and the partially installed Prisma and Clerk packages. See `../exajun-api/docs/setup/prisma-clerk.md` from the workspace root (or the API repository's `docs/setup/prisma-clerk.md`). Documentation checked: https://clerk.com/docs/reference/backend/verify-token and https://www.prisma.io/docs/orm/prisma-client/using-raw-sql/raw-queries.

## Steps

- [x] Remove active Supabase package, auth and environment references.
- [x] Implement Clerk verification and Prisma transactions, schema and migrations.
- [x] Protect the dashboard and keep sign in and sign up routes public.
- [x] Verify cloud migration, checks and API contract.

## Files

API: database service, auth guard, Registry database types and error mapping, Prisma schema and migrations, demo seed, environment example and setup guide.
Web: package manifests, protected home page, API schema and environment example.

## Acceptance criteria

Invalid sessions return 401. Unassigned organizations return 403. Clerk IDs persist as text. Transactions roll back on failure. No runtime code depends on Supabase. Both applications build.

## Verification

Backend lint, TypeScript, unit tests, PostgreSQL integration tests, E2E and production build. Frontend check and build. HTTP checks for missing/invalid token, sign in redirect and Swagger. Cloud migration status and table count.

## Risks and open questions

No Clerk accounts exist yet. Demo seeding requires an explicitly selected Clerk user ID. Browser sign in with a real user remains unverified.

## Result

Completed on 2026-12-03. Backend lint and TypeScript passed (one pre-existing unused parameter lint warning); 15 unit/integration tests and one E2E test passed; backend and frontend production builds passed. Frontend lint/type checks passed. Cloud migration is up to date with 15 Registry tables. Prisma model read/write and rollback passed on cloud. Clerk API connectivity passed; no users exist. HTTP checks returned 401 for missing/invalid tokens and redirected the signed-out dashboard to sign in. OpenAPI exposes 27 paths using the Clerk bearer scheme, and frontend types were regenerated.

Prisma Postgres rejected legacy GRANT/REVOKE SQL, so those statements were removed before retrying the failed empty-database migration. PostgreSQL constraints, RLS and the audit trigger remain. No existing business data was removed. Real browser login and demo seeding await an intended Clerk user. All temporary verification servers were stopped.
