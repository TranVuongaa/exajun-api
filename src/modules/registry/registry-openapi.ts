import { deviceOpenApi } from '../device-management/device-openapi.js';
import type {
  OpenAPIObject,
  ReferenceObject,
  SchemaObject,
} from '@nestjs/swagger';

const ids: Record<string, string> = {
  id: '10000000-0000-4000-8000-000000000001',
  robotId: '10000000-0000-4000-8000-000000000001',
  orgId: '00000000-0000-4000-8000-000000000001',
  modelId: '20000000-0000-4000-8000-000000000001',
  ownerId: '30000000-0000-4000-8000-000000000001',
  siteId: '40000000-0000-4000-8000-000000000001',
  groupId: '50000000-0000-4000-8000-000000000001',
};
/** Synthetic, development-only examples generated from the actual declared schemas. */
export function registryOpenApi(document: OpenAPIObject): OpenAPIObject {
  const schemas = document.components?.schemas ?? {};
  const sample = (
    input: SchemaObject | ReferenceObject,
    name = '',
    depth = 0,
  ): unknown => {
    if (depth > 12) return null;
    if ('$ref' in input)
      return sample(
        schemas[input.$ref.split('/').pop()!] ?? {},
        name,
        depth + 1,
      );
    if (input.example !== undefined) return input.example;
    if (input.default !== undefined) return input.default;
    if (input.allOf)
      return Object.assign(
        {},
        ...input.allOf.map((item) => sample(item, name, depth + 1)),
      );
    if (input.enum) return input.enum[0];
    if (input.type === 'array')
      return input.items ? [sample(input.items, name, depth + 1)] : [];
    if (input.type === 'object' || input.properties)
      return Object.fromEntries(
        Object.entries(input.properties ?? {}).map(([key, value]) => [
          key,
          sample(value, key, depth + 1),
        ]),
      );
    if (input.nullable) return null;
    if (input.type === 'boolean') return name === 'demo';
    if (input.type === 'integer' || input.type === 'number')
      return input.minimum ?? (name === 'pageSize' ? 6 : 1);
    if (input.format === 'date-time') return '2026-12-04T00:00:00.000Z';
    if (input.format === 'uuid') return ids[name] ?? ids.id;
    if (name === 'email') return 'demo@example.com';
    if (name === 'userId' || name === 'actorId' || name === 'requestedBy')
      return 'user_demo';
    if (name === 'fingerprint') return 'A'.repeat(64);
    if (name === 'tags') return 'Assembly';
    if (name === 'evidenceReference') return 'DEMO-inspection-001';
    if (name === 'reason') return 'DEMO review requested';
    return 'DEMO example';
  };
  for (const [path, item] of Object.entries(document.paths)) {
    if (!path.startsWith('/api/v1')) continue;
    for (const method of ['get', 'post', 'patch', 'put', 'delete'] as const) {
      const operation = item[method];
      if (!operation) continue;
      operation.description =
        (operation.description ?? '') +
        ' Development examples are synthetic. Seed catalogs with npm run db:seed. Use a database session token from POST /api/v1/auth/login; copy resource IDs and versions from current list/detail responses. Send a fresh Idempotency-Key for each new operation and reuse it only for a retry.';
      const body = operation.requestBody;
      if (body && !('$ref' in body)) {
        const media = body.content['application/json'];
        if (media?.schema && media.example === undefined && !media.examples)
          media.example = sample(media.schema);
      }
      for (const [status, response] of Object.entries(operation.responses)) {
        if (!response || '$ref' in response) continue;
        const media = response.content?.['application/json'];
        if (!media?.schema || media.example !== undefined || media.examples)
          continue;
        if (Number(status) >= 400) {
          const error: Record<string, [string, string]> = {
            '400': ['VALIDATION_ERROR', 'Check required fields and values.'],
            '401': ['UNAUTHORIZED', 'A database session token is required.'],
            '403': [
              'FORBIDDEN',
              'This operation requires administrator permission.',
            ],
            '404': ['NOT_FOUND', 'Robot not found.'],
            '409': [
              'CONFLICT',
              'This robot changed. Reload and review your changes.',
            ],
            '413': ['FILE_TOO_LARGE', 'CSV exceeds 2 MB.'],
            '422': [
              'UNPROCESSABLE_ENTITY',
              'Fix all preview errors before importing.',
            ],
            '503': [
              'UNAVAILABLE',
              'Database unavailable. Check configuration and retry.',
            ],
          };
          const [code, message] = error[status] ?? [
            'HTTP_ERROR',
            'Request failed.',
          ];
          media.example = {
            statusCode: Number(status),
            code,
            message,
            requestId: 'dev-request-001',
          };
        } else {
          const value = sample(media.schema);
          media.examples = {
            development: { summary: 'DEMO development response', value },
          };
          if (value && typeof value === 'object' && 'items' in value) {
            media.examples.empty = {
              summary: 'No matching records',
              value: { ...value, items: [], total: 0, page: 1, pageSize: 6 },
            };
          }
        }
      }
    }
  }
  return deviceOpenApi(document);
}
