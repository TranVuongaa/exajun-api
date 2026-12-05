import {
  type ExecutionContext,
  UnauthorizedException,
  ForbiddenException,
} from '@nestjs/common';
import {
  RegistryAuthGuard,
  type RegistryRequest,
} from './registry-auth.guard.js';
import { DatabaseService } from '../database/database.service.js';
import { LocalAuthService } from './local-auth.service.js';
describe('Database Registry authorization', () => {
  const query = vi.fn(),
    authenticate = vi.fn();
  const guard = new RegistryAuthGuard(
    { query } as unknown as DatabaseService,
    { authenticate } as unknown as LocalAuthService,
  );
  const req = { headers: {}, path: '/api/v1/robots' } as RegistryRequest;
  const context = {
    switchToHttp: () => ({ getRequest: () => req }),
  } as ExecutionContext;
  beforeEach(() => {
    vi.resetAllMocks();
    req.headers = { authorization: 'Bearer session' };
    authenticate.mockResolvedValue({
      id: 'local-user',
      email: 'demo@example.com',
      name: 'Demo',
    });
    query.mockResolvedValue([
      {
        orgId: '00000000-0000-4000-8000-000000000001',
        role: 'viewer',
        demo: true,
      },
    ]);
  });
  it('does not query memberships for rejected sessions', async () => {
    authenticate.mockRejectedValue(new UnauthorizedException());
    await expect(guard.canActivate(context)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    expect(query).not.toHaveBeenCalled();
  });
  it('uses database identity and membership role', async () => {
    await expect(guard.canActivate(context)).resolves.toBe(true);
    expect(req.actor).toMatchObject({
      userId: 'local-user',
      role: 'viewer',
      email: 'demo@example.com',
    });
    expect(query).toHaveBeenCalledWith(expect.any(String), [
      'local-user',
      null,
    ]);
  });
  it('rejects a foreign organization', async () => {
    req.headers['x-organization-id'] = '00000000-0000-4000-8000-000000000002';
    query.mockResolvedValue([]);
    await expect(guard.canActivate(context)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });
  it('rejects malformed organization headers', async () => {
    req.headers['x-organization-id'] = 'invalid';
    await expect(guard.canActivate(context)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(query).not.toHaveBeenCalled();
  });
  it('requires organization selection with multiple memberships', async () => {
    query.mockResolvedValue([{ orgId: 'a' }, { orgId: 'b' }]);
    await expect(guard.canActivate(context)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });
});
