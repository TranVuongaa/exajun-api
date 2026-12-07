import {
  deviceTypes,
  interfaces,
  healthValues,
  serviceKinds,
  capabilityCodes,
} from './dto/device.dto.js';
import type { OpenAPIObject } from '@nestjs/swagger';
export const deviceExample = {
  id: '60000000-0000-4000-8000-000000000043',
  displayId: 'DEV-043',
  name: 'Force torque sensor',
  serial: 'SN-FT-0008',
  type: 'force_torque_sensor',
  interface: 'Ethernet',
  capabilities: ['force_torque'],
  specs: [{ code: 'weight', label: 'Weight', value: 0.82, unit: 'kg' }],
  firmware: 'v2.1.0',
  imageUrl: null,
  lifecycle: 'active',
  health: 'unknown',
  observedHealth: 'warning',
  connectivity: 'disconnected',
  stale: true,
  lastSeenAt: '2026-12-07T08:00:00.000Z',
  assignment: {
    robotId: '10000000-0000-4000-8000-000000000001',
    robotDisplayId: 'R-001',
    slotKey: 'tool_flange',
    slotLabel: 'Tool flange',
    assignedAt: '2026-12-01T00:00:00.000Z',
  },
  calibrationDue: '2026-11-16',
  daysUntilDue: -21,
  overdueDays: 21,
  version: 1,
  createdAt: '2026-12-01T00:00:00.000Z',
  updatedAt: '2026-12-01T00:00:00.000Z',
  asOf: '2026-12-07T09:00:00.000Z',
  demo: true,
};
const serviceExample = {
  id: '70000000-0000-4000-8000-000000000043',
  deviceId: deviceExample.id,
  deviceDisplayId: 'DEV-043',
  deviceName: deviceExample.name,
  kind: 'calibration',
  dueDate: '2026-11-16',
  status: 'scheduled',
  dueState: 'overdue',
  daysUntilDue: -21,
  overdueDays: 21,
  performedAt: null,
  completedAt: null,
  cancelledAt: null,
  notes: 'Development example: calibration',
  reason: null,
  actorId: 'user_demo',
  version: 1,
  createdAt: deviceExample.createdAt,
  updatedAt: deviceExample.updatedAt,
  asOf: deviceExample.asOf,
  demo: true,
};
export function deviceOpenApi(document: OpenAPIObject): OpenAPIObject {
  for (const [path, item] of Object.entries(document.paths))
    for (const method of ['get', 'post', 'patch', 'put', 'delete'] as const) {
      const op = item[method];
      if (!op?.tags?.includes('Device Management')) continue;
      op.description =
        (op.description ?? '') +
        ' Dates are UTC; missing telemetry is unknown, stale after 60 seconds. Use UUIDs from actual fixture responses, not display IDs. Examples are synthetic development data. Mutations record inventory only. For writes use a new Idempotency-Key per operation and the latest version; replay the same payload/key for retries. History is newest first; services are due-date/ID ascending; topology is slot-key ascending. See docs/api/device-management.md for a copyable flow.';
      const body = op.requestBody;
      if (body && !('$ref' in body)) {
        const media = body.content['application/json'];
        if (media) {
          let value: unknown = {
            version: 1,
            reason: 'Development example: inventory update',
          };
          if (path === '/api/v1/devices')
            value = {
              name: 'Force torque sensor',
              serial: 'DEV-EXAMPLE-NEW',
              type: 'force_torque_sensor',
              interface: 'Ethernet',
              capabilities: ['force_torque'],
              specs: deviceExample.specs,
            };
          else if (path.endsWith('/assignment') && method === 'put')
            value = {
              version: 1,
              robotId: deviceExample.assignment.robotId,
              slotKey: 'tool_flange',
              reason: 'Development example: assign after freeing slot',
            };
          else if (path === '/api/v1/device-services')
            value = {
              deviceId: deviceExample.id,
              kind: 'calibration',
              dueDate: '2026-12-20',
              notes: 'Development example service',
            };
          else if (path.endsWith('/complete'))
            value = {
              version: 1,
              performedAt: '2026-12-07T08:00:00.000Z',
              notes: 'Development example: technician recorded completion',
              nextDueDate: '2027-12-07',
            };
          else if (method === 'patch')
            value = path.includes('device-services')
              ? {
                  version: 1,
                  dueDate: '2026-12-20',
                  notes: 'Development example: reschedule',
                }
              : { version: 1, name: 'Tool flange force sensor' };
          media.example = value;
        }
      }
      for (const [status, res] of Object.entries(op.responses)) {
        if (!res || '$ref' in res) continue;
        const media = res.content?.['application/json'];
        if (!media) continue;
        if (Number(status) >= 400) {
          const codes: Record<string, string> = {
            '400': 'VALIDATION_ERROR',
            '401': 'UNAUTHORIZED',
            '403': 'FORBIDDEN',
            '404': 'NOT_FOUND',
            '409': 'CONFLICT',
            '413': 'FILE_TOO_LARGE',
            '422': 'UNPROCESSABLE_ENTITY',
            '503': 'UNAVAILABLE',
            '500': 'INTERNAL_ERROR',
          };
          media.example = {
            statusCode: Number(status),
            code: codes[status],
            message: (
              {
                '400': 'Check required fields and values.',
                '401': 'Session required.',
                '403': 'Insufficient permission.',
                '404': 'Device not found.',
                '409': 'Device changed. Reload and review your changes.',
                '413': 'Export exceeds 10000 rows; narrow filters.',
                '422': 'Assignment rejected: RULES_MISSING',
                '503': 'Database unavailable. Check configuration and retry.',
                '500': 'An unexpected error occurred.',
              } as Record<string, string>
            )[status],
            requestId: '80000000-0000-4000-8000-000000000001',
          };
          continue;
        }
        let value: unknown;
        const page = (entry: unknown, pageSize = 20) => ({
          items: [entry],
          total: 1,
          page: 1,
          pageSize,
        });
        if (path.includes('device-services'))
          value =
            method === 'get'
              ? page(serviceExample)
              : {
                  ...serviceExample,
                  status: path.endsWith('/complete')
                    ? 'completed'
                    : path.endsWith('/cancel')
                      ? 'cancelled'
                      : 'scheduled',
                };
        else if (path.endsWith('/summary'))
          value = {
            total: 13,
            assigned: 11,
            spare: 1,
            retired: 1,
            serviceDue: 1,
            asOf: deviceExample.asOf,
            demo: true,
          };
        else if (path.endsWith('/history'))
          value = page({
            id: '80000000-0000-4000-8000-000000000043',
            resourceType: 'device',
            resourceId: deviceExample.id,
            actorId: 'user_demo',
            action: 'device.assigned',
            message: 'Development example assignment',
            safeChanges: {
              deviceId: deviceExample.id,
              robotId: deviceExample.assignment.robotId,
              slotKey: 'tool_flange',
            },
            requestId: '80000000-0000-4000-8000-000000000001',
            occurredAt: deviceExample.updatedAt,
            demo: true,
          });
        else if (path.endsWith('/certificates'))
          value = page({
            id: '90000000-0000-4000-8000-000000000043',
            kind: 'calibration',
            title: 'Development example certificate metadata (no PDF)',
            url: null,
            issuedOn: '2026-12-01',
            expiresOn: null,
            demo: true,
          });
        else if (path.endsWith('/topology'))
          value = page({
            slotKey: 'tool_flange',
            label: 'Tool flange',
            parentSlotKey: 'controller',
            device: deviceExample,
          });
        else if (path.endsWith('/compatibility'))
          value = page({
            slotKey: 'tool_flange',
            status: 'compatible',
            reasons: [],
            occupiedByDeviceId: deviceExample.id,
          });
        else if (path.endsWith('/catalogs'))
          value = {
            types: deviceTypes,
            interfaces,
            health: healthValues,
            lifecycle: ['active', 'retired'],
            serviceKinds,
            capabilityCodes,
            specificationExamples: deviceExample.specs,
          };
        else
          value =
            method === 'get' && path === '/api/v1/devices'
              ? page(deviceExample, 7)
              : deviceExample;
        if (
          (path === '/api/v1/devices' && method === 'post') ||
          (path.endsWith('/assignment') && method === 'delete')
        )
          value = { ...deviceExample, assignment: null };
        if (path.endsWith('/retire'))
          value = {
            ...deviceExample,
            lifecycle: 'retired',
            assignment: null,
            calibrationDue: null,
            daysUntilDue: null,
            overdueDays: null,
          };
        if (path.includes('device-services') && method !== 'get') {
          const s = value as typeof serviceExample;
          if (s.status === 'completed' || s.status === 'cancelled')
            value = {
              ...s,
              dueState: null,
              daysUntilDue: null,
              overdueDays: null,
              ...(s.status === 'completed'
                ? {
                    performedAt: deviceExample.asOf,
                    completedAt: deviceExample.asOf,
                  }
                : {
                    cancelledAt: deviceExample.asOf,
                    reason: 'Development example: cancelled',
                  }),
            };
        }
        media.example = undefined;
        media.examples = {
          development: { summary: 'Synthetic development example', value },
        };
        if (value && typeof value === 'object' && 'items' in value)
          media.examples.empty = {
            summary: 'No matching records',
            value: { ...value, items: [], total: 0 },
          };
      }
    }
  return document;
}
