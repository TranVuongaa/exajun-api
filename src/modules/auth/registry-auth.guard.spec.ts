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
const { verifyToken, getUser } = vi.hoisted(() => ({
  verifyToken: vi.fn(),
  getUser: vi.fn(),
}));
vi.mock('@clerk/backend', () => ({
  verifyToken,
  createClerkClient: () => ({ users: { getUser } }),
}));

describe('Clerk Registry authentication', () => {
  const query = vi.fn();
  const guard = new RegistryAuthGuard({ query } as unknown as DatabaseService);
  const req = { headers: {} } as RegistryRequest;
  const context = {
    switchToHttp: () => ({ getRequest: () => req }),
  } as ExecutionContext;
  beforeEach(() => {
    vi.resetAllMocks();
    vi.stubEnv('CLERK_SECRET_KEY', 'test-only');
    vi.stubEnv('WEB_ORIGIN', 'http://localhost:3000');
    req.headers = { authorization: 'Bearer signed-session' };
    verifyToken.mockResolvedValue({ sub: 'user_test', sid: 'sess_test' });
    getUser.mockResolvedValue({ emailAddresses: [], firstName: 'Test' });
    query.mockResolvedValue([
      {
        orgId: '00000000-0000-4000-8000-000000000001',
        role: 'viewer',
        demo: true,
      },
    ]);
  });
  afterEach(() => vi.unstubAllEnvs());
  it('rejects missing tokens before querying data', async () => {
    req.headers = {};
    await expect(guard.canActivate(context)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    expect(query).not.toHaveBeenCalled();
  });
  it.each(['expired', 'invalid signature'])('rejects %s tokens', async () => {
    verifyToken.mockRejectedValue(new Error('Token rejected'));
    await expect(guard.canActivate(context)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    expect(query).not.toHaveBeenCalled();
  });
  it('rejects pending sessions', async () => {
    verifyToken.mockResolvedValue({
      sub: 'user_test',
      sid: 'sess_test',
      sts: 'pending',
    });
    await expect(guard.canActivate(context)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });
  it('uses verified Clerk identity and database role', async () => {
    await expect(guard.canActivate(context)).resolves.toBe(true);
    expect(verifyToken).toHaveBeenCalledWith(
      'signed-session',
      expect.objectContaining({ authorizedParties: ['http://localhost:3000'] }),
    );
    expect(query).toHaveBeenCalledWith(expect.any(String), ['user_test', null]);
    expect(req.actor).toMatchObject({ userId: 'user_test', role: 'viewer' });
  });
  it('rejects an organization without membership', async () => {
    req.headers['x-organization-id'] = '00000000-0000-4000-8000-000000000002';
    query.mockResolvedValue([]);
    await expect(guard.canActivate(context)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(query).toHaveBeenCalledWith(expect.any(String), [
      'user_test',
      req.headers['x-organization-id'],
    ]);
  });
  it('requires explicit selection with multiple memberships', async () => {
    query.mockResolvedValue([{ orgId: 'a' }, { orgId: 'b' }]);
    await expect(guard.canActivate(context)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });
});
