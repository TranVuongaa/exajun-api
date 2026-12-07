import { Ajv } from 'ajv';
import { createRequire } from 'node:module';
import type { FormatsPlugin } from 'ajv-formats';
import { randomBytes, randomUUID } from 'node:crypto';
import { Test } from '@nestjs/testing';
import { ValidationPipe, type INestApplication } from '@nestjs/common';
import {
  DocumentBuilder,
  SwaggerModule,
  type OpenAPIObject,
} from '@nestjs/swagger';
import request from 'supertest';
import { AppModule } from '../dist/app.module.js';
import { DatabaseService } from '../dist/modules/database/database.service.js';
import { RegistryErrorFilter } from '../dist/modules/registry/registry-error.filter.js';
import { registryOpenApi } from '../dist/modules/registry/registry-openapi.js';
import { hashPassword, digest } from '../dist/modules/auth/password.js';
import type {
  DeviceResponseDto,
  DeviceServiceDto,
} from '../src/modules/device-management/dto/device-response.dto.js';

describe.skipIf(!process.env.TEST_DATABASE_URL)(
  'Device Management HTTP with real PostgreSQL sessions',
  () => {
    let app: INestApplication, db: DatabaseService, document: OpenAPIObject;
    const org = randomUUID(),
      otherOrg = randomUUID(),
      model = randomUUID(),
      owner = randomUUID(),
      robot = randomUUID(),
      emptyRobot = randomUUID(),
      emptyModel = randomUUID();
    const tokens = {
      administrator: randomBytes(32).toString('base64url'),
      operator: randomBytes(32).toString('base64url'),
      viewer: randomBytes(32).toString('base64url'),
    };
    let device: DeviceResponseDto, service: DeviceServiceDto;
    const base = '/api/v1';
    const observed: {
      url: string;
      method: string;
      status: number;
      body: unknown;
    }[] = [];
    beforeAll(async () => {
      vi.stubEnv('DATABASE_URL', process.env.TEST_DATABASE_URL!);
      vi.stubEnv('REGISTRY_DATABASE_URL', process.env.TEST_DATABASE_URL!);
      vi.stubEnv('REGISTRY_DEMO', 'false');
      const mod = await Test.createTestingModule({
        imports: [AppModule],
      }).compile();
      app = mod.createNestApplication();
      app.useGlobalPipes(
        new ValidationPipe({
          transform: true,
          whitelist: true,
          forbidNonWhitelisted: true,
        }),
      );
      app.useGlobalFilters(new RegistryErrorFilter());
      db = mod.get(DatabaseService);
      await db.query(
        "INSERT INTO registry.organizations(id,name) VALUES($1,'Device HTTP'),($2,'Other device org')",
        [org, otherOrg],
      );
      const hash = await hashPassword('device-http-test-password-123');
      for (const [role, token] of Object.entries(tokens)) {
        const id = randomUUID();
        await db.query(
          "INSERT INTO registry.users(id,email,name,password_hash) VALUES($1,$2,'Device tester',$3)",
          [id, id + '@device.test', hash],
        );
        await db.query(
          'INSERT INTO registry.memberships(org_id,user_id,role) VALUES($1,$2,$3)',
          [org, id, role],
        );
        await db.query(
          "INSERT INTO registry.sessions(token_hash,user_id,password_hash_at_issue,expires_at) VALUES($1,$2,$3,now()+interval '1 hour')",
          [digest(token), id, hash],
        );
      }
      await db.query(
        "INSERT INTO registry.robot_models(id,org_id,name,type) VALUES($1,$3,'Test arm','Arm'),($2,$3,'No rules','Arm')",
        [model, emptyModel, org],
      );
      await db.query(
        "INSERT INTO registry.owners(id,org_id,name) VALUES($1,$2,'Owner')",
        [owner, org],
      );
      await db.query(
        "INSERT INTO registry.robots(id,org_id,display_id,name,serial,model_id,owner_id,lifecycle) VALUES($1,$3,'R-001','Test arm','ROBOT-001',$4,$5,'active'),($2,$3,'R-002','No rules','ROBOT-002',$6,$5,'active')",
        [robot, emptyRobot, org, model, owner, emptyModel],
      );
      await db.query(
        "INSERT INTO registry.robot_component_slots(org_id,model_id,slot_key,label,allowed_types,allowed_interfaces,required_capabilities) VALUES($1,$2,'tool','Tool',ARRAY['force_torque_sensor'],ARRAY['Ethernet'],ARRAY['force_torque']),($1,$2,'tool2','Tool 2',ARRAY['force_torque_sensor'],ARRAY['Ethernet'],ARRAY['force_torque'])",
        [org, model],
      );
      document = registryOpenApi(
        SwaggerModule.createDocument(
          app,
          new DocumentBuilder()
            .addBearerAuth({ type: 'http', scheme: 'bearer' }, 'session')
            .build(),
        ),
      );
      SwaggerModule.setup('docs', app, document, {
        jsonDocumentUrl: 'docs-json',
      });
      await app.init();
    }, 30000);
    afterAll(async () => {
      await app?.close();
      vi.unstubAllEnvs();
    });
    const api = (role: keyof typeof tokens = 'operator') =>
      request
        .agent(app.getHttpServer())
        .auth(tokens[role], { type: 'bearer' })
        .set('X-Organization-Id', org)
        .use((req: request.Test) => {
          req.on('response', (res: request.Response) =>
            observed.push({
              url: req.url,
              method: req.method.toLowerCase(),
              status: res.status,
              body: res.body,
            }),
          );
        });
    const input = (serial = randomUUID()) => ({
      name: 'Force sensor',
      serial,
      type: 'force_torque_sensor',
      interface: 'Ethernet',
      capabilities: ['force_torque'],
      specs: [{ code: 'weight', label: 'Weight', value: 0.82, unit: 'kg' }],
    });
    const create = async () =>
      (
        await api()
          .post(base + '/devices')
          .set('Idempotency-Key', randomUUID())
          .send(input())
          .expect(201)
      ).body as DeviceResponseDto;
    it('requires sessions, membership and write permissions; returns empty lists', async () => {
      await request(app.getHttpServer())
        .get(base + '/devices')
        .expect(401);
      await api()
        .get(base + '/devices')
        .set('X-Organization-Id', otherOrg)
        .expect(403);
      expect(
        (
          await api('viewer')
            .get(base + '/devices')
            .expect(200)
        ).body,
      ).toEqual({ items: [], total: 0, page: 1, pageSize: 7 });
      await api('viewer')
        .post(base + '/devices')
        .set('Idempotency-Key', randomUUID())
        .send(input())
        .expect(403);
      await api('viewer')
        .get(base + '/devices/export')
        .expect(403);
      const me = (
        await api('viewer')
          .get(base + '/me')
          .expect(200)
      ).body;
      expect(me.devicePermissions).toEqual(['read']);
    });
    it('validates inputs, creates once on retry, rejects key reuse and duplicate serial', async () => {
      await api()
        .post(base + '/devices')
        .send(input())
        .expect(400);
      for (const body of [
        { ...input(), health: 'healthy' },
        { ...input(), name: null },
        { ...input(), imageUrl: 'http://example.com' },
        { ...input(), capabilities: ['unsupported'] },
      ])
        await api()
          .post(base + '/devices')
          .set('Idempotency-Key', randomUUID())
          .send(body)
          .expect(400);
      const body = input(),
        key = randomUUID();
      device = (
        await api()
          .post(base + '/devices')
          .set('Idempotency-Key', key)
          .send(body)
          .expect(201)
      ).body;
      expect(device).toMatchObject({
        assignment: null,
        health: 'unknown',
        connectivity: 'unknown',
        calibrationDue: null,
        version: 1,
      });
      expect(
        (
          await api()
            .post(base + '/devices')
            .set('Idempotency-Key', key)
            .send(body)
            .expect(201)
        ).body,
      ).toEqual(device);
      await api()
        .post(base + '/devices')
        .set('Idempotency-Key', key)
        .send({ ...body, name: 'Different' })
        .expect(409);
      await api()
        .post(base + '/devices')
        .set('Idempotency-Key', randomUUID())
        .send(body)
        .expect(409);
    });
    it('lists, filters, sorts and bounds queries; isolates foreign IDs', async () => {
      expect(
        (
          await api()
            .get(base + '/devices')
            .query({
              serial: device.serial.slice(0, 8),
              type: 'force_torque_sensor',
              assignment: 'spare',
              sort: 'calibrationDue:desc',
            })
            .expect(200)
        ).body.total,
      ).toBe(1);
      for (const q of [
        { pageSize: 101 },
        { page: 0 },
        { health: 'bad' },
        { unexpected: 'x' },
        { robotId: 'bad' },
      ])
        await api()
          .get(base + '/devices')
          .query(q)
          .expect(400);
      await api()
        .get(base + '/devices/not-a-uuid')
        .expect(400);
      await api()
        .get(base + '/devices/' + randomUUID())
        .expect(404);
      const foreign = randomUUID();
      await db.query(
        "INSERT INTO registry.devices(id,org_id,display_id,name,serial,type,interface) VALUES($1,$2,'DEV-001','Foreign','FOREIGN','camera','GigE')",
        [foreign, otherOrg],
      );
      await api()
        .get(base + '/devices/' + foreign)
        .expect(404);
      await api()
        .put(base + `/devices/${foreign}/assignment`)
        .set('Idempotency-Key', randomUUID())
        .send({ version: 1, robotId: robot, slotKey: 'tool', reason: 'Test' })
        .expect(404);
      expect(
        (
          await api()
            .get(base + '/devices/export')
            .query({ ids: foreign })
            .expect(200)
        ).text,
      ).not.toContain('FOREIGN');
    });
    it('returns catalogs and honest unknown/incompatible compatibility', async () => {
      expect(
        (
          await api()
            .get(base + '/device-management/catalogs')
            .expect(200)
        ).body.types,
      ).toContain('force_torque_sensor');
      expect(
        (
          await api()
            .get(base + `/devices/${device.id}/compatibility`)
            .query({ robotId: emptyRobot })
            .expect(200)
        ).body.items[0].status,
      ).toBe('unknown');
      expect(
        (
          await api()
            .get(base + `/robots/${emptyRobot}/topology`)
            .expect(200)
        ).body.total,
      ).toBe(0);
      await api()
        .put(base + `/devices/${device.id}/assignment`)
        .set('Idempotency-Key', randomUUID())
        .send({
          version: device.version,
          robotId: emptyRobot,
          slotKey: 'tool',
          reason: 'Test',
        })
        .expect(422);
      await api()
        .put(base + `/devices/${device.id}/assignment`)
        .set('Idempotency-Key', randomUUID())
        .send({
          version: device.version,
          robotId: randomUUID(),
          slotKey: 'tool',
          reason: 'Test',
        })
        .expect(404);
      const weak = (
        await api()
          .post(base + '/devices')
          .set('Idempotency-Key', randomUUID())
          .send({ ...input(), capabilities: [] })
          .expect(201)
      ).body;
      await api()
        .put(base + `/devices/${weak.id}/assignment`)
        .set('Idempotency-Key', randomUUID())
        .send({ version: 1, robotId: robot, slotKey: 'tool', reason: 'Test' })
        .expect(422);
    });
    it('assigns atomically and rejects occupancy, stale edits, incompatible edits and robot archive', async () => {
      device = (
        await api()
          .put(base + `/devices/${device.id}/assignment`)
          .set('Idempotency-Key', randomUUID())
          .send({
            version: device.version,
            robotId: robot,
            slotKey: 'tool',
            reason: 'Install record',
          })
          .expect(200)
      ).body;
      expect(device.assignment?.slotKey).toBe('tool');
      const spare = await create();
      await api()
        .put(base + `/devices/${spare.id}/assignment`)
        .set('Idempotency-Key', randomUUID())
        .send({
          version: spare.version,
          robotId: robot,
          slotKey: 'tool',
          reason: 'Conflict',
        })
        .expect(409);
      await api()
        .patch(base + `/devices/${device.id}`)
        .set('Idempotency-Key', randomUUID())
        .send({ version: 1, name: 'Stale' })
        .expect(409);
      await api()
        .patch(base + `/devices/${device.id}`)
        .set('Idempotency-Key', randomUUID())
        .send({ version: device.version, interface: 'GigE' })
        .expect(409);
      await api('administrator')
        .post(base + `/robots/${robot}/archive`)
        .set('Idempotency-Key', randomUUID())
        .send({ version: 1, reason: 'Archive' })
        .expect(409);
      await db.query(
        "UPDATE registry.robots SET lifecycle='pending' WHERE id=$1",
        [robot],
      );
      try {
        await api()
          .patch(base + `/robots/${robot}`)
          .send({ version: 1, modelId: emptyModel })
          .expect(409);
      } finally {
        await db.query(
          "UPDATE registry.robots SET lifecycle='active' WHERE id=$1",
          [robot],
        );
      }
      const topology = (
        await api()
          .get(base + `/robots/${robot}/topology`)
          .expect(200)
      ).body;
      expect(topology.items[0].device.id).toBe(device.id);
      expect(
        (
          await api()
            .get(base + `/devices/${device.id}/certificates`)
            .expect(200)
        ).body.items,
      ).toEqual([]);
    });
    it('permits only one winner in a concurrent slot assignment', async () => {
      const [a, b] = await Promise.all([create(), create()]);
      const results = await Promise.all(
        [a, b].map((d) =>
          api()
            .put(base + `/devices/${d.id}/assignment`)
            .set('Idempotency-Key', randomUUID())
            .send({
              version: d.version,
              robotId: robot,
              slotKey: 'tool2',
              reason: 'Concurrent test',
            }),
        ),
      );
      expect(results.map((r) => r.status).sort((a, b) => a - b)).toEqual([
        200, 409,
      ]);
    });
    it('schedules, reschedules and completes calibration, preserving unknown health and history', async () => {
      await api()
        .post(base + '/device-services')
        .set('Idempotency-Key', randomUUID())
        .send({
          deviceId: device.id,
          kind: 'calibration',
          dueDate: '2026-02-30',
        })
        .expect(400);
      service = (
        await api()
          .post(base + '/device-services')
          .set('Idempotency-Key', randomUUID())
          .send({
            deviceId: device.id,
            kind: 'calibration',
            dueDate: '2020-01-01',
            notes: 'Inspection',
          })
          .expect(201)
      ).body;
      expect(service.dueState).toBe('overdue');
      expect(
        (
          await api()
            .get(base + '/device-services')
            .query({
              robotId: robot,
              deviceId: device.id,
              status: 'scheduled',
              dueTo: '2020-12-31',
            })
            .expect(200)
        ).body.total,
      ).toBe(1);
      await api()
        .get(base + '/device-services')
        .query({ dueFrom: '2027-01-01', dueTo: '2026-01-01' })
        .expect(400);
      service = (
        await api()
          .patch(base + `/device-services/${service.id}`)
          .set('Idempotency-Key', randomUUID())
          .send({ version: service.version, dueDate: '2020-01-02' })
          .expect(200)
      ).body;
      await api()
        .post(base + `/device-services/${service.id}/complete`)
        .set('Idempotency-Key', randomUUID())
        .send({
          version: service.version,
          performedAt: '2099-01-01T00:00:00Z',
          notes: 'Future',
        })
        .expect(400);
      service = (
        await api()
          .post(base + `/device-services/${service.id}/complete`)
          .set('Idempotency-Key', randomUUID())
          .send({
            version: service.version,
            performedAt: '2026-01-01T00:00:00Z',
            notes: 'Technician result',
            nextDueDate: '2028-01-01',
          })
          .expect(200)
      ).body;
      expect(service).toMatchObject({
        status: 'completed',
        dueState: null,
        overdueDays: null,
      });
      await api()
        .patch(base + `/device-services/${service.id}`)
        .set('Idempotency-Key', randomUUID())
        .send({ version: service.version, notes: 'Rewrite history' })
        .expect(409);
      device = (
        await api()
          .get(base + `/devices/${device.id}`)
          .expect(200)
      ).body;
      expect(device.calibrationDue).toBe('2028-01-01');
      expect(device.health).toBe('unknown');
      const history = (
        await api()
          .get(base + `/devices/${device.id}/history`)
          .expect(200)
      ).body;
      expect(
        history.items.some(
          (e: { action: string }) => e.action === 'device_service.completed',
        ),
      ).toBe(true);
    });
    it('renders fresh, stale and missing observations separately and computes summary', async () => {
      await db.query(
        "UPDATE registry.devices SET observed_health='warning',last_seen_at=now() WHERE org_id=$1 AND id=$2",
        [org, device.id],
      );
      expect(
        (
          await api()
            .get(base + `/devices/${device.id}`)
            .expect(200)
        ).body,
      ).toMatchObject({
        health: 'warning',
        observedHealth: 'warning',
        connectivity: 'connected',
        stale: false,
      });
      await db.query(
        "UPDATE registry.devices SET last_seen_at=now()-interval '61 seconds' WHERE org_id=$1 AND id=$2",
        [org, device.id],
      );
      expect(
        (
          await api()
            .get(base + `/devices/${device.id}`)
            .expect(200)
        ).body,
      ).toMatchObject({
        health: 'unknown',
        observedHealth: 'warning',
        connectivity: 'disconnected',
        stale: true,
      });
      const summary = (
        await api()
          .get(base + '/devices/summary')
          .expect(200)
      ).body;
      expect(summary.total).toBe(
        summary.assigned + summary.spare + summary.retired,
      );
      expect(summary.serviceDue).toBe(0);
    });
    it('reassigns, unassigns, cancels open service and retires without losing history', async () => {
      const robot2 = randomUUID();
      await db.query(
        "INSERT INTO registry.robots(id,org_id,display_id,name,serial,model_id,owner_id,lifecycle) VALUES($1,$2,'R-003','Second','ROBOT-003',$3,$4,'active')",
        [robot2, org, model, owner],
      );
      device = (
        await api()
          .put(base + `/devices/${device.id}/assignment`)
          .set('Idempotency-Key', randomUUID())
          .send({
            version: device.version,
            robotId: robot2,
            slotKey: 'tool',
            reason: 'Reassignment',
          })
          .expect(200)
      ).body;
      await api('administrator')
        .post(base + `/devices/${device.id}/retire`)
        .set('Idempotency-Key', randomUUID())
        .send({ version: device.version, reason: 'Retire' })
        .expect(409);
      device = (
        await api()
          .delete(base + `/devices/${device.id}/assignment`)
          .set('Idempotency-Key', randomUUID())
          .send({ version: device.version, reason: 'Removed' })
          .expect(200)
      ).body;
      await api('administrator')
        .post(base + `/devices/${device.id}/retire`)
        .set('Idempotency-Key', randomUUID())
        .send({ version: device.version, reason: 'Retire' })
        .expect(409);
      const next = (
        await api()
          .get(base + '/device-services')
          .query({ deviceId: device.id, status: 'scheduled' })
          .expect(200)
      ).body.items[0];
      await api()
        .post(base + `/device-services/${next.id}/cancel`)
        .set('Idempotency-Key', randomUUID())
        .send({ version: next.version, reason: 'Retiring device' })
        .expect(200);
      device = (
        await api()
          .get(base + `/devices/${device.id}`)
          .expect(200)
      ).body;
      await api()
        .post(base + `/devices/${device.id}/retire`)
        .set('Idempotency-Key', randomUUID())
        .send({ version: device.version, reason: 'Retire' })
        .expect(403);
      device = (
        await api('administrator')
          .post(base + `/devices/${device.id}/retire`)
          .set('Idempotency-Key', randomUUID())
          .send({ version: device.version, reason: 'Retired' })
          .expect(200)
      ).body;
      expect(device.lifecycle).toBe('retired');
      await api()
        .put(base + `/devices/${device.id}/assignment`)
        .set('Idempotency-Key', randomUUID())
        .send({
          version: device.version,
          robotId: robot2,
          slotKey: 'tool',
          reason: 'No',
        })
        .expect(409);
      expect(
        (
          await db.query(
            'SELECT id FROM registry.device_assignments WHERE org_id=$1 AND device_id=$2 AND ended_at IS NOT NULL',
            [org, device.id],
          )
        ).length,
      ).toBe(2);
      expect(
        (
          await api()
            .get(base + `/devices/${device.id}/history`)
            .expect(200)
        ).body.total,
      ).toBeGreaterThan(5);
    });
    it('exports selected filtered records with safe cells and correct headers', async () => {
      const d = await create();
      await api()
        .patch(base + `/devices/${d.id}`)
        .set('Idempotency-Key', randomUUID())
        .send({ version: d.version, name: '=SUM(1,2)' })
        .expect(200);
      const result = await api()
        .get(base + '/devices/export')
        .query({ ids: d.id })
        .expect(200);
      expect(result.headers['content-disposition']).toContain('devices.csv');
      expect(result.text).toContain('"\'=SUM(1,2)"');
      await api()
        .get(base + '/devices/export')
        .query({ ids: 'bad' })
        .expect(400);
    });
    it('returns sanitized errors when database reads fail', async () => {
      const query = db.query.bind(db);
      const spy = vi.spyOn(db, 'query').mockImplementation((sql, values) => {
        if (sql.includes('FROM registry.devices d'))
          return Promise.reject(
            Object.assign(new Error('private connection data'), {
              code: 'P1001',
            }),
          );
        return query(sql, values);
      });
      try {
        const res = await api()
          .get(base + '/devices')
          .expect(503);
        expect(res.body.code).toBe('DATABASE_UNAVAILABLE');
        expect(JSON.stringify(res.body)).not.toContain(
          'private connection data',
        );
      } finally {
        spy.mockRestore();
      }
    });
    it('denies all device mutations to viewers and protects service tenant references', async () => {
      for (const [method, path, body] of [
        [
          'patch',
          `/devices/${device.id}`,
          { version: device.version, name: 'Denied' },
        ],
        [
          'put',
          `/devices/${device.id}/assignment`,
          {
            version: device.version,
            robotId: robot,
            slotKey: 'tool',
            reason: 'Denied',
          },
        ],
        [
          'delete',
          `/devices/${device.id}/assignment`,
          { version: device.version, reason: 'Denied' },
        ],
        [
          'post',
          `/devices/${device.id}/retire`,
          { version: device.version, reason: 'Denied' },
        ],
        [
          'post',
          '/device-services',
          { deviceId: device.id, kind: 'calibration', dueDate: '2028-01-01' },
        ],
        [
          'patch',
          `/device-services/${service.id}`,
          { version: service.version, notes: 'Denied' },
        ],
        [
          'post',
          `/device-services/${service.id}/complete`,
          {
            version: service.version,
            performedAt: '2026-01-01T00:00:00Z',
            notes: 'Denied',
          },
        ],
        [
          'post',
          `/device-services/${service.id}/cancel`,
          { version: service.version, reason: 'Denied' },
        ],
      ] as const)
        await api('viewer')
          [method](base + path)
          .set('Idempotency-Key', randomUUID())
          .send(body)
          .expect(403);
      await api()
        .post(base + '/device-services')
        .set('Idempotency-Key', randomUUID())
        .send({
          deviceId: randomUUID(),
          kind: 'calibration',
          dueDate: '2028-01-01',
        })
        .expect(404);
    });
    it('documents all 19 new operations, typed responses, security, errors and examples', async () => {
      await request(app.getHttpServer()).get('/docs/').expect(200);
      await request(app.getHttpServer()).get('/docs-json').expect(200);
      const operations = Object.values(document.paths)
        .flatMap((p) =>
          Object.entries(p)
            .filter(([m]) =>
              ['get', 'post', 'patch', 'put', 'delete'].includes(m),
            )
            .map(([, o]) => o),
        )
        .filter((o) => o.tags?.includes('Device Management'));
      expect(operations).toHaveLength(19);
      for (const op of operations) {
        expect(op.security).toEqual([{ session: [] }]);
        for (const status of ['400', '401', '403', '503', '500'])
          expect(op.responses[status]).toBeDefined();
        const success = op.responses['200'] ?? op.responses['201'];
        expect(success).toBeDefined();
        if (!('$ref' in success!)) {
          const json = success!.content?.['application/json'];
          if (json) {
            expect(json.schema).toBeDefined();
            expect(json.examples).toBeDefined();
          }
        }
      }
    });
    it('validates every observed device JSON response and all development examples against OpenAPI', () => {
      const ajv = new Ajv({ strict: false, allErrors: true });
      const addFormats = createRequire(import.meta.url)(
        'ajv-formats',
      ) as FormatsPlugin;
      addFormats(ajv);
      // OAS 3.0 nullable references require a union when translated into JSON Schema.
      function convert(value: unknown): unknown {
        if (Array.isArray(value)) return value.map(convert);
        if (!value || typeof value !== 'object') return value;
        const object = Object.fromEntries(
          Object.entries(value).map(([k, v]) => [k, convert(v)]),
        );
        if (object.nullable === true) {
          delete object.nullable;
          return {
            anyOf: [
              object,
              { type: 'null', ...(object.enum ? { enum: object.enum } : {}) },
            ],
          };
        }
        return object;
      }
      const schemas = convert(document.components?.schemas);
      const check = (schema: unknown, value: unknown, label: string) => {
        const validate = ajv.compile({
          ...(convert(schema) as object),
          components: { schemas },
        });
        expect(
          validate(value),
          label + ' ' + JSON.stringify(validate.errors),
        ).toBe(true);
      };
      for (const [path, item] of Object.entries(document.paths))
        for (const method of [
          'get',
          'post',
          'patch',
          'put',
          'delete',
        ] as const) {
          const op = item[method];
          if (!op?.tags?.includes('Device Management')) continue;
          const body = op.requestBody;
          if (body && !('$ref' in body)) {
            const m = body.content['application/json'];
            if (m)
              check(
                m.schema,
                m.example,
                method + ' ' + path + ' request example',
              );
          }
          for (const [status, response] of Object.entries(op.responses)) {
            if (!response || '$ref' in response) continue;
            const m = response.content?.['application/json'];
            if (!m) continue;
            if (m.example !== undefined)
              check(m.schema, m.example, path + ' ' + status + ' example');
            for (const e of Object.values(m.examples ?? {})) {
              if (!('$ref' in e))
                check(m.schema, e.value, path + ' ' + status + ' example');
            }
          }
        }
      for (const response of observed) {
        const url = new URL(response.url, 'http://localhost').pathname;
        const path = Object.keys(document.paths).find((path) =>
          new RegExp('^' + path.replace(/\{[^}]+\}/g, '[^/]+') + '$').test(url),
        );
        if (!path) continue;
        const op = document.paths[path]?.[response.method as 'get'];
        if (!op?.tags?.includes('Device Management')) continue;
        const spec = op.responses[String(response.status)];
        expect(
          spec,
          response.method + ' ' + path + ' status ' + response.status,
        ).toBeDefined();
        if (spec && !('$ref' in spec)) {
          const m = spec.content?.['application/json'];
          if (m)
            check(
              m.schema,
              response.body,
              response.method + ' ' + path + ' response ' + response.status,
            );
        }
      }
    });
  },
);
