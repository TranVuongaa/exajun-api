# Robot Management Platform — Backend

The NestJS backend provides the APIs and services that power the Robot Management Platform. Industrial robot arms are the first supported devices. The backend manages robot registration, capabilities, telemetry, operational commands, execution tracking and device connectivity.

Each robot's capabilities determine which measurements and operations it supports. Use a capability-driven architecture so new robot models can be integrated without redesigning the core backend.

The robot controller owns time-critical motion control, low-level execution and safety interlocks. The backend coordinates operations, validates requests, communicates with controllers and tracks execution status. Never treat an API response indicating command acceptance as confirmation that the robot has completed the operation.

This file records current backend working agreements. See [the architecture spec](docs/specs/stack-architecture.md) for backend design decisions. Numbered plans in `prompts/` record individual changes.

## Commands and conventions

Use Node.js 24 and npm. Check `package.json` for available scripts and the lockfile for resolved versions. Read the official documentation for the installed versions before using a framework API.

```sh
npm ci
npm run start:dev
npm run lint
npm exec -- tsc --noEmit
npm test
npm run test:e2e
npm run build
```

Keep TypeScript strict.

### Backend design principles

- Use NestJS modules to organize backend features and maintain clear boundaries.
- Controllers handle HTTP requests, responses and status codes.
- Services own business logic and orchestration.
- Repositories or data-access services own database operations.
- DTOs define explicit request and response types.
- Validate all external input and enforce authentication and authorization on the backend.
- Keep robot-specific integration behind adapters or drivers.
- Avoid coupling core business logic to a specific robot vendor or communication protocol.
- Use dependency injection and explicit interfaces for replaceable infrastructure components.
- Keep configuration environment-based and validate required configuration during application startup.
- Keep credentials, tokens and sensitive robot connection information out of logs and API responses.

### Database and data management

- Use explicit database schemas, constraints and indexes.
- Use migrations for schema changes; do not rely on automatic production schema synchronization.
- Define entity relationships and ownership clearly.
- Use transactions when multiple database operations must succeed or fail together.
- Store timestamps consistently in UTC and expose them in ISO 8601 format.
- Preserve historical telemetry and robot operation records where required.
- Avoid storing derived data when it can be safely calculated from authoritative records.
- Consider pagination and filtering for all potentially large collections.

### Robot integration

- Each robot integration must implement a clearly defined adapter interface.
- Robot capabilities must describe supported measurements, commands, operational limits and relevant parameters.
- Validate requested operations against the robot's capabilities before sending them to its controller.
- Handle connection failures, timeouts, retries and communication errors explicitly.
- Use command IDs to correlate requests with execution updates.
- Track command lifecycle states, such as accepted, queued, executing, completed, failed and cancelled, where supported.
- Do not assume that a command has executed successfully simply because the controller accepted it.
- Do not implement real-time motion control or bypass controller safety mechanisms in the backend.
- Report missing telemetry, disconnected devices, stale data and failed operations accurately.

## HTTP contract and sample data for the frontend

The backend owns the HTTP contract. Use Swagger UI for developers to explore operations and the matching OpenAPI document for schema inspection, mock clients and type generation.

For each added or changed operation:

- Document the HTTP method, path, purpose, authentication and permissions.
- Document path parameters, query parameters and request body.
- Document response schemas for every supported status code.
- Specify required, optional and nullable fields, enum values, units and timestamp formats.
- Use consistent error response structures.
- Document pagination, filtering and sorting conventions.
- Include synthetic request and response examples in the OpenAPI operation or referenced schemas.
- Include a copyable success case and representative errors with actual HTTP status codes and error bodies.
- For lists, show populated and empty results with supported pagination fields.
- For asynchronous robot operations, show the observable states the frontend needs to render.

Keep sample IDs consistent across related operations so the frontend can follow one robot through a complete flow.

Label sample data as development examples. Use placeholders for credentials. Where a request needs a pre-existing record, document the local fixture or setup step needed to run it.

Change controllers, services, DTOs, database schemas, OpenAPI definitions and examples together when the API contract changes.

Identify compatibility impacts and coordinate breaking changes with the frontend before implementation.

Include Swagger setup in the first HTTP feature plan that needs it if the repository still lacks it.

At handoff, give the frontend:

- The verified Swagger UI URL.
- The raw OpenAPI document URL.
- The affected endpoints.
- Authentication and permission requirements.
- Steps to try at least one example.
- Any environment where API publication is pending.

## How we build features

The user describes what they want in a sentence or two. You work out the how.

**Small change** (you can describe the diff in one sentence), or the user says "just do it": do it, run the checks, report. If unsure, treat it as bigger.

**Anything bigger:**

1. **Understand.** Read the code involved, the current backend architecture, database schemas, existing API contracts, robot capability definitions and the official documentation for every API you'll use. Inspect relevant integration adapters and existing tests. Study any attached design. Open an earlier plan only if this one builds on it.

2. **Ask.** If scope, API behavior, data shape, permissions, database changes, robot compatibility or operational risk is unclear, ask the user. Pick sensible defaults for the rest and list them in the plan.

3. **Plan.** Copy `prompts/TEMPLATE.md` to `prompts/NN-feature-name.md` (next number), fill it in, set `Status: review`, and add it to `prompts/README.md`. The plan must be self-contained: a fresh session can build it from this file plus the plan.

4. **IMPORTANT: stop for approval.** Write no app code until the user approves. Summarize the plan in five lines and ask: "Approve and build now", "Approve, I'll build in a fresh session", or "Change something". On approval set `Status: approved`.

5. **Build.** Step by step (in a fresh session, the user says "build plan NN": start here). Tick each step in the plan as its check passes. If a step turns out wrong, or needs something the plan didn't approve, stop and ask instead of redesigning.

6. **Verify.** With evidence: run every check in the plan's Verification and show the output. Test loading, empty, error, unauthorized, disconnected and failure states where relevant.

7. **Close out.** Write the plan's `## Result` with what differed from the plan and the lessons learned, set `Status: done`, and update the index. Then propose edits to this file: rewrite or delete lines that are no longer true rather than appending. Show the proposed edits and ask before saving them.

## Reporting

End every change to code with these headings, in this order, leaving out empty ones:

- **Done:** the outcome in one line, then each file changed and how.
- **Verified:** each check with ✅ or ❌ and its evidence (command output, screenshots). Never mark ✅ without running it.
- **You need to:** actions only the user can take (backend configuration, credentials, database access, robot connectivity or permissions).
- **Test it yourself:** numbered steps from a fresh start, ending with `Expected:`.
- **Notes:** defaults picked, trade-offs, follow-ups.

## Checks

- Run the project's lint, type-check and production build commands before any task is called done.
- Run relevant unit, integration and E2E tests.
- Validate request DTOs and reject invalid external input.
- Enforce authorization on protected operations.
- Test database constraints, migrations and transaction behavior where relevant.
- Test robot connectivity, timeouts, stale telemetry and failed operations where relevant.
- Ensure API documentation matches actual implementation.
- Verify loading, empty, error, unauthorized and disconnected states where relevant.
- Never mark a check as passed unless it was actually run and its evidence is available.