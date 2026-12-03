import type { ArgumentsHost } from '@nestjs/common';
import { RegistryErrorFilter } from './registry-error.filter.js';

describe('Prisma error HTTP contract', () => {
  it.each([
    ['23505', 409, 'DUPLICATE_RECORD'],
    ['23503', 400, 'INVALID_REFERENCE'],
    ['23514', 400, 'INVALID_REFERENCE'],
  ])(
    'maps PostgreSQL %s without leaking SQL',
    (originalCode, expectedStatus, code) => {
      const json = vi.fn();
      const status = vi.fn(() => ({ json }));
      new RegistryErrorFilter().catch(
        {
          code: 'P2010',
          meta: {
            driverAdapterError: {
              cause: { originalCode, originalMessage: 'private SQL' },
            },
          },
        },
        {
          switchToHttp: () => ({ getResponse: () => ({ status }) }),
        } as unknown as ArgumentsHost,
      );
      expect(status).toHaveBeenCalledWith(expectedStatus);
      expect(json).toHaveBeenCalledWith(expect.objectContaining({ code }));
      expect(JSON.stringify(json.mock.calls)).not.toContain('private SQL');
    },
  );
});
