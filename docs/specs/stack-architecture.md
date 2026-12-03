# 0001. exajun backend architecture and coding standards

## Scope

NestJS code in `src` owns the HTTP API, business logic, and access control. The repository uses TypeScript in `strict` mode, Node.js 24.x, and npm. The API Vercel project uses the repository root as its Root Directory.

## Swagger and OpenAPI contract

- The backend owns the API contract. When Swagger is deployed, give the frontend team access to the Swagger UI and OpenAPI document URLs for each integration environment.
- Update OpenAPI with releases that change methods, paths, authentication, schemas, status codes, or error codes. Use the published status codes and response shapes. Remain compatible with the running frontend when the repositories release at different times.
- Specs in the API repository describe internal implementation decisions. The published OpenAPI document is the HTTP contract for the frontend and other API clients.

## Authentication and storage

NestJS verifies Clerk session tokens and checks Registry memberships and roles in PostgreSQL. Gateways send telemetry over HTTPS using a token specific to each robot. CORS allows the configured web origin. Prisma ORM 7 manages Prisma Postgres cloud connections and transactions. Models live in `prisma/schema.prisma`; SQL migrations live in `prisma/migrations/`. User references store Clerk string IDs. Firmware object storage is not implemented. See [setup](../setup/prisma-clerk.md).

## Run locally

From the repository root, `npm ci` installs dependencies, `npm run build` builds the API, and `npm run dev` starts NestJS at `http://localhost:3001`. The scaffold provides `GET /health`. The Swagger and OpenAPI URLs will be published when the API documentation is deployed.

## Coding standards

### Directory structure and naming

| Path from repository root | Contents |
| --- | --- |
| `src/main.ts` | Application startup, configuration, CORS, and logging. |
| `src/app.module.ts` | Combines the application modules. |
| `src/modules/<feature>/` | The NestJS module and the controllers, services, DTOs, and other files it needs. |
| `test/` | Application integration tests. |

Use lowercase NestJS filenames, separate words with hyphens, and add a suffix for the file's role, as in `health.controller.ts`. Use PascalCase and named exports for classes. Use the `.js` extension in relative internal imports for the ESM build.

### TypeScript and modules

- Keep `strict` and `noUncheckedIndexedAccess` enabled. Give DTOs and response contracts explicit types. Use `unknown` for external data until it has been validated. ESLint rejects explicit `any`.
- Use type imports for compile-time types. Use runtime imports for providers, DTOs, and values that NestJS decorators need.
- Controllers receive requests, validate inputs, and delegate business logic to services when needed. Use pure functions for transformations and rules that can be tested independently.
- Keep persistence operations in the module that owns the data. Introduce a persistence adapter when the module needs to separate I/O from business logic.
- Read configuration at the application boundary and use structured logs for operations.

### Code checks

Run these commands from the backend repository root using Node.js 24.

| Command | Purpose |
| --- | --- |
| `npm run lint` | Lint the code with ESLint using TypeScript rules. |
| `npm run format` | Format source and configuration files with Prettier. |
| `npm run format:check` | Check formatting. |
| `npm run typecheck` | Check TypeScript source and tests. |
| `npm run check` | Run lint, formatting checks, and type checking. |
| `npm run build` | Verify that the NestJS application builds. |
