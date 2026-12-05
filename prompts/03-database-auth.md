# 03 · Database authentication

Status: done

**Request:** bỏ qua đoạn login bằng clerk, login sẽ bằng user có trong DB

## Goal and decisions

Replace Clerk authentication with database email/password login in the API and web UI, as requested. Database inspection found memberships containing external user IDs but no users or credentials table. Add users, revocable sessions and a login-attempt counter. Keep existing membership IDs and audit records. Provision the authorized temporary DEMO account without resetting existing accounts.

Use built-in Node crypto rather than adding an authentication dependency. Passwords are salted scrypt hashes. Sessions are random opaque tokens, hashed in the database, expire after eight hours and are invalidated by logout, account disablement or password changes. The web uses HttpOnly cookies and a same-origin API proxy with origin checks on writes. Server-side membership and role checks remain authoritative.

## Implementation

- Add the additive `20261204140000_database_auth` migration and Prisma models.
- Add login/session/logout DTOs, service and controller, replace Clerk guard validation and remove Clerk dependencies.
- Replace Clerk pages/provider with the local login form and protected server pages. Preserve Registry behavior and private cache isolation across accounts.
- Update user provisioning, DEMO seed, OpenAPI/types, setup documentation and behavioral tests.

## Verification

Backend lint, TypeScript, build, unit/integration and HTTP tests on a disposable PostgreSQL database. Browser tests of real DB login, wrong password, HttpOnly cookie, cross-origin rejection, Registry mutations, state handling and logout. Verify desktop and 390px sign-in layout.

## Scope limits

No self-service registration, password reset email, MFA or account management UI. No change to robot identity/certificate DEMO scope. No remote application deployment.

## Result

Completed 2026-12-05. Clerk runtime dependencies and verification were removed. The additive migration was applied to the disposable test database and configured Prisma Postgres database. The local `demo@exajun.local` account preserves the existing administrator ID, memberships and audit references; its generated password is stored only in ignored `.tmp/local-account.json`.

Verified: API lint, TypeScript and build; 29 unit/integration and 8 HTTP tests with real database sessions. HTTP cases cover login, invalid credentials, revocation, expiry, disabled accounts, throttling and membership/tenant checks. Both browser suites passed against the production web build and real API, covering wrong/correct password, HttpOnly/SameSite cookies, rejected cross-origin logout, Registry workflows, role displays, stale/conflict states and logout followed by unauthorized access. Sign-in was inspected at 1440px and 390px with no horizontal overflow.

Swagger and generated frontend types include the three authentication endpoints. Current setup is documented in `docs/setup/database-auth.md`. No new runtime dependency was added. No remote application was deployed.
