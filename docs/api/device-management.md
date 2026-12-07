# Device Management — frontend integration

This API supports `module-mockups/02-device-management.png`: inventory, topology, maintenance, compatibility, assignment history, and service document metadata. All writes record inventory or human-reported maintenance. They do not install components, run calibration, or send controller commands.

## URLs and authentication

Local verification uses `PORT=3001`:

- Swagger UI: http://localhost:3001/docs
- Raw OpenAPI: http://localhost:3001/docs-json
- API prefix: http://localhost:3001/api/v1

Follow-up on 2026-12-07: the Device Management migration was applied to the database configured in the backend `.env`. Remote API publication is still pending: its inspected OpenAPI does not yet list device routes. Local verification does not publish the API.

Log in with `POST /api/v1/auth/login` and `{email,password}`. Direct API clients send `Authorization: Bearer <token>` and `X-Organization-Id: <organization UUID>`. The existing web server should keep the token in its HttpOnly session cookie and inject it through its same-origin proxy. The existing generic `/api/registry/*` proxy supports the new routes/methods. Regenerate FE types from OpenAPI. Do not put bearer tokens in browser localStorage.

`GET /api/v1/me` adds `devicePermissions` without changing the existing Registry permissions:

| Role | Device permissions |
| --- | --- |
| viewer | `read` |
| operator | `read`, `export`, `create`, `edit`, `assign`, `manageServices` |
| administrator | All operator permissions plus `retire` |

Every write requires `Idempotency-Key`: 8–128 letters, digits, underscores, or hyphens. Generate a new key for each intended operation; retry the same payload with the same key. Replay retention is 24 hours. Reusing a key for different input returns 409. Edits/transitions also require the latest integer `version`. Service mutations increment the device's version too: reload its detail before a subsequent device edit or assignment.

## Endpoint list

All paths below follow `/api/v1`. Every endpoint requires authentication and membership in the selected organization. Reads return 200; POST creates return 201; all other listed writes return 200 with the updated record. No 202 execution-completion implication applies.

| FE feature | Method | Path | Response | Permission |
| --- | --- | --- | --- | --- |
| KPI cards | GET | `/devices/summary` | Organization totals, `asOf`, `demo` | read |
| Inventory / global device search | GET | `/devices` | Page of devices | read |
| Filters and add form options | GET | `/device-management/catalogs` | Types, interfaces, statuses, capability codes, spec examples | read |
| Add Device | POST | `/devices` | New unassigned device | create |
| Detail panel | GET | `/devices/{id}` | Device | read |
| Edit metadata | PATCH | `/devices/{id}` | Updated device | edit |
| Export / selected checkboxes | GET | `/devices/export` | CSV attachment `devices.csv` | export |
| Assign spare / Reassign | PUT | `/devices/{id}/assignment` | Updated device | assign |
| Unassign | DELETE | `/devices/{id}/assignment` | Updated device | assign |
| Retire | POST | `/devices/{id}/retire` | Retired device | retire |
| View history | GET | `/devices/{id}/history` | Page of immutable audit events | read |
| Certificates | GET | `/devices/{id}/certificates` | Page of document metadata | read |
| Component hierarchy / Robot topology | GET | `/robots/{id}/topology` | Page of flat slot nodes | read |
| Compatibility / assignment choices | GET | `/devices/{id}/compatibility` | Page of compatibility results | read |
| Service schedule / Maintenance | GET | `/device-services` | Page of service records | read |
| Schedule service | POST | `/device-services` | New service record | manageServices |
| Reschedule / edit notes | PATCH | `/device-services/{id}` | Updated service | manageServices |
| Record completion | POST | `/device-services/{id}/complete` | Completed service | manageServices |
| Cancel service | POST | `/device-services/{id}/cancel` | Cancelled service | manageServices |

Reuse `GET /robots` for the robot selector, `GET /me` for identity/permissions, and existing notification endpoints for the navigation shell. These retain their existing contracts. New compatibility impact: robot archive returns 409 while components are assigned; changing a pending robot's model also requires unassignment first. Display the server message and offer a link to Device Management.

## Queries, pagination, and sorting

All list responses are `{items,total,page,pageSize}`. `page` starts at 1 (maximum 1,000,000); `pageSize` is 1–100. Inventory defaults to 7 rows; other device lists default to 20. An out-of-range page returns empty `items` with the actual total. Unknown query parameters are rejected.

| Endpoint | Supported filters / ordering |
| --- | --- |
| `/devices` | `q` searches name, serial, display ID; `serial` searches serial only (case-insensitive substrings, max 100 chars); `robotId` UUID; `type`; `health`; `lifecycle`; `assignment=assigned\|spare`; `sort=displayId:asc\|displayId:desc\|calibrationDue:asc\|calibrationDue:desc` (default displayId:asc). Stable UUID tiebreaker; null calibration dates last. |
| `/devices/export` | Inventory filters/sort plus `ids=<UUID>,<UUID>` (up to 1,000). IDs intersect filters. Exports all matching pages up to 10,000 rows; larger matches return 413. Pagination inputs do not limit export. |
| `/devices/{id}/compatibility` | Required `robotId`, optional `slotKey`, pagination; slot-key ascending. No rules returns an `unknown` result with `slotKey:null`, reason `RULES_MISSING`. |
| `/robots/{id}/topology` | Pagination; slot-key ascending. Fetch all pages to assemble the tree via `parentSlotKey`. No configured slots returns an empty page. |
| `/device-services` | `deviceId`, `robotId` (current assignment), `kind`, `status`, `dueFrom`, `dueTo` (inclusive ISO dates); due-date ascending then UUID. `dueFrom` must not exceed `dueTo`. |
| `/devices/{id}/history` | Pagination; event timestamp descending, then UUID descending. Includes device and associated service events. |
| `/devices/{id}/certificates` | Pagination; UUID ascending. |

Summary totals always describe the whole organization and ignore table filters. `total = assigned + spare + retired`. `serviceDue` counts distinct active devices with at least one scheduled service due today or earlier; it overlaps assignment counts.

## Field contracts and screen behavior

OpenAPI defines the complete required/optional/nullable types and validation limits. Use UUID `id` for requests and `displayId` for labels.

**Device:** `id`, `displayId`, `name`, normalized uppercase `serial`, `type`, `interface`, `capabilities:string[]`, `specs:{code,label,value,unit}[]`, nullable `firmware` and `imageUrl`, `lifecycle`, `health`, `observedHealth`, `connectivity`, `stale`, nullable `lastSeenAt`, nullable `assignment`, nullable `calibrationDue`, nullable `daysUntilDue` and `overdueDays`, `version`, `createdAt`, `updatedAt`, `asOf`, and `demo`.

- Types: `servo_drive`, `encoder`, `force_torque_sensor`, `camera`, `controller`, `temperature_sensor`.
- Interfaces: `EtherCAT`, `BiSS-C`, `Ethernet`, `GigE`, `I2C`.
- Lifecycle: `active` or `retired`. Spare means active and unassigned. A retired row must not offer an enabled Assign spare button.
- Health: `healthy`, `warning`, `fault`, `unknown`. Connectivity: `connected`, `disconnected`, `unknown`.
- With no observation: health/connectivity are unknown, `lastSeenAt:null`, `stale:false`. After 60 seconds: current health is unknown, connectivity disconnected, `stale:true`; the previous health remains in `observedHealth`. Show its timestamp as historical. Never infer component connectivity from the robot's state.
- Assignment: `{robotId,robotDisplayId,slotKey,slotLabel,assignedAt}`. Reassignment atomically replaces the previous assignment and preserves history. Occupied or incompatible slots cannot be selected successfully; the API rechecks on submit.
- Specifications carry explicit units, including `N`, `N·m`, `kg`; `value` is finite numeric or nonempty text. Use an empty unit for dimensionless labels. No arbitrary nested JSON. Image URLs must use HTTPS without embedded credentials; the backend does not fetch them.

**Compatibility:** `{slotKey,status,reasons,occupiedByDeviceId}`. `status` is `compatible`, `incompatible`, or `unknown`. Reasons include `RULES_MISSING`, `TYPE_MISMATCH`, `INTERFACE_MISMATCH`, `CAPABILITY_MISSING`, `DEVICE_RETIRED`, `ROBOT_RETIRED`, `SLOT_OCCUPIED`. Missing rules do not grant permission to assign. Rules are catalog-managed; this feature does not include a rule editor.

**Topology node:** `{slotKey,label,parentSlotKey,device}`; parent and device may be null. An unoccupied slot is not a disconnected device. Device fields include observation freshness.

**Service:** `id`, `deviceId`, `deviceDisplayId`, `deviceName`, `kind`, `dueDate`, `status`, `dueState`, `daysUntilDue`, `overdueDays`, nullable `performedAt`, `completedAt`, `cancelledAt`, `notes`, `reason`, plus `actorId`, `version`, `createdAt`, `updatedAt`, `asOf`, `demo`. Kinds: `calibration`, `preventive_check`, `cleaning`, `repair`. Status: `scheduled`, `completed`, `cancelled`. Only scheduled records can change. Completion records a human-supplied outcome, never updates observed health, and can schedule the next calibration atomically.

Timestamps are UTC ISO 8601. Due dates are UTC calendar dates (`YYYY-MM-DD`), not local midnight timestamps. Scheduled `dueState` is `upcoming`, `due_today`, or `overdue`; completed/cancelled records have null due-state/day-count fields. `daysUntilDue` is signed; `overdueDays` is zero today or in the future. Device calibration due is the earliest open calibration service. Do not derive it from firmware or the screenshot's fixed dates.

**Documents:** `{id,kind,title,url,issuedOn,expiresOn,demo}`. URL and dates are nullable. Empty list means no certificates. Disable download when URL is null. Synthetic documents never point to a fabricated PDF; there is no upload or certificate-issuance API here.

**History:** `{id,resourceType,resourceId,actorId,action,message,safeChanges,requestId,occurredAt,demo}`. `safeChanges.deviceId` links service events to the device. Assignment events include previous/current robot and slot references. Records are append-only.

## Write bodies

| Operation | Body |
| --- | --- |
| Create device | Required `name`, `serial`, `type`, `interface`; optional `capabilities` (default []), `specs` (default []), nullable `firmware`, nullable `imageUrl`. Starts active/unassigned with unknown observations. |
| Edit device | Required `version`; optional create fields. Only `firmware` and `imageUrl` accept null. Assigned device edits must remain compatible. |
| Assign/reassign | `version`, `robotId`, `slotKey`, `reason` |
| Unassign/retire | `version`, `reason` (JSON body, including DELETE) |
| Schedule service | `deviceId`, `kind`, `dueDate`, optional `notes` |
| Reschedule/edit service | `version`, optional `dueDate`, optional `notes` |
| Complete service | `version`, `performedAt` (UTC `Z` timestamp, not future), `notes`; optional `nextDueDate` only for calibration and later than performedAt's UTC date |
| Cancel service | `version`, `reason` |

Names are 1–120 characters, serials 1–100, reasons 1–500, notes at most 1,000 (completion notes required/nonempty). Capabilities and specs each contain at most 30 unique entries. Unknown body fields and invalid nulls return 400. Device retirement requires no assignment and no open service. Retired devices cannot be edited, assigned or scheduled for service.

## Development examples

These are synthetic fixtures, not operational measurements. The demo organization is `00000000-0000-4000-8000-000000000001`. R-001 is `10000000-0000-4000-8000-000000000001`; DEV-043 is `60000000-0000-4000-8000-000000000043` with serial `SN-FT-0008`. Other demo device UUIDs use the same prefix and numeric suffix. The seed creates 13 devices (11 assigned, one spare, one retired) and four services. Service UUIDs are generated: obtain them from the list. One initial calibration is 21 days overdue. Dates are relative to first seeding; rerunning preserves edits and observations, so observations naturally become stale.

Setup a local development database and existing database user (see `docs/setup/database-auth.md`). Use Node.js 24. Configure `.env`, then:

```sh
npm ci
npm run db:migrate
# For a NEW local account only: set LOCAL_USER_ID/LOCAL_USER_EMAIL first.
npm run auth:create-user
# Set DEMO_USER_ID to the same existing enabled user ID.
npm run db:seed
PORT=3001 npm run start:dev
```

If testing against a disposable database, set both `DATABASE_URL` and `REGISTRY_DATABASE_URL` to it; runtime prefers the latter. Never point tests at the shared database. `db:seed` verifies the fixed demo organization and inserts only missing fixtures. It preserves existing devices, assignments and schedules. Do not rerun account creation for an existing user.

This copyable flow uses `curl`, `jq`, and `uuidgen`. Replace credential placeholders; use a fresh serial each run. The demo tool flange on R-001 is occupied, so this example assigns the new component to the free tool flange of R-002, then removes it. A 409 means another user already occupied it; choose a free slot from compatibility results.

```sh
API=http://localhost:3001/api/v1
ORG=00000000-0000-4000-8000-000000000001
TOKEN=$(curl -fsS "$API/auth/login" -H 'Content-Type: application/json' \
  -d '{"email":"<existing-email>","password":"<existing-password>"}' | jq -r .token)

curl -fsS "$API/devices/summary" -H "Authorization: Bearer $TOKEN" -H "X-Organization-Id: $ORG"
curl -fsS "$API/devices?serial=SN-FT-0008" -H "Authorization: Bearer $TOKEN" -H "X-Organization-Id: $ORG"

SERIAL="DEV-EXAMPLE-$(uuidgen)"
CREATE_KEY=$(uuidgen)
DEVICE=$(curl -fsS "$API/devices" -H "Authorization: Bearer $TOKEN" \
  -H "X-Organization-Id: $ORG" -H 'Content-Type: application/json' \
  -H "Idempotency-Key: $CREATE_KEY" \
  -d "{\"name\":\"Development sensor\",\"serial\":\"$SERIAL\",\"type\":\"force_torque_sensor\",\"interface\":\"Ethernet\",\"capabilities\":[\"force_torque\"]}")
ID=$(printf '%s' "$DEVICE" | jq -r .id)
VERSION=$(printf '%s' "$DEVICE" | jq -r .version)
ROBOT=10000000-0000-4000-8000-000000000002
curl -fsS "$API/devices/$ID/compatibility?robotId=$ROBOT&slotKey=tool_flange" \
  -H "Authorization: Bearer $TOKEN" -H "X-Organization-Id: $ORG"

ASSIGN_KEY=$(uuidgen)
DEVICE=$(curl -fsS -X PUT "$API/devices/$ID/assignment" \
  -H "Authorization: Bearer $TOKEN" -H "X-Organization-Id: $ORG" \
  -H 'Content-Type: application/json' -H "Idempotency-Key: $ASSIGN_KEY" \
  -d "{\"version\":$VERSION,\"robotId\":\"$ROBOT\",\"slotKey\":\"tool_flange\",\"reason\":\"Development inventory example\"}")

SERVICE_KEY=$(uuidgen)
curl -fsS "$API/device-services" -H "Authorization: Bearer $TOKEN" \
  -H "X-Organization-Id: $ORG" -H 'Content-Type: application/json' \
  -H "Idempotency-Key: $SERVICE_KEY" \
  -d "{\"deviceId\":\"$ID\",\"kind\":\"calibration\",\"dueDate\":\"2027-06-01\",\"notes\":\"Development example\"}"

curl -fsS "$API/devices/$ID/history" -H "Authorization: Bearer $TOKEN" -H "X-Organization-Id: $ORG"
curl -fsS "$API/devices/export?ids=$ID" -H "Authorization: Bearer $TOKEN" \
  -H "X-Organization-Id: $ORG" -o devices.csv

# Service creation changed the device version. Reload before unassignment.
VERSION=$(curl -fsS "$API/devices/$ID" -H "Authorization: Bearer $TOKEN" \
  -H "X-Organization-Id: $ORG" | jq -r .version)
curl -fsS -X DELETE "$API/devices/$ID/assignment" \
  -H "Authorization: Bearer $TOKEN" -H "X-Organization-Id: $ORG" \
  -H 'Content-Type: application/json' -H "Idempotency-Key: $(uuidgen)" \
  -d "{\"version\":$VERSION,\"reason\":\"Development example finished\"}"
```

Expected: created device is initially spare/unknown, assignment occupies one compatible slot, scheduling appears in maintenance and history, CSV contains the selected device, and unassignment frees the slot. The example leaves the new inventory/service records for inspection.

A populated list has `{ "items": [<DeviceResponseDto>], "total": 1, "page": 1, "pageSize": 7 }`; complete valid device examples are embedded in OpenAPI. An empty inventory response is:

```json
{"items":[],"total":0,"page":1,"pageSize":7}
```

## Error and loading states

All errors follow `{statusCode,code,message,requestId}`. Representative actual response shapes:

```json
{"statusCode":409,"code":"CONFLICT","message":"Device changed. Reload and review your changes.","requestId":"80000000-0000-4000-8000-000000000001"}
```

```json
{"statusCode":422,"code":"UNPROCESSABLE_ENTITY","message":"Assignment rejected: RULES_MISSING","requestId":"80000000-0000-4000-8000-000000000001"}
```

```json
{"statusCode":503,"code":"DATABASE_UNAVAILABLE","message":"Database unavailable. Check configuration and retry.","requestId":"80000000-0000-4000-8000-000000000001"}
```

| State | FE handling |
| --- | --- |
| Loading | Show skeletons/pending button state. Keep the last known timestamp visible; do not invent healthy status. |
| Empty | Render empty inventory/service/document states. Empty lists are 200. |
| 400 | Show validation message; unknown fields, invalid UUIDs/dates and missing idempotency keys are rejected. |
| 401 | Session missing/expired/revoked; return to login. |
| 403 | Disable unauthorized controls and show the membership/permission error. Server checks remain authoritative. |
| 404 | Missing/foreign resource; clear selection and refresh list. |
| 409 | Conflict, occupied slot, retired state, open service, stale version or key reuse. Reload, let the user review, then submit with a new key. Database uniqueness may use `DUPLICATE_RECORD`. |
| 413 | Narrow the export filters. |
| 422 | Assignment incompatible/unknown; show compatibility reasons. |
| 503 | Show unavailable/retry; preserve inputs and retry identical writes with their original idempotency key. |
| 500 | Show a generic failure and retain requestId for troubleshooting. |
| Disconnected/stale | Show disconnected and last observation; current health unknown. Calibration warnings remain separate. |
| Missing PDF | Disable document action; do not link to a placeholder PDF. |

No frontend rendering or remote environment was changed by this backend work. FE must add the API proxy routing, generated types, data fetching, loading/error states, and permission-gated controls.

## Verification record

Verified 2026-12-07 on Node.js 24.23.0 with a disposable PostgreSQL database. Lint, TypeScript, schema validation, Prisma generation and production build passed. `npm test`: 42 passed, none skipped. `npm run test:e2e`: 22 passed, none skipped. HTTP bodies and OpenAPI examples were checked against their schemas. Clean/upgrade migrations and non-overwriting demo seed reruns passed.

The final build returned HTTP 200 for the local Swagger UI HTML, JavaScript/CSS assets and raw OpenAPI document. The documented inventory flow was replayed successfully. This is HTTP/contract verification; no frontend or browser-rendering test is claimed. Full evidence and file inventory are in `prompts/04-device-management.md`.

### Local connection repair — 2026-12-07

The frontend `.env` targeted the older remote API while the running local API used the disposable verification database. Added an ignored frontend `.env.local` override, `API_URL=http://localhost:3001`, and restarted the local API using its configured `.env` database. Applied the pending `20261207090000_device_management` migration to that configured database; existing data was retained.

Verified through `http://localhost:3000`: login, `/api/registry/me`, `/api/registry/robots`, `/api/registry/devices`, and `/api/registry/devices/summary` all returned HTTP 200 using the existing development administrator account. No passwords or users were changed. The configured database lacks the fixed DEMO organization/R-001 prerequisites, so the guarded seed refused to insert fixtures; device collections may be empty until records are created. Start the local API with `PORT=3001 npm run start:dev` using its normal `.env`, not `.tmp/device-env.sh` (test-only).
