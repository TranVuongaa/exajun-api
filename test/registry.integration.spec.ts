import { randomUUID } from 'node:crypto';
import { DatabaseService } from '../src/modules/database/database.service.js';
import { RegistryRepository } from '../src/modules/registry/registry.repository.js';
import { RegistryService } from '../src/modules/registry/registry.service.js';
import type { Actor } from '../src/modules/auth/registry-auth.guard.js';
import {
  PageQuery,
  RequestQuery,
  RobotQuery,
  NotificationQuery,
} from '../src/modules/registry/dto/registry.dto.js';

// Only a disposable, migrated test database. Audit records deliberately remain append only.
describe.skipIf(!process.env.TEST_DATABASE_URL)(
  'Registry behavior on PostgreSQL',
  () => {
    let db: DatabaseService;
    let service: RegistryService;
    const orgId = randomUUID(),
      otherOrg = randomUUID();
    const modelId = randomUUID(),
      ownerId = randomUUID(),
      siteId = randomUUID();
    const admin: Actor = {
      orgId,
      userId: 'user_registry_admin',
      role: 'administrator',
      email: '',
      name: 'Test',
      demo: true,
    };
    const viewer: Actor = {
      ...admin,
      userId: 'user_registry_viewer',
      role: 'viewer',
    };
    const outsider: Actor = { ...admin, orgId: otherOrg };
    const input = (serial = randomUUID().toUpperCase()) => ({
      name: 'Cánh tay, thử nghiệm',
      serial,
      modelId,
      ownerId,
      tags: ['Đo kiểm'],
    });
    const register = () => service.register(admin, input(), randomUUID());
    const csv = (rows: string[]) =>
      Buffer.from(
        '\ufeffname,serial,modelId,ownerId,siteId,tags\r\n' + rows.join('\r\n'),
      );
    const row = (serial: string, owner = ownerId) =>
      `"Cánh tay, thử nghiệm",${serial},${modelId},${owner},,Đo kiểm`;
    async function approved() {
      const robot = await register();
      const requests = await service.requests(admin, new RequestQuery());
      const request = requests.items.find((r) => r.robotId === robot.id)!;
      return service.decideRequest(
        admin,
        request.id,
        request.version,
        true,
        undefined,
        randomUUID(),
      );
    }
    beforeAll(async () => {
      vi.stubEnv('DATABASE_URL', process.env.TEST_DATABASE_URL!);
      vi.stubEnv('REGISTRY_DEMO', 'true');
      db = new DatabaseService();
      service = new RegistryService(db, new RegistryRepository(db));
      await db.query(
        'INSERT INTO registry.organizations(id,name,is_demo) VALUES($1,$3,true),($2,$3,true)',
        [orgId, otherOrg, 'Registry test'],
      );
      await db.query(
        "INSERT INTO registry.memberships(org_id,user_id,role) VALUES($1,$2,'administrator'),($1,$3,'viewer')",
        [orgId, admin.userId, viewer.userId],
      );
      await db.query(
        "INSERT INTO registry.robot_models(id,org_id,name,type) VALUES($1,$2,'AX6','Arm')",
        [modelId, orgId],
      );
      await db.query(
        "INSERT INTO registry.owners(id,org_id,name) VALUES($1,$2,'Manufacturing')",
        [ownerId, orgId],
      );
      await db.query(
        "INSERT INTO registry.sites(id,org_id,plant_name,line_name) VALUES($1,$2,'Plant','Line')",
        [siteId, orgId],
      );
    });
    afterAll(async () => {
      service?.onModuleDestroy();
      await db?.onModuleDestroy();
      vi.unstubAllEnvs();
    });

    it('registers one robot under concurrent retries and rejects changed payloads', async () => {
      const data = input(),
        key = randomUUID();
      const results = await Promise.all([
        service.register(admin, data, key),
        service.register(admin, data, key),
      ]);
      expect(results[0].id).toBe(results[1].id);
      expect(results[0]).toMatchObject({
        lifecycle: 'pending',
        connectivity: 'unknown',
        demo: true,
      });
      await expect(
        service.register(admin, { ...data, name: 'Changed' }, key),
      ).rejects.toMatchObject({ status: 409 });
      const events = await service.auditEvents(
        admin,
        Object.assign(new PageQuery(), { robotId: results[0].id }),
      );
      expect(events.items).toHaveLength(1);
    });
    it('serial uniqueness and optimistic versions survive races', async () => {
      const data = input();
      const creates = await Promise.allSettled([
        service.register(admin, data, randomUUID()),
        service.register(admin, data, randomUUID()),
      ]);
      expect(creates.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
      const robot = await register();
      const edits = await Promise.allSettled([
        service.edit(admin, robot.id, { version: 1, name: 'First' }),
        service.edit(admin, robot.id, { version: 1, name: 'Second' }),
      ]);
      expect(edits.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
      expect(await service.robot(admin, robot.id)).toMatchObject({
        version: 2,
      });
    });
    it('enforces tenant scope on detail, write, export, imports and groups', async () => {
      const robot = await register();
      await expect(service.robot(outsider, robot.id)).rejects.toMatchObject({
        status: 404,
      });
      await expect(
        service.edit(outsider, robot.id, { version: 1, name: 'No' }),
      ).rejects.toMatchObject({ status: 404 });
      expect((await service.list(outsider, new RobotQuery())).total).toBe(0);
      expect(
        await service.export(
          outsider,
          Object.assign(new RobotQuery(), { ids: robot.id }),
        ),
      ).not.toContain(robot.serial);
      await expect(
        service.register(viewer, input(), randomUUID()),
      ).rejects.toMatchObject({ status: 403 });
      const group = await service.createGroup(outsider, { name: randomUUID() });
      await expect(
        service.assignGroups(admin, robot.id, {
          version: 1,
          groupIds: [group.id],
        }),
      ).rejects.toMatchObject({ status: 400 });
      const preview = await service.preview(
        admin,
        csv([row(randomUUID().toUpperCase())]),
      );
      await expect(
        service.commit(outsider, preview.batchId, randomUUID()),
      ).rejects.toMatchObject({ status: 404 });
    });
    it('rejects duplicate reviews and supports resubmission with notification', async () => {
      const robot = await register();
      const requests = await service.requests(
        admin,
        Object.assign(new RequestQuery(), { pageSize: 100 }),
      );
      const req = requests.items.find((r) => r.robotId === robot.id)!;
      const rejected = await service.decideRequest(
        admin,
        req.id,
        1,
        false,
        'Correct profile',
        randomUUID(),
      );
      await expect(
        service.decideRequest(admin, req.id, 1, true, undefined, randomUUID()),
      ).rejects.toMatchObject({ status: 409 });
      const before = await service.notifications(
        admin,
        new NotificationQuery(),
      );
      const resubmitted = await service.resubmit(
        admin,
        robot.id,
        rejected.version,
        randomUUID(),
      );
      expect(
        (await service.notifications(admin, new NotificationQuery()))
          .unreadCount,
      ).toBe(before.unreadCount + 1);
      await expect(
        service.resubmit(admin, robot.id, resubmitted.version, randomUUID()),
      ).rejects.toMatchObject({ status: 409 });
    });
    it('returns group counts and makes membership replacement atomic', async () => {
      const robot = await register();
      const group = await service.createGroup(admin, { name: randomUUID() });
      await service.assignGroups(admin, robot.id, {
        version: robot.version,
        groupIds: [group.id],
      });
      expect(
        await service.editGroup(admin, group.id, {
          version: 1,
          name: randomUUID(),
        }),
      ).toMatchObject({ memberCount: 1, version: 2 });
      await expect(
        service.deleteGroup(admin, group.id, 2),
      ).rejects.toMatchObject({ status: 409 });
      await expect(
        service.assignGroups(admin, robot.id, {
          version: 2,
          groupIds: [randomUUID()],
        }),
      ).rejects.toMatchObject({ status: 400 });
      expect((await service.robot(admin, robot.id)).groups).toHaveLength(1);
      await service.assignGroups(admin, robot.id, { version: 2, groupIds: [] });
      await expect(service.deleteGroup(admin, group.id, 2)).resolves.toEqual({
        deleted: true,
      });
    });
    it('runs confirmed demo onboarding, expiry, rotation and archive', async () => {
      let robot = await approved();
      robot = await service.verify(admin, robot.id, {
        version: robot.version,
        evidenceReference: 'DEMO inspection',
      });
      const op = await service.certificate(
        admin,
        robot.id,
        { version: robot.version, kind: 'issue' },
        randomUUID(),
      );
      expect(op.status).toBe('queued');
      // Invoke the same durable worker used by the scheduler without wall-clock sleeps.
      await service['tickDemo']();
      expect(await service.operation(admin, op.id)).toMatchObject({
        status: 'succeeded',
        demo: true,
      });
      robot = await service.robot(admin, robot.id);
      expect(robot.lifecycle).toBe('pending');
      robot = await service.edit(admin, robot.id, {
        version: robot.version,
        siteId,
      });
      expect(robot.lifecycle).toBe('active');
      await expect(
        service.edit(admin, robot.id, {
          version: robot.version,
          serial: 'CHANGED',
        }),
      ).rejects.toMatchObject({ status: 409 });
      await db.query(
        "UPDATE registry.robot_certificates SET issued_at=now()-interval '2 days',expires_at=now()-interval '1 day' WHERE robot_id=$1",
        [robot.id],
      );
      expect((await service.robot(admin, robot.id)).certificate.status).toBe(
        'expired',
      );
      const rotation = await service.certificate(
        admin,
        robot.id,
        { version: robot.version, kind: 'rotate' },
        randomUUID(),
      );
      await service['tickDemo']();
      expect((await service.operation(admin, rotation.id)).status).toBe(
        'succeeded',
      );
      robot = await service.robot(admin, robot.id);
      robot = await service.archive(
        admin,
        robot.id,
        { version: robot.version, reason: 'End of demo' },
        randomUUID(),
      );
      expect(robot).toMatchObject({
        lifecycle: 'retired',
        certificate: { status: 'revoked' },
      });
      await expect(
        service.edit(admin, robot.id, { version: robot.version, name: 'No' }),
      ).rejects.toMatchObject({ status: 409 });
    });
    it('bounds failed rotations, preserves the old certificate and records the failure', async () => {
      let robot = await approved();
      robot = await service.verify(admin, robot.id, {
        version: robot.version,
        evidenceReference: 'DEMO',
      });
      await service.certificate(
        admin,
        robot.id,
        { version: robot.version, kind: 'issue' },
        randomUUID(),
      );
      await service['tickDemo']();
      robot = await service.robot(admin, robot.id);
      const oldFingerprint = robot.certificate.fingerprint;
      const op = await service.certificate(
        admin,
        robot.id,
        { version: robot.version, kind: 'rotate' },
        randomUUID(),
      );
      expect((await service.robot(admin, robot.id)).certificate.status).toBe(
        'rotation_pending',
      );
      const transaction = db.transaction.bind(db);
      const spy = vi.spyOn(db, 'transaction').mockImplementation((work) =>
        transaction((tx) =>
          work({
            query: (sql, values) => {
              if (sql.startsWith('INSERT INTO registry.robot_certificates'))
                throw new Error('Synthetic failure');
              return tx.query(sql, values);
            },
          }),
        ),
      );
      try {
        await service['tickDemo']();
        expect((await service.operation(admin, op.id)).status).toBe('queued');
        await service['tickDemo']();
        await service['tickDemo']();
      } finally {
        spy.mockRestore();
      }
      expect(await service.operation(admin, op.id)).toMatchObject({
        status: 'failed',
        errorCode: 'DEMO_PROCESSING_FAILED',
      });
      await service['tickDemo']();
      expect((await service.robot(admin, robot.id)).certificate).toMatchObject({
        status: 'valid',
        fingerprint: oldFingerprint,
      });
      expect(
        (
          await service.auditEvents(
            admin,
            Object.assign(new PageQuery(), { robotId: robot.id }),
          )
        ).items.some((e) => e.action === 'certificate.demo_failed'),
      ).toBe(true);
    });

    it('does not issue real credentials and cancels queued jobs on archive', async () => {
      let robot = await approved();
      expect(() =>
        service.verify({ ...admin, demo: false }, robot.id, {
          version: robot.version,
          evidenceReference: 'No',
        }),
      ).toThrow('No real device certificate provider');
      robot = await service.verify(admin, robot.id, {
        version: robot.version,
        evidenceReference: 'DEMO',
      });
      const op = await service.certificate(
        admin,
        robot.id,
        { version: robot.version, kind: 'issue' },
        randomUUID(),
      );
      robot = await service.robot(admin, robot.id);
      await service.archive(
        admin,
        robot.id,
        { version: robot.version, reason: 'Cancel' },
        randomUUID(),
      );
      await service['tickDemo']();
      expect(await service.operation(admin, op.id)).toMatchObject({
        status: 'failed',
        errorCode: 'ROBOT_ARCHIVED',
      });
    });
    it('invalidates verified identity and queued credentials when a pending serial changes', async () => {
      let robot = await approved();
      robot = await service.verify(admin, robot.id, {
        version: robot.version,
        evidenceReference: 'DEMO',
      });
      const op = await service.certificate(
        admin,
        robot.id,
        { version: robot.version, kind: 'issue' },
        randomUUID(),
      );
      robot = await service.robot(admin, robot.id);
      robot = await service.edit(admin, robot.id, {
        version: robot.version,
        serial: randomUUID().toUpperCase(),
        siteId,
      });
      expect(robot).toMatchObject({
        lifecycle: 'pending',
        onboarding: { verifiedAt: null },
      });
      await service['tickDemo']();
      expect(await service.operation(admin, op.id)).toMatchObject({
        status: 'failed',
        errorCode: 'IDENTITY_CHANGED',
      });
      await expect(
        service.certificate(
          admin,
          robot.id,
          { version: robot.version, kind: 'issue' },
          randomUUID(),
        ),
      ).rejects.toMatchObject({ status: 409 });
    });
    it('rolls back robot creation when audit persistence fails', async () => {
      const before = await service.summary(admin);
      const query = db.transaction.bind(db);
      const spy = vi.spyOn(db, 'transaction').mockImplementationOnce((work) =>
        query((tx) =>
          work({
            query: (sql, values) => {
              if (sql.startsWith('INSERT INTO registry.audit_events'))
                throw new Error('test audit failure');
              return tx.query(sql, values);
            },
          }),
        ),
      );
      await expect(register()).rejects.toThrow('test audit failure');
      spy.mockRestore();
      expect((await service.summary(admin)).total).toBe(before.total);
    });
    it('previews Unicode CSV without robot writes and reports invalid references by row/column', async () => {
      const before = (await service.summary(admin)).total;
      const preview = await service.preview(
        admin,
        csv([row('CSV-' + randomUUID())]),
      );
      expect(preview.errors).toEqual([]);
      expect(preview.rows[0].name).toBe('Cánh tay, thử nghiệm');
      expect((await service.summary(admin)).total).toBe(before);
      const invalid = await service.preview(
        admin,
        csv([row('CSV-' + randomUUID(), randomUUID())]),
      );
      expect(invalid.errors).toContainEqual(
        expect.objectContaining({ row: 2, column: 'ownerId' }),
      );
      await expect(
        service.commit(admin, invalid.batchId, randomUUID()),
      ).rejects.toMatchObject({ status: 422 });
      const serial = randomUUID().toUpperCase();
      expect(
        (await service.preview(admin, csv([row(serial), row(serial)]))).errors
          .length,
      ).toBeGreaterThan(0);
    });
    it('rolls back the whole CSV if a serial conflicts after preview', async () => {
      const first = randomUUID().toUpperCase(),
        second = randomUUID().toUpperCase();
      const preview = await service.preview(
        admin,
        csv([row(first), row(second)]),
      );
      await service.register(admin, input(second), randomUUID());
      const before = (await service.summary(admin)).total;
      await expect(
        service.commit(admin, preview.batchId, randomUUID()),
      ).rejects.toBeDefined();
      expect((await service.summary(admin)).total).toBe(before);
      expect(
        (
          await service.list(
            admin,
            Object.assign(new RobotQuery(), { q: first }),
          )
        ).total,
      ).toBe(0);
      const valid = await service.preview(
        admin,
        csv([row(randomUUID().toUpperCase())]),
      );
      const key = randomUUID();
      const result = await service.commit(admin, valid.batchId, key);
      expect(await service.commit(admin, valid.batchId, key)).toEqual(result);
    });
    it('exports formula-safe cells and enforces CSV limits', async () => {
      const robot = await service.register(
        admin,
        { ...input(), name: '=SUM(1,2)' },
        randomUUID(),
      );
      expect(
        await service.export(
          admin,
          Object.assign(new RobotQuery(), { ids: robot.id }),
        ),
      ).toContain('"\'=SUM(1,2)"');
      await expect(
        service.preview(admin, Buffer.alloc(2 * 1024 * 1024 + 1)),
      ).rejects.toMatchObject({ status: 413 });
      await expect(service.preview(admin, csv([]))).rejects.toMatchObject({
        status: 422,
      });
      await expect(
        service.preview(
          admin,
          Buffer.from(
            'name,name,serial,modelId,ownerId,siteId,tags\na,b,c,d,e,,x',
          ),
        ),
      ).rejects.toMatchObject({ status: 400 });
    });
    it('scopes notifications to their recipient and keeps audit immutable', async () => {
      const notifications = await service.notifications(
        admin,
        new NotificationQuery(),
      );
      const notification = notifications.items[0];
      await expect(
        service.readNotification(viewer, notification.id),
      ).rejects.toMatchObject({ status: 404 });
      expect(
        await service.readNotification(admin, notification.id),
      ).toMatchObject({ readAt: expect.any(Date) });
      await expect(
        db.query('DELETE FROM registry.audit_events WHERE org_id=$1', [orgId]),
      ).rejects.toBeDefined();
    });
  },
);
