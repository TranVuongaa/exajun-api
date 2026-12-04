# 01 · Robot Registry API

Status: done

**Request (translated):** 1. Install Swagger. 2. Prepare an implementation plan for every feature in 01-robot-registry.png.

**Current state:** The Registry API is implemented and undergoing verification. Prisma Postgres and Clerk supersede the original Supabase proposal, as recorded in plan 02. The original design below remains the acceptance checklist, not evidence that every item is complete.


## Approved implementation clarification (2026-12-03)

The user selected node-postgres (`pg`) against Supabase PostgreSQL and Supabase Auth email/password sign-in. All Registry sample data must be seeded into the database and persisted there. UI mutations read and write the real database; an in-memory store or browser-only persistence does not satisfy the request. Robot records, telemetry timestamps, and certificate results are synthetic and must be labeled DEMO. There is no external CA yet, so certificate issuance/rotation is explicitly simulated, with outcomes and audit records persisted in the database. The database target is being clarified because no connection configuration exists in the repository. This clarification overrides the earlier prohibition on simulated certificate outcomes for the demo environment only. Live CA/device integration remains future work.

## Goal

Provide real data and operations for robot identity, ownership, groups, lifecycle, and certificates across the Robot Registry page. The frontend and backend share one contract, with runnable examples and authorization enforced by the backend.

## Out of scope

Motion control, safety interlocks, streaming telemetry, and functionality inside Device Management, Telemetry, Dashboard, Firmware, Test, and AI Integration. These entries in the image are navigation, not requests to build entire modules. Do not simulate successful certificate issuance or device verification as real outcomes.

## Decisions

The repository uses NestJS 12, TypeScript, and npm. Its architecture selects Supabase Auth and PostgreSQL in `docs/specs/stack-architecture.md`. Business data passes through NestJS. Swagger uses `@nestjs/swagger` 12.1.3, compatible with NestJS 12.

Proposals for review, not yet confirmed business decisions:

1. Viewers can read and export. Operators can add/edit robots, import CSV, and manage groups. Administrators can review registrations, verify identity, issue/rotate certificates, and archive robots. All permissions are scoped to an organization.
2. A robot has one owning unit, an optional site, and multiple groups. A site has a plant name and line name. The owner is not the signed-in user. Serials are unique within an organization, including retired robots.
3. Registration creates a `pending` robot. It becomes `active` only after request approval, identity verification, a valid certificate, and site assignment. Archive changes it to `retired`, preserves history, and has no restore operation in the first release. Pending robots can be archived when registration is cancelled. Certificate expiry does not automatically change lifecycle.
4. Requests transition from `pending` to `approved` or `rejected` and cannot be reviewed twice. Rejected requests retain their reason and record; the profile can be corrected and a new request submitted. Each robot can have only one pending request.
5. CSV import creates pending robots using the same onboarding flow. The entire file succeeds or no rows are written. Existing robots are never silently updated.
6. A heartbeat older than 60 seconds means offline; no heartbeat ever received means unknown. Poll the list every 30 seconds while the tab is visible. Fetch failures mean stale/unavailable data, not an offline robot.
7. Certificates use a real certificate issuance adapter. The CA provider, robot CSR submission, proof of ownership, and certificate delivery must be confirmed before credentials are built.

## Context

Reviewed `AGENTS.md`, `src/main.ts`, `src/app.controller.ts`, `src/app.service.ts`, `package.json`, `test/app.e2e-spec.ts`, the existing architecture, and `../exajun-web/public/images/module-mockups/01-robot-registry.png`. Skills consulted: architect and supabase. Frontend plan: `../exajun-web/prompts/02-robot-registry.md`.

The code currently provides only GET `/`, returning `Hello World!`. Auth, a database adapter, a robot module, and a health endpoint are absent. Older documentation mentions `/health`, `npm run dev`, ESLint, and port 3001, but the current code does not provide these defaults or commands. Do not treat those descriptions as evidence of implemented features.

Swagger was installed using the official documentation: https://docs.nestjs.com/openapi/introduction. UI: `/docs`. JSON: `/docs-json`. The port comes from `PORT`, defaulting to 3000. Do not add a fictitious bearer scheme while the existing endpoint requires no authentication. Registry implementation must add the scheme and security declarations matching its actual guards.

## Approach

### Image coverage and data sources

| Component | Source and behavior |
| --- | --- |
| Global search | Search robot ID/name/serial, site, or group within the organization; return typed results with links |
| Total, Active, Pending, Retired | Count robots by lifecycle; never hardcode 24/22/1/1; total includes retired robots |
| Inventory | List with search, type, lifecycle, site, sorting, and pagination; online status and last seen come from heartbeats |
| All robots, Groups, Requests | Separate counts; request count is pending requests, not pending robots |
| Identity panel | Robot, model, owner, site, capabilities, tags, imageUrl; use a labeled placeholder when an image is missing |
| Certificate status | Serial/SHA256 fingerprint, issuedAt, expiresAt, revokedAt; backend computes valid/expired/revoked/missing/rotation_pending |
| History and Recent Audit Events | Shared audit_events source; paginated history and four recent events |
| Onboarding | verifiedAt, issued certificate, and siteId, with timestamps for each step |
| User menu and notifications | Session user/profile; notifications from requests/rotations requiring attention, not a static red dot copied from the image |

### Proposed data model

Use UUIDs as internal keys. The server assigns `displayId` values such as R-001 without using count+1. Timestamps use UTC ISO 8601 and database timestamptz columns. Nullable fields are identified explicitly. Business tables carry org_id and enforce foreign keys within the same organization.

| Entity | Fields and constraints |
| --- | --- |
| organizations / memberships | id/name; org_id/user_id/role, unique org/user pair; user_id references Supabase Auth |
| owners | Required id, org_id, name; normalized name unique within the organization |
| sites | Required id, org_id, plantName, lineName; plant/line pair unique within the organization |
| robot_models | id, type, name, capabilities JSON with a schema; administrator-managed catalog data, not capabilities invented by a form |
| robots | Required id, org_id, displayId, name, serial, model_id, owner_id; nullable site_id/imageUrl/lastSeenAt/verifiedAt/verifiedBy/archivedAt; tags string[] defaults to []; lifecycle; increasing numeric version; createdAt/updatedAt; unique (org_id, serial), (org_id, displayId) |
| groups / robot_groups | id/org_id/name, nullable description; unique (org_id,name); join table with unique robot_id/group_id pairs, many-to-many |
| registration_requests | id/org_id/robot_id/requestedBy/status/requestedAt; nullable decidedBy/decidedAt/reason; submitted profile snapshot; one pending request per robot |
| robot_certificates | id/org_id/robot_id/fingerprint/public certificate/issuer reference/status/issuedAt/expiresAt; nullable revokedAt; never store the robot's private key |
| certificate_operations | id/org_id/robot_id/kind/status/idempotencyKey; nullable providerRef/errorCode; timestamps; one unfinished operation per robot |
| audit_events | id/org_id, nullable robot_id, actorId/action/resourceType/resourceId/occurredAt/requestId/safeChanges; append only; never record tokens/private keys |
| import_batches | id/org_id/actorId/fileHash/status/rowCount/validationErrors/createdAt/expiresAt; retain staging data for at most 24 hours |
| notifications | id/org_id/user_id/type/resourceId/createdAt, nullable readAt; email delivery is outside scope |

Indexes: (org_id,lifecycle,id), (org_id,site_id,id), (org_id,serial), and (org_id,robot_id,occurredAt,id) for audit. Start with bounded, paginated search; inspect query plans before adding a full text index. Proposed audit retention is indefinite until a retention policy is approved.

### Auth, validation, and consistency

NestJS verifies Supabase access tokens and memberships on the backend; it does not trust org_id or role supplied by the browser. Data in exposed schemas requires RLS. Test organization isolation for list, detail, write, export, import, and group membership. Service credentials remain on the server. Authorization and Supabase configuration must precede business APIs.

Name: 1..120 characters. Serial: 1..100 after trimming, normalized to uppercase for duplicate checks. Tags: at most 20, each 1..40 characters. Reason: 1..500 characters. Description: at most 1000. Reject unknown fields. Validate UUIDs and allowlist enums and sort fields. Model/owner/site/group must exist and be within the caller's authorized scope. Active robots cannot change serial/model; such changes require a separate future workflow.

Write each mutation and its audit event in one transaction. PATCH includes `version`; stale versions return 409. Create/import commit/approve/archive/rotation use `Idempotency-Key`, unique by organization + actor + operation. Reusing a key with a different payload returns 409; the same payload returns the saved result within 24 hours. Never report success before transaction completion.

### Proposed API contract

Prefix: `/api/v1`. All operations require a bearer token. V=Viewer, O=Operator, A=Administrator; higher roles include lower-role permissions. All operations support 401/403; detail operations support 404, writes support 400/409, and upstream failures support 503. Standard error: `{statusCode,code,message,requestId,details?}`. Do not expose stacks or credentials.

List defaults: `page=1&pageSize=6`, pageSize from 1 to 100, sort `displayId:asc`, with a stable secondary id sort. Return `{items,total,page,pageSize}`. Pages beyond the end return empty items. Trim search input and limit it to 100 characters. Combine filters with AND and searched fields within q with OR. Apply authorization before counting or paginating.

| Method / path | Main input | Output / status | Role |
| --- | --- | --- | --- |
| GET /me | token | 200 profile, orgs, active membership, permissions | V |
| GET /registry/search | q, limit <=20 | 200 typed robot/site/group results | V |
| GET /registry/summary | no filters | 200 total/active/pending/retired/groupCount/pendingRequestCount/asOf | V |
| GET /robots | q,type,lifecycle,siteId,groupId,page,pageSize,sort | 200 RobotSummary page | V |
| POST /robots | name,serial,modelId,ownerId,siteId?,tags? | 201 RobotDetail and pending request | O |
| GET /robots/{id} | UUID | 200 RobotDetail including onboarding and version | V |
| PATCH /robots/{id} | version,name?,ownerId?,siteId?,tags?; serial/modelId only while pending | 200 RobotDetail, 409 stale version | O |
| POST /robots/{id}/archive | version,reason | 200 retired robot after successful credential revocation; 503 if revocation fails | A |
| GET /robot-models, /owners, /sites | q,page,pageSize | 200 paginated catalogs | V |
| GET /groups | q,page,pageSize | 200 groups and memberCount | V |
| POST /groups | name,description? | 201 group | O |
| PATCH /groups/{id} | version,name?,description? | 200 group | O |
| DELETE /groups/{id} | version | 204; 409 if robots remain, requiring assignments to be removed first | O |
| PUT /robots/{id}/groups | version,groupIds[] | 200 atomically replaced membership | O |
| GET /registration-requests | status,page,pageSize | 200 requests | V |
| POST /robots/{id}/registration-requests | version | 201 new request after rejection, 409 if one is pending | O |
| POST /registration-requests/{id}/approve | version | 200 approved request; does not imply verified identity | A |
| POST /registration-requests/{id}/reject | version,reason | 200 rejected request | A |
| POST /robots/{id}/verify-identity | version,evidenceReference | 200 verifiedAt/verifiedBy; verification mechanism requires confirmation | A |
| GET /robots/{id}/credentials | UUID | 200 public certificate metadata and current operation | V |
| POST /robots/{id}/certificate-operations | kind=issue or rotate,csr,version | 202 queued operation, Location header; 409 if an operation is already running | A |
| GET /certificate-operations/{id} | UUID | 200 queued/processing/succeeded/failed and safe error | V |
| GET /audit-events | robotId?,action?,actorId?,from?,to?,page,pageSize | 200 audit page, sort occurredAt desc/id desc | V |
| GET /robots/export | inventory filters/sort or up to 1000 ids | 200 text/csv attachment, 422 above 10000 rows | V |
| POST /robot-imports/preview | multipart CSV <=2MB, <=1000 rows | 201 batchId,rows,errors,expiresAt; 413 above size limit | O |
| POST /robot-imports/{id}/commit | batchId from preview, Idempotency-Key | 201 created IDs; 409 expired/duplicate; 422 row errors | O |
| GET /notifications | page,pageSize,unread? | 200 page and unreadCount | V |
| PATCH /notifications/{id} | read=true | 200 notification belonging to the current user | V |

Declare static paths such as `/robots/export` before `/:id`, or use route constraints. URL IDs never bypass authorization. Seed catalogs for models/owners/sites or populate them through an administrative import before forms are used. Catalog management screens belong to future Settings work; do not invent production data.

### Robot DTOs and development examples

RobotSummary contains `id,displayId,name,type,serial,site:{id,plantName,lineName}|null,lifecycle,connectivity,lastSeenAt,version`. RobotDetail adds `model,owner,capabilities,tags,imageUrl,groups,onboarding,createdAt,updatedAt`. Connectivity is online/offline/unknown; responses include `asOf`. Capabilities return `{code,label,axes?:number}` from the model, never hardcoded 6-DOF.

The local fixture contains a Demo organization, admin/operator/viewer users, Manufacturing owner, AX6 model, Plant 01 / Line A site, and Assembly group. Never use this fixture in production. Example robot UUID: `10000000-0000-4000-8000-000000000001`. Owner/model/site have separate seed UUIDs published alongside Swagger.

```json
{"name":"EXA Arm A1","serial":"EX-ARM-001","modelId":"20000000-0000-4000-8000-000000000001","ownerId":"30000000-0000-4000-8000-000000000001","siteId":"40000000-0000-4000-8000-000000000001","tags":["Assembly","Production"]}
```

```json
{"items":[],"total":0,"page":1,"pageSize":6}
```

```json
{"statusCode":409,"code":"ROBOT_SERIAL_EXISTS","message":"Serial already registered","requestId":"dev-request-001"}
```

During implementation, add populated responses using these UUIDs, complete schemas for every status, required/optional/nullable fields, enums, maximum lengths, and timestamps. Validate examples against schemas and real responses. The official HTTP contract is OpenAPI generated from implemented DTOs/controllers, not this proposal table.

### CSV, credentials, and onboarding

CSV uses UTF-8 and headers `name,serial,modelId,ownerId,siteId,tags`. Separate tags with `|`; siteId may be empty. Export adds displayId/lifecycle/lastSeenAt. Import ignores these three export columns so exported files can be previewed again. Use standard CSV quoting, remove the BOM, support CRLF, and report errors by row/column. Prevent formula injection when exporting cells beginning with =,+,-,@,tab,CR. Preview writes no robots. Commit revalidates permissions, serials, and catalog references in a transaction. Do not retain original files after expiry. Export applies the same permissions and filters and never includes credentials.

Rotation requires a CSR and evidence submitted by the device through an authenticated channel. The private key stays on the device. Persist jobs in the database; workers claim jobs with locking, bounded retries, and CA idempotency. Mark succeeded only after the issuer confirms the new certificate and device activation is confirmed. Failures preserve the old certificate if it remains valid. Never use a simulated timer to report success. Archive must coordinate CA revocation and rejection of robot authentication at the server. Confirm recovery behavior when CA revocation succeeds but the database commit fails. This dependency blocks credentials implementation, not inventory.

Onboarding displays the three steps in the image: identity verified, certificate issued, and assigned to site. Request approval appears separately in audit. A completed issuance step does not mean the certificate is still valid today. Compute expiry from server time; do not use Jul 15, 2026 from the image as live data.

## Steps

- [x] 1. Confirm permissions, organizations, lifecycle, and the synthetic DEMO credentials provider (approved override); set up Prisma Postgres, migrations/seeds, and guards (approved Plan 02 override). Check: invalid tokens, incorrect roles, and access across organizations are rejected. AC-1, AC-9.
- [x] 2. Build catalogs, inventory, summary, detail, search, and pagination; commit DTOs/OpenAPI/examples together. Check: populated/empty results, filters, sorting, and unknown connectivity. AC-2, AC-3.
- [x] 3. Build register/edit/groups/request approve/reject/resubmit and transactional audit. Check: duplicate serials, stale versions, double submission, rollback, and web form integration. AC-4, AC-5.
- [x] 4. Build identity verification, the credential adapter/worker, onboarding, and archive after dependencies are confirmed. Check: CA timeout/retry/revocation/expiry without false success. AC-6.
- [x] 5. Build CSV preview/commit/export. Check: Unicode, quoted commas, duplicates, formula injection, limits, and transactions covering the entire file. AC-7.
- [x] 6. Build audit filters/history/notifications and complete the frontend contract. Check: authorization, four recent events, and real unread counts. AC-8.
- [x] 7. Integrate with the web app, review every control in the image, and hand off environment-specific Swagger/OpenAPI URLs and local trial data. AC-1 through AC-9.

## Files

Create: `src/modules/auth/`, `src/modules/registry/`, `src/modules/groups/`, `src/modules/registration/`, `src/modules/credentials/`, `src/modules/audit/`, `src/modules/notifications/`, `supabase/migrations/`, local seeds, and corresponding integration/e2e tests. Confirm the database connection approach and packages in step 1 before installation.

Change: `src/app.module.ts`, bootstrap validation/CORS/configuration, `package.json`/lockfile when dependencies are approved, and environment README documentation. The frontend consumes only the published contract.

## Acceptance criteria

- AC-1: The API verifies tokens and enforces roles and organizations for every operation without leaking credentials.
- AC-2: Counts, search, sorting, filters, and pagination match the database, without fixed 24/22/1/1 values.
- AC-3: Detail provides every field in the image and distinguishes online, offline, unknown, and stale data.
- AC-4: Register/edit/archive preserve serial uniqueness, state transitions, versions, and audit records.
- AC-5: Groups and requests perform real operations; approve/reject/resubmit never create duplicate requests or memberships.
- AC-6: Identity, certificates, and onboarding use confirmed states; pending/failed rotation and expiry are represented accurately.
- AC-7: CSV preview writes no business data, commit is atomic, and export respects filters and permissions.
- AC-8: Audit/history/notifications are paginated and reflect real operations; audit records cannot be edited.
- AC-9: Swagger documents every implemented operation with runnable examples; the frontend does not guess the contract.

## Verification

Use Node 24 as required by the repository. Run `npm run lint`, `npx tsc --noEmit`, `npm test`, `npm run test:e2e`, and `npm run build`. Run integration tests against a local database without changing production. Test organization isolation, audit rollback, serial/version/idempotency races, and job recovery. Compare actual responses with OpenAPI for success and every declared error. In Swagger, exercise register → approve → verify → issue → assign site → active, including failure at each step. UI testing is covered by the web plan.

## Risks and open questions

The seven proposals in Decisions require review, especially tenant/role rules, serial uniqueness, and activation conditions. Confirm the CA provider, CSR/activation protocol, heartbeat source, verification evidence, audit retention, and worker deployment. These integrations do not yet exist in the repository. Implementation work with unresolved dependencies must remain blocked rather than substituting production mocks. Confirm authorization to publish Swagger in deployment environments; the current setup serves documentation in every environment.

## Result

Updated 2026-12-04. Implementation is complete for the approved Prisma Postgres, Clerk and synthetic DEMO scope. Plan 02 supersedes the earlier Supabase design. The API and `/robots` web route use persisted data and real Clerk development sessions.

Delivered: organization and role guards; membership and permission discovery through `/me`; structured capabilities; inventory, summary, search and catalogs; registration review and resubmission; versioned edits and group membership; synthetic identity/certificate operations; archive; atomic CSV preview/commit and scoped export; immutable audit history and recipient-scoped notifications. OpenAPI documents 27 paths with schema-derived development examples. Request review responses and generated web types match the implemented contract.

The certificate worker persists a three-attempt limit, preserves previous credentials when a transaction fails, and records terminal errors in audit and notifications. Identity edits invalidate prior verification and queued DEMO credentials. Live device operations fail closed without a provider. Expired import payload cleanup runs on startup and every 60 seconds; commits are rejected immediately after expiry, while physical cleanup may lag one poll or database downtime.

Verification completed on Node 24: lint, TypeScript and backend build; 29 unit/integration tests and 7 HTTP/E2E tests against a disposable migrated PostgreSQL database, with no database tests skipped. Coverage includes tenant isolation, permission denial, concurrent serial/version/idempotency conflicts, audit rollback, CSV atomicity and formula escaping, credential expiry, bounded worker failure, and archive. HTTP tests use a test-only Clerk verifier; real browser login is verified separately.

The browser test uses the authorized temporary Clerk development administrator and the real API. It passed registration, rejection, resubmission, approval, DEMO verification, certificate issuance, site activation, group assignment, rotation, archive and revocation. It also passed group CRUD, filtered CSV export, invalid preview rejection, Unicode/quoted-comma CSV commit, stale snapshots and reconnection, notifications and sign out. Verification scripts and frontend screenshots are described in the web README.

Local handoff: Swagger `http://localhost:3001/docs`, OpenAPI `http://localhost:3001/docs-json`, Registry `http://localhost:3000/robots`. Credentials are kept only in the ignored `.tmp/demo-account.json`. The original seed has 24 robots; verification creates additional clearly named DEMO records and preserves their audit history, so totals are dynamic. No remote application deployment was performed.

Real CA integration, physical identity proof, credential delivery/activation and heartbeat ingestion remain outside the explicitly approved synthetic DEMO scope. Completing this plan does not claim those production integrations exist.
