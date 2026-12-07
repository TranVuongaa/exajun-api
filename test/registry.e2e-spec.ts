import { randomBytes, randomUUID } from 'node:crypto';
import { Test } from '@nestjs/testing';
import { ValidationPipe, type INestApplication } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import request from 'supertest';
// Exercise compiled decorators and metadata exactly as the production build does.
import { registryOpenApi } from '../dist/modules/registry/registry-openapi.js';
import { AppModule } from '../dist/app.module.js';
import { DatabaseService } from '../dist/modules/database/database.service.js';
import { RegistryErrorFilter } from '../dist/modules/registry/registry-error.filter.js';

import { hashPassword, digest } from '../dist/modules/auth/password.js';
const tokens = {
  admin: randomBytes(32).toString('base64url'),
  viewer: randomBytes(32).toString('base64url'),
  unassigned: randomBytes(32).toString('base64url'),
};
describe.skipIf(!process.env.TEST_DATABASE_URL)(
  'Registry HTTP contract (real database sessions)',
  () => {
    let app: INestApplication;
    let db: DatabaseService;
    const orgId = randomUUID(),
      otherOrg = randomUUID(),
      modelId = randomUUID(),
      ownerId = randomUUID();
    const robotBody = {
      name: 'HTTP robot',
      serial: randomUUID().toUpperCase(),
      modelId,
      ownerId,
    };
    let robotId: string;
    beforeAll(async () => {
      vi.stubEnv('DATABASE_URL', process.env.TEST_DATABASE_URL!);
      vi.stubEnv('REGISTRY_DEMO', 'false');
      const module = await Test.createTestingModule({
        imports: [AppModule],
      }).compile();
      app = module.createNestApplication();
      app.useGlobalPipes(
        new ValidationPipe({
          transform: true,
          whitelist: true,
          forbidNonWhitelisted: true,
        }),
      );
      app.useGlobalFilters(new RegistryErrorFilter());
      db = module.get(DatabaseService);
      const passwordHash = await hashPassword('HTTP-test-password-123');
      for (const [role, token] of Object.entries(tokens)) {
        await db.query(
          'INSERT INTO registry.users(id,email,name,password_hash) VALUES($1,$2,$3,$4) ON CONFLICT(id) DO UPDATE SET password_hash=EXCLUDED.password_hash,disabled=false',
          [`user_http_${role}`, `${role}@http.test`, 'HTTP Test', passwordHash],
        );
        await db.query(
          "INSERT INTO registry.sessions(token_hash,user_id,password_hash_at_issue,expires_at) VALUES($1,$2,$3,now()+interval '1 hour')",
          [digest(token), `user_http_${role}`, passwordHash],
        );
      }

      await db.query(
        'INSERT INTO registry.organizations(id,name) VALUES($1,$3),($2,$3)',
        [orgId, otherOrg, 'HTTP test'],
      );
      await db.query(
        "INSERT INTO registry.memberships(org_id,user_id,role) VALUES($1,'user_http_admin','administrator'),($1,'user_http_viewer','viewer')",
        [orgId],
      );
      await db.query(
        "INSERT INTO registry.robot_models(id,org_id,name,type) VALUES($1,$2,'AX6','Arm')",
        [modelId, orgId],
      );
      await db.query(
        "INSERT INTO registry.owners(id,org_id,name) VALUES($1,$2,'Owner')",
        [ownerId, orgId],
      );
      const config = new DocumentBuilder()
        .addBearerAuth({ type: 'http', scheme: 'bearer' }, 'session')
        .build();
      SwaggerModule.setup(
        'docs',
        app,
        registryOpenApi(SwaggerModule.createDocument(app, config)),
        { jsonDocumentUrl: 'docs-json' },
      );
      await app.init();
    });
    afterAll(async () => {
      await app?.close();
      vi.unstubAllEnvs();
    });
    const api = () =>
      request.agent(app.getHttpServer()).set('X-Organization-Id', orgId);
    it('rejects missing/invalid sessions, unassigned users and foreign organizations', async () => {
      await api().get('/api/v1/robots').expect(401);
      await api()
        .get('/api/v1/robots')
        .auth('invalid', { type: 'bearer' })
        .expect(401);
      await api()
        .get('/api/v1/robots')
        .auth(tokens.unassigned, { type: 'bearer' })
        .expect(403);
      await api()
        .get('/api/v1/robots')
        .auth(tokens.admin, { type: 'bearer' })
        .set('X-Organization-Id', otherOrg)
        .expect(403);
    });
    it('validates fields, bounds, UUIDs, and permissions before creating anything', async () => {
      await api()
        .post('/api/v1/robots')
        .auth(tokens.admin, { type: 'bearer' })
        .set('Idempotency-Key', randomUUID())
        .send({ ...robotBody, role: 'administrator' })
        .expect(400);
      await api()
        .get('/api/v1/robots?pageSize=101')
        .auth(tokens.admin, { type: 'bearer' })
        .expect(400);
      await api()
        .get('/api/v1/robots/not-a-uuid')
        .auth(tokens.admin, { type: 'bearer' })
        .expect(400);
      await api()
        .post('/api/v1/robots')
        .auth(tokens.viewer, { type: 'bearer' })
        .set('Idempotency-Key', randomUUID())
        .send(robotBody)
        .expect(403);
      await api()
        .post('/api/v1/robots')
        .auth(tokens.admin, { type: 'bearer' })
        .send(robotBody)
        .expect(400);
    });
    it('returns documented create/list/conflict/export shapes over HTTP', async () => {
      const created = await api()
        .post('/api/v1/robots')
        .auth(tokens.admin, { type: 'bearer' })
        .set('Idempotency-Key', randomUUID())
        .send(robotBody)
        .expect(201);
      robotId = created.body.id;
      expect(created.body).toMatchObject({
        name: robotBody.name,
        connectivity: 'unknown',
        lifecycle: 'pending',
        version: 1,
        site: null,
      });
      expect(new Date(created.body.createdAt).toISOString()).toBe(
        created.body.createdAt,
      );
      const list = await api()
        .get('/api/v1/robots')
        .auth(tokens.viewer, { type: 'bearer' })
        .expect(200);
      expect(list.body).toMatchObject({
        total: 1,
        page: 1,
        pageSize: 6,
        items: [{ id: robotId }],
      });
      const empty = await api()
        .get('/api/v1/robots?page=2')
        .auth(tokens.viewer, { type: 'bearer' })
        .expect(200);
      expect(empty.body.items).toEqual([]);
      const conflict = await api()
        .patch(`/api/v1/robots/${robotId}`)
        .auth(tokens.admin, { type: 'bearer' })
        .send({ version: 99, name: 'Changed' })
        .expect(409);
      expect(conflict.body).toMatchObject({
        statusCode: 409,
        code: 'CONFLICT',
        requestId: expect.any(String),
      });
      expect(conflict.body).not.toHaveProperty('stack');
      await api()
        .get('/api/v1/robots/export')
        .auth(tokens.viewer, { type: 'bearer' })
        .expect(200)
        .expect('Content-Type', /text\/csv/)
        .expect('Content-Disposition', /attachment/);
    });
    it('publishes memberships, permissions and request review response contracts', async () => {
      const me = await api()
        .get('/api/v1/me')
        .auth(tokens.admin, { type: 'bearer' })
        .expect(200);
      expect(me.body.activeMembership).toMatchObject({
        orgId,
        role: 'administrator',
      });
      expect(me.body.permissions).toContain('manageCertificates');
      const requests = await api()
        .get('/api/v1/registration-requests')
        .auth(tokens.admin, { type: 'bearer' })
        .expect(200);
      const pending = requests.body.items.find(
        (item: { robotId: string }) => item.robotId === robotId,
      );
      const review = await api()
        .post(`/api/v1/registration-requests/${pending.id}/approve`)
        .auth(tokens.admin, { type: 'bearer' })
        .set('Idempotency-Key', randomUUID())
        .send({ version: pending.version })
        .expect(200);
      expect(review.body).toMatchObject({
        id: pending.id,
        robotId,
        status: 'approved',
        decidedBy: 'user_http_admin',
      });
      const detail = await api()
        .get(`/api/v1/robots/${robotId}`)
        .auth(tokens.admin, { type: 'bearer' })
        .expect(200);
      expect(detail.body.registrationRequest.status).toBe('approved');
      expect(detail.body.verifiedAt).toBeNull();
    });

    it('uses multipart CSV limits and rejects invalid notification bodies', async () => {
      await api()
        .post('/api/v1/robot-imports/preview')
        .auth(tokens.admin, { type: 'bearer' })
        .attach('file', Buffer.alloc(2 * 1024 * 1024 + 1), 'large.csv')
        .expect(413);
      await api()
        .patch(`/api/v1/notifications/${randomUUID()}`)
        .auth(tokens.admin, { type: 'bearer' })
        .send({ read: false })
        .expect(400);
    });
    it('logs in with database credentials, revokes sessions and rejects expired or disabled accounts', async () => {
      await api()
        .post('/api/v1/auth/login')
        .send({ email: 'admin@http.test', password: 'wrong' })
        .expect(401);
      const login = await api()
        .post('/api/v1/auth/login')
        .send({
          email: ' ADMIN@HTTP.TEST ',
          password: 'HTTP-test-password-123',
        })
        .expect(200);
      expect(login.body.token).toHaveLength(43);
      expect(login.body.user).toEqual({
        id: 'user_http_admin',
        email: 'admin@http.test',
        name: 'HTTP Test',
      });
      const token = login.body.token;
      await api()
        .get('/api/v1/auth/session')
        .auth(token, { type: 'bearer' })
        .expect(200);
      await api()
        .post('/api/v1/auth/logout')
        .auth(token, { type: 'bearer' })
        .expect(204);
      await api()
        .get('/api/v1/robots')
        .auth(token, { type: 'bearer' })
        .expect(401);
      const expired = await api()
        .post('/api/v1/auth/login')
        .send({ email: 'admin@http.test', password: 'HTTP-test-password-123' })
        .expect(200);
      await db.query(
        "UPDATE registry.sessions SET expires_at=now()-interval '1 second' WHERE token_hash=$1",
        [digest(expired.body.token)],
      );
      await api()
        .get('/api/v1/robots')
        .auth(expired.body.token, { type: 'bearer' })
        .expect(401);
      await db.query(
        "UPDATE registry.users SET disabled=true WHERE id='user_http_unassigned'",
      );
      await api()
        .get('/api/v1/auth/session')
        .auth(tokens.unassigned, { type: 'bearer' })
        .expect(401);
      await api()
        .post('/api/v1/auth/login')
        .send({
          email: 'unassigned@http.test',
          password: 'HTTP-test-password-123',
        })
        .expect(401);
      const email = `${randomUUID()}@throttle.test`;
      for (let i = 0; i < 10; i++)
        await api()
          .post('/api/v1/auth/login')
          .send({ email, password: 'wrong' })
          .expect(401);
      await api()
        .post('/api/v1/auth/login')
        .send({ email, password: 'wrong' })
        .expect(429);
    });
    it('serves Swagger and schemas matching database user IDs and CSV errors', async () => {
      await api().get('/docs/').expect(200).expect('Content-Type', /html/);
      const response = await api().get('/docs-json').expect(200);
      const spec = response.body;
      expect(
        Object.entries(spec.paths).filter(
          ([, path]) =>
            !Object.values(path as Record<string, { tags?: string[] }>).some(
              (operation) => operation.tags?.includes('Device Management'),
            ),
        ),
      ).toHaveLength(30);
      expect(
        spec.components.schemas.MeDto.properties.userId.format,
      ).toBeUndefined();
      expect(
        spec.components.schemas.PreviewErrorDto.properties.column,
      ).toBeDefined();
      for (const [path, operations] of Object.entries(spec.paths)) {
        if (!path.startsWith('/api/v1') || path.startsWith('/api/v1/auth'))
          continue;
        for (const operation of Object.values(
          operations as Record<
            string,
            { security: unknown; responses: Record<string, unknown> }
          >,
        )) {
          expect(operation.security).toEqual([{ session: [] }]);
          expect(operation.responses['401']).toBeDefined();
          expect(operation.responses['403']).toBeDefined();
        }
      }
    });
  },
);
