# Database authentication

The application signs in with email and password stored in `registry.users`. Clerk is no longer used. The existing Prisma Postgres database, organizations, memberships and audit attribution remain intact.

## Setup

Use Node.js 24. Configure the API `.env` from `.env.example`, then run:

```sh
npm ci
npm run db:migrate
npm run auth:create-user
npm run build
npm run start:dev
```

`auth:create-user` takes `LOCAL_USER_EMAIL`, `LOCAL_USER_NAME`, `LOCAL_USER_ID` and optionally `LOCAL_USER_PASSWORD` from the environment. Passwords must contain 12 to 128 characters; omission generates a random password. The script does not reset existing accounts or change membership roles. Without `LOCAL_USER_ID` it uses `DEMO_USER_ID`, or generates a new ID. It stores the new credentials in a private file under `.tmp/`, never in console output.

For the authorized DEMO setup, the account is `demo@exajun.local`; its password is in `.tmp/local-account.json` (mode 0600, Git ignored). It reuses the former administrator's ID so existing memberships and audit references remain valid. The `user_` prefix on that legacy ID is historical, not a Clerk dependency.

For new demo installations, set `DEMO_USER_ID` to the created database user's ID and run `npm run db:seed`. The seed verifies the local account, grants membership in the DEMO organization and inserts missing sample records without overwriting existing robots. Account creation alone does not grant Registry access. Other organizations require an explicit `registry.memberships` row with the intended role.

Configure web `.env.local` with `API_URL=http://localhost:3001`. Run `npm ci` and `npm run dev` in `exajun-web`, then open `http://localhost:3000/sign-in`. No Clerk keys are required. `/sign-up` redirects to sign-in; account provisioning is administrative.

## Prisma Compute connection

On Prisma Compute, set `REGISTRY_DATABASE_URL` to the existing database's PostgreSQL connection URL in the target environment, then redeploy. `DATABASE_URL` is reserved by the platform. The API prefers `REGISTRY_DATABASE_URL` and falls back to `DATABASE_URL` for local development. Keep `DATABASE_URL` in the local ignored `.env` for `npm run db:migrate` and account provisioning; the ORM CLI still uses that key. Do not commit either connection URL.

## Sessions and authorization

Passwords use Node's asynchronous scrypt with random salts. Ten failed attempts per normalized email are allowed in a 15 minute database-backed window; the next attempt returns 429. Unknown accounts and incorrect passwords return the same 401 message.

Successful login creates a random 256-bit bearer token with an eight-hour absolute expiry. Only its SHA-256 hash is stored in `registry.sessions`. The web server stores the raw token in a same-site HttpOnly cookie, with Secure enabled for HTTPS requests. Use HTTPS when deploying. JavaScript receives only the user's public profile, never the session token.

Browser calls go through the same-origin Next.js `/api/registry/*` proxy. It injects the bearer token server-side and rejects mutation requests from another origin. The API resolves the database user and checks the current organization membership and role on every Registry call. Disabled accounts, expired/revoked sessions and sessions issued before a password change are rejected. Logout removes the session from the database before clearing the browser cookie.

The API exposes `POST /api/v1/auth/login`, `GET /api/v1/auth/session`, and `POST /api/v1/auth/logout`. Direct API clients obtain a token from login and send `Authorization: Bearer <token>`. Select a Registry organization UUID using `X-Organization-Id`. Swagger: `http://localhost:3001/docs`; OpenAPI: `http://localhost:3001/docs-json`.

Self-service signup, password recovery, MFA and a user administration UI are not implemented. Password hashes and account disablement can be managed through authorized administrative tooling; changing `password_hash` invalidates existing sessions automatically.

## Verification

Use a dedicated migrated database through `TEST_DATABASE_URL`. Run `npm test`, `npm run test:e2e`, `npm run lint`, and `npm exec -- tsc --noEmit`. HTTP tests now use real database credentials and sessions, not a mocked external identity service. They cover invalid credentials, session revocation/expiry, disabled accounts, throttling and tenant/role enforcement.

Run web `npm run check`, `npm run build`, and the browser verification commands in its README. Browser verification uses the private local account file and checks HttpOnly cookies, rejected cross-origin logout, login/logout and Registry flows.

References: [Node crypto](https://nodejs.org/api/crypto.html), [Next.js cookies](https://nextjs.org/docs/app/api-reference/functions/cookies).
