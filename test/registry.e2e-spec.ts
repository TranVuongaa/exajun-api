import { randomUUID } from 'node:crypto';
import { Test } from '@nestjs/testing';
import { ValidationPipe, type INestApplication } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import request from 'supertest';
// Exercise compiled decorators and metadata exactly as the production build does.
import { registryOpenApi } from '../dist/modules/registry/registry-openapi.js';
import { AppModule } from '../dist/app.module.js';
import { DatabaseService } from '../dist/modules/database/database.service.js';
import { RegistryErrorFilter } from '../dist/modules/registry/registry-error.filter.js';

vi.mock('@clerk/backend', () => ({
  verifyToken: vi.fn(async (token: string) => {
    if (!['admin', 'viewer', 'unassigned'].includes(token))
      throw new Error('invalid');
    return { sub: `user_http_${token}`, sid: 'sess_test' };
  }),
  createClerkClient: () => ({
    users: {
      getUser: async () => ({
        firstName: 'HTTP',
        lastName: 'Test',
        emailAddresses: [],
        primaryEmailAddressId: null,
      }),
    },
  }),
}));

describe.skipIf(!process.env.TEST_DATABASE_URL)(
  'Registry HTTP contract (test Clerk verifier)',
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
      vi.stubEnv('CLERK_SECRET_KEY', 'test-only');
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
        .addBearerAuth({ type: 'http', scheme: 'bearer' }, 'clerk')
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
        .auth('unassigned', { type: 'bearer' })
        .expect(403);
      await api()
        .get('/api/v1/robots')
        .auth('admin', { type: 'bearer' })
        .set('X-Organization-Id', otherOrg)
        .expect(403);
    });
    it('validates fields, bounds, UUIDs, and permissions before creating anything', async () => {
      await api()
        .post('/api/v1/robots')
        .auth('admin', { type: 'bearer' })
        .set('Idempotency-Key', randomUUID())
        .send({ ...robotBody, role: 'administrator' })
        .expect(400);
      await api()
        .get('/api/v1/robots?pageSize=101')
        .auth('admin', { type: 'bearer' })
        .expect(400);
      await api()
        .get('/api/v1/robots/not-a-uuid')
        .auth('admin', { type: 'bearer' })
        .expect(400);
      await api()
        .post('/api/v1/robots')
        .auth('viewer', { type: 'bearer' })
        .set('Idempotency-Key', randomUUID())
        .send(robotBody)
        .expect(403);
      await api()
        .post('/api/v1/robots')
        .auth('admin', { type: 'bearer' })
        .send(robotBody)
        .expect(400);
    });
    it('returns documented create/list/conflict/export shapes over HTTP', async () => {
      const created = await api()
        .post('/api/v1/robots')
        .auth('admin', { type: 'bearer' })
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
        .auth('viewer', { type: 'bearer' })
        .expect(200);
      expect(list.body).toMatchObject({
        total: 1,
        page: 1,
        pageSize: 6,
        items: [{ id: robotId }],
      });
      const empty = await api()
        .get('/api/v1/robots?page=2')
        .auth('viewer', { type: 'bearer' })
        .expect(200);
      expect(empty.body.items).toEqual([]);
      const conflict = await api()
        .patch(`/api/v1/robots/${robotId}`)
        .auth('admin', { type: 'bearer' })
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
        .auth('viewer', { type: 'bearer' })
        .expect(200)
        .expect('Content-Type', /text\/csv/)
        .expect('Content-Disposition', /attachment/);
    });
    it('publishes memberships, permissions and request review response contracts', async () => {
      const me = await api()
        .get('/api/v1/me')
        .auth('admin', { type: 'bearer' })
        .expect(200);
      expect(me.body.activeMembership).toMatchObject({
        orgId,
        role: 'administrator',
      });
      expect(me.body.permissions).toContain('manageCertificates');
      const requests = await api()
        .get('/api/v1/registration-requests')
        .auth('admin', { type: 'bearer' })
        .expect(200);
      const pending = requests.body.items.find(
        (item: { robotId: string }) => item.robotId === robotId,
      );
      const review = await api()
        .post(`/api/v1/registration-requests/${pending.id}/approve`)
        .auth('admin', { type: 'bearer' })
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
        .auth('admin', { type: 'bearer' })
        .expect(200);
      expect(detail.body.registrationRequest.status).toBe('approved');
      expect(detail.body.verifiedAt).toBeNull();
    });

    it('uses multipart CSV limits and rejects invalid notification bodies', async () => {
      await api()
        .post('/api/v1/robot-imports/preview')
        .auth('admin', { type: 'bearer' })
        .attach('file', Buffer.alloc(2 * 1024 * 1024 + 1), 'large.csv')
        .expect(413);
      await api()
        .patch(`/api/v1/notifications/${randomUUID()}`)
        .auth('admin', { type: 'bearer' })
        .send({ read: false })
        .expect(400);
    });
    it('serves Swagger and schemas matching Clerk IDs and CSV errors', async () => {
      await api().get('/docs/').expect(200).expect('Content-Type', /html/);
      const response = await api().get('/docs-json').expect(200);
      const spec = response.body;
      expect(Object.keys(spec.paths)).toHaveLength(27);
      expect(
        spec.components.schemas.MeDto.properties.userId.format,
      ).toBeUndefined();
      expect(
        spec.components.schemas.PreviewErrorDto.properties.column,
      ).toBeDefined();
      for (const [path, operations] of Object.entries(spec.paths)) {
        if (!path.startsWith('/api/v1')) continue;
        for (const operation of Object.values(
          operations as Record<
            string,
            { security: unknown; responses: Record<string, unknown> }
          >,
        )) {
          expect(operation.security).toEqual([{ clerk: [] }]);
          expect(operation.responses['401']).toBeDefined();
          expect(operation.responses['403']).toBeDefined();
        }
      }
    });
  },
);
