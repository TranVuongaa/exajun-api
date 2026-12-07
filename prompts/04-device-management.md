# 04 · Device Management API

Status: done

**Request:** [02-device-management.png](module-mockups/02-device-management.png) make api for this screen and then give a list for FE

## Goal

Support the Device Management screen's inventory, detail panel, component hierarchy, service schedule, topology, and compatibility tabs with persisted, organization-scoped APIs. Deliver a frontend integration guide listing every endpoint, authentication, schemas, examples, and verified local Swagger/OpenAPI URLs.

## Out of scope

Physical installation, controller commands, live telemetry ingestion, calibration execution, firmware deployment, automatic discovery, certificate issuance, document uploads, remote deployment, and frontend implementation. A recorded assignment or completed service record does not confirm any physical operation. No Prisma version upgrade.

## Decisions

- User confirmed: “Yes—inventory workflows and demo data” for all four tabs, including maintenance, compatibility, and reassignment.
- Reuse database session bearer authentication and organization memberships. Every query and reference is organization-scoped. Viewer reads; operator reads, exports, creates/edits devices, assigns devices, and manages service records; administrator additionally retires devices. Expose device permissions additively on `/api/v1/me` as `devicePermissions`; preserve existing permission meanings.
- Model devices as robot components, distinct from registered robots. UUIDs are API identities; `DEV-043` and `R-001` are display labels.
- Inventory assignments are records only. A device can occupy one slot on one robot. Active devices without assignments are spare; retired devices cannot be assigned. The mockup's retired row with an Assign spare button must render disabled.
- Summary includes total, assigned, spare, retired, and serviceDue. `total = assigned + spare + retired`; serviceDue overlaps these counts and counts distinct active devices with open service due today or earlier. Do not force the screenshot's inconsistent figures.
- Separate lifecycle (`active`, `retired`), health (`healthy`, `warning`, `fault`, `unknown`), and connectivity (`connected`, `disconnected`, `unknown`). Missing observations yield unknown; observations older than 60 seconds yield disconnected and stale/unknown current health, with last observed health/time available separately. Robot connectivity does not imply component connectivity. No demo heartbeat masquerades as real telemetry.
- Use ISO 8601 UTC timestamps for events; maintenance due dates are ISO calendar dates (`YYYY-MM-DD`) evaluated against the UTC calendar date. Return `asOf`, `daysUntilDue`, and `overdueDays` so clients need not reinterpret dates. A due-today item is not overdue.
- Demo fixtures include the illustrated types, `DEV-043` force torque sensor and assigned/spare/retired, warning, unknown, stale, overdue/upcoming, and empty states. Existing demo robot model names are authoritative; do not rename them to match the drawing. Seed a small useful dataset, not fabricated totals of 148.
- Certificates are calibration/service document metadata, separate from robot authentication certificates. Existing trusted HTTPS document links may be exposed; absent files return an empty list, never a fabricated PDF. Demo certificate entries, if included, are explicitly synthetic metadata with no download URL. No arbitrary URL fetching.
- Device specifications are bounded typed entries `{code,label,value,unit}` (numeric or text value), with explicit units such as N, N·m, kg, Mbps. Firmware and image URL may be null.
- Compatibility uses an organization-owned slot catalog per robot model: slot key/label, parent slot, allowed component types, interfaces, and required capability codes. Device supported capability codes must satisfy slot requirements; unknown rules produce `unknown`, not compatible. Assignment requires compatible results. Seed demo rules; no vendor-specific conditions in services. Rule authoring UI/API is deferred; catalogs are migration/fixture-managed for this feature.
- Additive API/schema changes only. Existing Registry operations and response fields remain supported. Optional new OpenAPI examples must not be overwritten by the Registry example generator.

## Context

- Inspected `module-mockups/02-device-management.png` and its entry in `module-mockups/prompts.json`.
- Read `AGENTS.md`, `docs/specs/stack-architecture.md`, `docs/setup/database-auth.md`, `prompts/TEMPLATE.md`, and `prompts/README.md`. Builds on completed plan 03 (database authentication).
- Inspected Registry controller/service/repository/module, DTOs, OpenAPI generator, auth guard, database service, startup, Prisma schema/migrations, and Registry/Prisma HTTP and integration tests. No component adapter or live telemetry implementation exists in the current source tree.
- Lockfile: NestJS common 12.6.3, Swagger 12.1.3, Prisma Client 7.10.1, class-validator 0.15.1. Runtime SQL uses Prisma ORM 7 via `DatabaseService`; scripts explicitly invoke the `prisma-orm` alias. Prisma 8 packages in the manifest do not own this schema.
- Official references reviewed: [Nest controllers](https://docs.nestjs.com/controllers), [validation](https://docs.nestjs.com/techniques/validation), [OpenAPI types](https://docs.nestjs.com/openapi/types-and-parameters), [Prisma 7 custom migrations](https://www.prisma.io/docs/orm/v7/prisma-migrate/workflows/customizing-migrations). Read the relevant installed-version reference before introducing additional APIs during implementation.
- Architecture document has stale commands/port guidance: actual scripts use oxlint, `npm exec -- tsc --noEmit`, and `start:dev`; startup defaults to port 3000. Verify with explicit `PORT=3001` for handoff.

## Approach

### HTTP contract and frontend endpoint list

All paths below have prefix `/api/v1`. All require a database session bearer token and organization membership; send `X-Organization-Id` explicitly. Reads return 200; creation POSTs return 201; assignment/unassignment/retirement and service transitions return 200. These are synchronous database changes, not asynchronous robot commands.

| Screen control | Method and path | Inputs / result | Minimum role |
| --- | --- | --- | --- |
| Cards | GET `/devices/summary` | Organization totals, serviceDue, asOf, demo; independent of table filters | viewer |
| Inventory/search | GET `/devices` | Filters and page; device summaries with assignment, health and calibration due | viewer |
| Filter/add form catalogs | GET `/device-management/catalogs` | Types, interfaces, health/lifecycle values, supported spec/capability definitions | viewer |
| Robot selector | GET `/robots` (existing) | Existing paginated robot search; use UUIDs | viewer |
| Add Device | POST `/devices` | Component type/name, serial, interface, capabilities, optional firmware/specs/image; creates unassigned device | operator |
| Detail panel | GET `/devices/{id}` | Device, specs, observed status, current assignment, calibration due, version | viewer |
| Edit details | PATCH `/devices/{id}` | Version and allowed editable metadata; no observation, assignment or lifecycle fields | operator |
| Export / selected checkboxes | GET `/devices/export` | Same filters/sort, optional comma-separated UUID ids; CSV attachment | operator |
| Assign spare / Reassign | PUT `/devices/{id}/assignment` | Device version, robotId, slotKey, reason; atomic assignment replacement | operator |
| Unassign | DELETE `/devices/{id}/assignment` | Version and reason JSON body; returns updated device | operator |
| Retire | POST `/devices/{id}/retire` | Version and reason; rejects assigned devices or open services | administrator |
| View history | GET `/devices/{id}/history` | Paginated immutable audit/assignment/service events | viewer |
| Certificates | GET `/devices/{id}/certificates` | Paginated document metadata; nullable trusted URL, demo flag | viewer |
| Hierarchy / Robot topology | GET `/robots/{id}/topology` | Paginated flat slot nodes with parentSlotKey, assigned component and freshness; client builds tree | viewer |
| Compatibility tab / assignment choices | GET `/devices/{id}/compatibility` | Required robotId, optional slotKey, pagination; compatible/incompatible/unknown plus reason codes and occupancy | viewer |
| Service schedule / Maintenance tab | GET `/device-services` | Optional robotId, deviceId, kind, status, dueFrom/dueTo; page of scheduled/completed/cancelled services | viewer |
| Schedule service | POST `/device-services` | deviceId, kind, dueDate, optional notes; scheduled service | operator |
| Reschedule/edit service | PATCH `/device-services/{id}` | Version, dueDate/notes; scheduled records only | operator |
| Record service completion | POST `/device-services/{id}/complete` | Version, performedAt, outcome notes, optional nextDueDate for calibration; human-recorded result | operator |
| Cancel service | POST `/device-services/{id}/cancel` | Version and reason; scheduled records only | operator |
| Identity, role, navigation | GET `/me`, GET `/notifications` (existing) | Existing profile/notifications; additive devicePermissions | viewer |

Inventory queries: `page=1`, `pageSize=7` (1–100), `q` (max 100 characters; display ID, name or serial), `serial` (case-insensitive substring), `robotId`, `type`, `health`, `lifecycle`, `assignment=assigned|spare`, `sort=displayId:asc|displayId:desc|calibrationDue:asc|calibrationDue:desc`. Stable UUID tiebreaker, null due dates last. Reject unsupported query fields. Other paginated lists default to 20 (max 100), with documented stable order; topology ordered by slot key, services by due date then ID, history newest first. All list responses use `{items,total,page,pageSize}`. Empty items are valid, not 404. Missing/foreign individual resources return 404.

Export includes all matching rows, not only the current page, up to 10,000; larger matches return 413 and ask for narrower filters. Selected IDs (maximum 1,000) intersect filters; never include foreign records. Quote and escape cells and neutralize CSV formula prefixes. Provide Content-Disposition and text/csv in OpenAPI.

All mutations use a required `Idempotency-Key` (8–128 safe characters) scoped to organization, actor, operation and payload, consistent with existing Registry retry behavior. Same key/payload replays the response; reuse with a different payload yields 409. Updates/transitions also require current integer `version`, returning 409 on stale writes. Assignment revalidates compatibility and occupancy inside the transaction.

Standard errors match `{statusCode,code,message,requestId}`: 400 invalid DTO/query/header; 401 absent/expired session; 403 insufficient role/membership; 404 missing or foreign resource; 409 serial/slot/version/idempotency/state conflict; 422 incompatible or unknown assignment rules; 413 export bound; 503 unavailable database. Publish only applicable statuses per operation, plus consistent sanitized 500 errors. Document nullable fields, enums, units, filters, permissions and request/response examples explicitly in OpenAPI.

### Persistence and boundaries

Add a `DeviceManagementModule` with controllers, DTOs, service orchestration, and repository-owned SQL. Export existing auth/database providers through the existing module (or a small shared module) without duplicating connection pools or changing Registry routes. Keep Registry error structures and bearer auth.

Add tables in the `registry` schema:

- `devices`: org/id, unique display ID and normalized serial per org, type/name/interface, supported capabilities, bounded specs, nullable firmware/image, lifecycle, observed health/lastSeenAt, version, UTC timestamps, demo flag. Default observation fields to null/unknown; no public observation write endpoint.
- `robot_component_slots`: org/model/slot key, optional parent slot, allowed types/interfaces and required capabilities. Validate acyclic same-model hierarchy when fixtures are loaded. Return existing robots without rules as an empty topology and unknown compatibility.
- `device_assignments`: org/device, robot, slot key, assigned/ended timestamps, actor/reason. Partial unique indexes enforce one open assignment per device and one occupant per robot slot. Preserve history; assignments to retired robots/devices are rejected. References and slot-model matching are validated transactionally. Prevent retiring an assigned robot through the existing Registry archive path with 409; allow archiving after unassignment.
- `device_services`: org/device, kind (`calibration`, `preventive_check`, `cleaning`, `repair`), due date, status (`scheduled`, `completed`, `cancelled`), performed/completed/cancelled timestamps, notes/reason, actor and version. Completed records are immutable. `dueState` (`upcoming`, `due_today`, `overdue`, null for terminal records) is derived.
- `device_documents`: org/device, kind/title, nullable approved HTTPS URL, issue/expiry dates and demo flag; read-only in this feature.

Use composite organization foreign keys, check constraints for enums/version/assignment timestamps, useful inventory/service/history indexes, and the existing RLS/access pattern. Never rely on RLS alone; every repository operation is tenant scoped. Keep credentials and connection details out of responses/logs.

Use existing immutable `audit_events` with `resource_type=device|device_service`, `resource_id`, actor, request ID and bounded safe change fields. Device writes, assignment closure/opening, service changes, version increment and audit persistence succeed or roll back together. Reuse idempotency storage with namespaced operation identifiers. Serialize competing assignments and device mutations with deterministic locks and database uniqueness; return 409 for conflicts.

Calibration due is derived from the earliest open calibration service. Completing a calibration may create its next scheduled calibration within the same transaction; it never changes observed health. Other completed service outcomes do not automatically imply a healthy robot. Metadata edits that change type/interface/capabilities while assigned must validate the existing slot or reject with 409.

### Examples and FE handoff

Create `docs/api/device-management.md` with the verified endpoint list, complete field contracts, auth headers, loading/empty/401/403/409/422/503/stale/disconnected UI behavior, and copyable login/list/create/assign/schedule/history/export requests. Use placeholders for credentials, and consistent UUIDs for demo DEV-043 and the existing R-001 fixture. Include populated and empty examples and error bodies with actual HTTP statuses.

Seed only the DEMO organization, idempotently, preserving existing records. Derive service fixtures from a seed reference day so they demonstrate overdue/upcoming states; do not hard-code the screenshot's expired dates or overwrite service edits on rerun. Add a DEVICES demo fixture script to the existing `db:seed` workflow, with an explicit demo guard. Document fixture prerequisites and generated fixture IDs.

Use explicit device OpenAPI examples and ensure `registryOpenApi` preserves them. At close-out start the API with `PORT=3001`, verify `/docs` and `/docs-json`, and report those actual URLs plus all environments where publication is pending. Do not claim remote deployment.

## Steps

- [x] 1. Add migration, Prisma models, constraints/indexes and deterministic fixtures. Check: schema validation, clean/existing test DB migration, idempotent seeding and constraint tests.
- [x] 2. Wire module/auth and implement inventory/catalog/summary/detail/export queries. Check: tenant/role, pagination, filters, counts, unknown/stale, empty and safe CSV tests.
- [x] 3. Implement writes, version/idempotency/audit logic, assignment history/topology and compatibility checks. Check: concurrent assignment/version conflicts, rollback, cross-tenant references, retired guards and incompatible/unknown assignments.
- [x] 4. Implement maintenance workflow and document metadata reads. Check: UTC boundary tests, service completion/cancellation invariants, next calibration creation and transactional rollback.
- [x] 5. Publish explicit OpenAPI contracts/examples and frontend guide. Check: compiled HTTP schema validation for every new operation, sample replay and existing Registry contracts.
- [x] 6. Run full verification, inspect Swagger UI/raw JSON locally, record evidence, finish Result and plan index. Propose any AGENTS.md corrections for approval only if warranted.

## Files

- Create: `src/modules/device-management/` module/controllers/service/repository/DTOs/OpenAPI examples and focused tests.
- Create: `prisma/migrations/<timestamp>_device_management/migration.sql`, `scripts/seed-devices.mjs`, `test/device-management.integration.spec.ts`, `test/device-management.e2e-spec.ts`, `docs/api/device-management.md`.
- Change: `prisma/schema.prisma`, regenerated `src/generated/prisma/`, `src/app.module.ts`, Registry module exports, Registry archive guard, `/me` DTO/service permissions, `src/main.ts`, Registry OpenAPI example preservation, seed script/package scripts as needed, and relevant regression tests.
- Change: this plan and `prompts/README.md` for approval/progress/result. Correct touched architecture/setup guidance only where necessary; do not edit AGENTS.md without approval.

## Acceptance criteria

- Every illustrated control and all four tabs have documented API support or a specific documented disabled state (retired assignment, unavailable PDF).
- All records persist, tenant boundaries are enforced, unauthorized writes fail, and conflicting assignments cannot both succeed.
- Unknown/stale telemetry is visible; compatibility is capability-driven; inventory changes never claim physical execution.
- Summary/table/service dates are internally consistent; history survives reassignment and retirement.
- API and DB changes are additive; existing Registry behavior passes regression tests apart from the documented 409 guard for archiving an assigned robot (coordinate this new state with FE in the guide).
- FE receives verified Swagger/OpenAPI URLs, permissions, endpoint list and runnable development examples.

## Verification

Use Node.js 24 and a disposable PostgreSQL database. Ensure BOTH `DATABASE_URL` and `REGISTRY_DATABASE_URL` point to the test database wherever runtime preference could otherwise reach a configured remote database. Never run mutation tests against the configured shared database. Report skipped DB tests as unverified, not passed.

- `npm run db:validate`, `npm run db:generate`, and `npm run db:migrate` on a fresh disposable DB and an existing Registry migration baseline; run demo seed twice and verify no duplication/overwrites.
- `npm run lint`, `npm exec -- tsc --noEmit`, `npm test`, `npm run test:e2e`, `npm run build`. Capture exit status, counts, skipped cases and any limitations.
- Real-DB tests for uniqueness, foreign keys, isolation, assignment races, version/idempotency conflicts, rollback on audit failure, archive/retire rules, and history preservation.
- HTTP tests with real local sessions for every method/status/schema; reject unknown fields, null-invalid values, invalid dates, oversized inputs and unsafe URLs. Exercise empty inventory, missing PDFs, no slot rules, disconnected/stale observations and unavailable database responses.
- Freeze test clock for UTC due-date boundaries; exercise completed/cancelled/overdue services and no inferred health improvements.
- Verify OpenAPI examples reference valid schemas and representative errors; check static paths such as `/devices/export` are not captured by `/:id`.
- Start the built API on port 3001; verify health, Swagger UI and raw JSON, then replay the documented example flow against the demo test fixtures. No frontend/browser layout assertions are claimed for this backend-only task.

## Risks and open questions

- Scope confirmed; role choices, slot rules, date semantics, export bounds, and certificate metadata behavior above are defaults offered for approval.
- No physical compatibility or calibration claims can be established from a mockup; rules are demo records until real catalogs are supplied.
- The existing FE proxy/type generation must be extended by FE for these routes; handoff must explicitly call this out.
- Applying migrations to a shared/production database and remote publication are not part of this plan. Local test database availability may block complete verification.

## Result

Completed 2026-12-07. Implemented all 19 planned Device Management operations with persisted inventory, assignment/topology, capability-based compatibility, maintenance transitions, read-only document metadata, immutable audit history, role/tenant checks, optimistic versions, and idempotent writes. The frontend handoff is `docs/api/device-management.md`.

Verification evidence on Node.js 24.23.0 and disposable local PostgreSQL (both database URL variables explicitly pointed to the test database):

| Check | Result / evidence |
| --- | --- |
| `npm run db:validate` | Exit 0: “The schema at prisma/schema.prisma is valid”. |
| `npm run db:generate` | Exit 0: Prisma Client 7.10.1 generated. |
| `npm run db:migrate` | Exit 0: all five migrations applied on a fresh DB. Separate existing four-migration baseline upgraded successfully with the fifth migration. No shared database was migrated. |
| Demo fixtures | Seeded 24 existing Registry fixtures plus 13 devices and four services. Two additional device seed reruns produced identical table snapshots, preserving a deliberate firmware edit; non-demo organization rejected. |
| `npm run lint` | Exit 0, no warnings in final run. |
| `npm exec -- tsc --noEmit` | Exit 0. |
| `npm test` | 8 files passed; 42 tests passed; none skipped. |
| `npm run test:e2e` | 3 files passed; 22 tests passed; none skipped. Tests use compiled production decorators and real database sessions. |
| `npm run build` | Exit 0, including Prisma generation and Swagger asset copy (run by test:e2e pretest). |
| OpenAPI contract | All 19 new operations documented; observed JSON responses and request/response examples validated against schemas using Ajv. |
| Local URLs | `/`, `/docs`, `/docs/swagger-ui-bundle.js`, `/docs/swagger-ui.css`, `/docs-json` each HTTP 200 on the final build at port 3001. Final login and device summary also HTTP 200. |
| Example replay | Login → summary/filter → create → compatible slot check → assign → schedule → history → CSV export → unassign passed against seeded local fixtures. |
| `git diff --check` | Exit 0. |

Tests cover tenant foreign keys and isolation, duplicate serials and occupied slots, concurrent assignments/versions/retries, rollback on audit failure, immutable history, service terminal states, retired guards, UTC due boundaries, missing/stale observations, validation/nulls, role enforcement, safe CSV, export bounds, and sanitized database errors. Swagger was verified through HTTP and schema checks; no browser-rendering or frontend UI verification is claimed.

Implementation refinements within scope: paginated slot queries run in PostgreSQL; pending robot model changes are blocked while devices are assigned, closing the same compatibility gap as the approved archive guard. The existing Registry Swagger regression now checks its original routes separately from the additive device routes. Two existing transitive packages (Ajv and ajv-formats) were declared as explicit dev dependencies for contract tests; no runtime dependency was added. Updated stale architecture command/port guidance to match the application. The source mockup was left untouched.

File inventory:

- `src/modules/device-management/device-management.module.ts`, `device.controller.ts`, `device.service.ts`, `device.repository.ts`: module wiring, HTTP endpoints, business workflows, tenant-scoped persistence and transactions.
- `src/modules/device-management/dto/device.dto.ts`, `dto/device-response.dto.ts`, `device-rules.ts`, `device-openapi.ts`: validated inputs, explicit output contracts, compatibility/date/CSV rules and coherent development examples.
- `prisma/migrations/20261207090000_device_management/migration.sql`, `prisma/schema.prisma`, `src/generated/prisma/**`: five new tables, constraints/indexes, organization sequence, relations, generated client updates.
- `scripts/seed-devices.mjs`, `scripts/seed-demo.mjs`: guarded, non-overwriting component fixtures integrated into db:seed.
- `src/app.module.ts`, `src/modules/registry/registry.module.ts`: feature registration and shared database/auth providers.
- `src/modules/registry/registry.service.ts`, `dto/registry.dto.ts`, `registry-openapi.ts`: additive device permissions, assignment guards, preserved explicit examples and device OpenAPI integration.
- `src/modules/device-management/device-rules.spec.ts`, `test/device-management.integration.spec.ts`, `test/device-management.e2e-spec.ts`, `test/registry.e2e-spec.ts`: domain/database/HTTP/schema tests and Registry regression update.
- `package.json`, `package-lock.json`: explicit schema-validation dev dependencies.
- `docs/api/device-management.md`, `docs/specs/stack-architecture.md`, this plan, `prompts/README.md`: FE handoff, accurate setup guidance and completion evidence.

Limits: local API at `http://localhost:3001/docs` and `http://localhost:3001/docs-json` was verified against a disposable database. Shared database migration, remote publication, FE proxy/type generation and screen integration remain pending. No physical robot operations or live telemetry ingestion were introduced. No AGENTS.md corrections were necessary; it was not changed.

Lesson: component lifecycle, assignment, health, connectivity and service due state are independent concepts; preserving that separation prevents the frontend from displaying false execution or health claims.

One-pass prompt: “Build Plan 04: implement the Device Management mockup as organization-scoped inventory workflows with demo fixtures, no physical robot commands, tested OpenAPI contracts, and an endpoint/permissions/example guide for FE.”

### Follow-up: local frontend database error — 2026-12-07

User reported “Database unavailable. Check configuration and retry.” and confirmed the affected surface was `localhost:3000`. Read-only diagnosis found that the frontend targeted the older remote API (no device routes in its OpenAPI), the configured backend database was reachable but lacked the new device tables, and the running local API was still connected to the disposable verification database.

Applied the sole pending additive Device Management migration to the configured database, added `API_URL=http://localhost:3001` in the frontend's ignored `.env.local`, and restarted the local API against its normal `.env`. The remote URL remains in frontend `.env`; no remote application deployment was performed. The existing development administrator successfully logged in through the frontend proxy; me, robots, devices and device summary each returned HTTP 200. No application source, credentials or existing records were changed in this repair. The guarded demo seed rejected missing fixed DEMO/R-001 prerequisites, so no demo fixtures were inserted into this configured database. The historical shared-migration-pending statement above is superseded by this follow-up; remote publication remains pending.
