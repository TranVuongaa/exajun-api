import { randomUUID } from 'node:crypto';
import { DatabaseService } from '../src/modules/database/database.service.js';
import { DeviceRepository } from '../src/modules/device-management/device.repository.js';
import { DeviceService } from '../src/modules/device-management/device.service.js';
import {
  DevicePageQuery,
  DeviceQuery,
  ServiceQuery,
} from '../src/modules/device-management/dto/device.dto.js';
import type { Actor } from '../src/modules/auth/registry-auth.guard.js';

describe.skipIf(!process.env.TEST_DATABASE_URL)(
  'Device persistence constraints and rollback',
  () => {
    let db: DatabaseService, service: DeviceService;
    const actor: Actor = {
      orgId: randomUUID(),
      userId: 'device-integration',
      role: 'administrator',
      email: 'device@test.local',
      name: 'Test',
      demo: false,
    };
    const foreign = randomUUID();
    beforeAll(async () => {
      vi.stubEnv('DATABASE_URL', process.env.TEST_DATABASE_URL!);
      vi.stubEnv('REGISTRY_DATABASE_URL', process.env.TEST_DATABASE_URL!);
      db = new DatabaseService();
      service = new DeviceService(new DeviceRepository(db));
      await db.query(
        "INSERT INTO registry.organizations(id,name) VALUES($1,'Device integration'),($2,'Foreign device integration')",
        [actor.orgId, foreign],
      );
    });
    afterAll(async () => {
      await db?.onModuleDestroy();
      vi.unstubAllEnvs();
    });
    const create = () =>
      service.create(
        actor,
        {
          name: 'Sensor',
          serial: randomUUID().toUpperCase(),
          type: 'force_torque_sensor',
          interface: 'Ethernet',
          capabilities: ['force_torque'],
        },
        randomUUID(),
      );
    it('enforces tenant foreign keys, serial normalization, enums and versions in PostgreSQL', async () => {
      const d = await create();
      await expect(
        db.query(
          "INSERT INTO registry.device_services(org_id,device_id,kind,due_date,actor_id) VALUES($1,$2,'calibration','2027-01-01','test')",
          [foreign, d.id],
        ),
      ).rejects.toBeDefined();
      await expect(
        db.query("UPDATE registry.devices SET serial='lower' WHERE id=$1", [
          d.id,
        ]),
      ).rejects.toBeDefined();
      await expect(
        db.query(
          "UPDATE registry.devices SET lifecycle='invalid' WHERE id=$1",
          [d.id],
        ),
      ).rejects.toBeDefined();
      await expect(
        db.query('UPDATE registry.devices SET version=0 WHERE id=$1', [d.id]),
      ).rejects.toBeDefined();
      await expect(
        db.query(
          "INSERT INTO registry.device_documents(org_id,device_id,kind,title,url,is_demo) VALUES($1,$2,'calibration','Fake PDF','https://example.test/fake.pdf',true)",
          [actor.orgId, d.id],
        ),
      ).rejects.toBeDefined();
    });
    it('enforces unique open assignments and validates service states in PostgreSQL', async () => {
      const a = await create(),
        b = await create(),
        model = randomUUID(),
        owner = randomUUID(),
        robot = randomUUID();
      await db.query(
        "INSERT INTO registry.robot_models(id,org_id,name,type) VALUES($1,$2,'Constraint model','Arm')",
        [model, actor.orgId],
      );
      await db.query(
        "INSERT INTO registry.owners(id,org_id,name) VALUES($1,$2,'Constraint owner')",
        [owner, actor.orgId],
      );
      await db.query(
        "INSERT INTO registry.robots(id,org_id,display_id,name,serial,model_id,owner_id) VALUES($1,$2,'R-constraint','Constraint robot','ROBOT-CONSTRAINT',$3,$4)",
        [robot, actor.orgId, model, owner],
      );
      await db.query(
        "INSERT INTO registry.robot_component_slots(org_id,model_id,slot_key,label) VALUES($1,$2,'tool','Tool'),($1,$2,'tool2','Tool 2')",
        [actor.orgId, model],
      );
      const insert = (deviceId: string, slot: string) =>
        db.query(
          "INSERT INTO registry.device_assignments(org_id,device_id,robot_id,model_id,slot_key,actor_id,reason) VALUES($1,$2,$3,$4,$5,'tester','Constraint test')",
          [actor.orgId, deviceId, robot, model, slot],
        );
      await insert(a.id, 'tool');
      await expect(insert(b.id, 'tool')).rejects.toBeDefined();
      await expect(insert(a.id, 'tool2')).rejects.toBeDefined();
      await expect(
        db.query(
          "INSERT INTO registry.device_services(org_id,device_id,kind,due_date,status,actor_id) VALUES($1,$2,'calibration','2027-01-01','completed','tester')",
          [actor.orgId, a.id],
        ),
      ).rejects.toBeDefined();
    });
    it('rolls back creation and its display-number allocation on audit failure', async () => {
      const before = await service.summary(actor);
      const transaction = db.transaction.bind(db);
      const spy = vi.spyOn(db, 'transaction').mockImplementationOnce((work) =>
        transaction((tx) =>
          work({
            query: (sql, values) => {
              if (sql.startsWith('INSERT INTO registry.audit_events'))
                throw new Error('audit unavailable');
              return tx.query(sql, values);
            },
          }),
        ),
      );
      try {
        await expect(create()).rejects.toThrow('audit unavailable');
      } finally {
        spy.mockRestore();
      }
      expect((await service.summary(actor)).total).toBe(before.total);
    });
    it('rolls back service completion, next service and device version if audit persistence fails', async () => {
      const d = await create();
      const s = await service.schedule(
        actor,
        { deviceId: d.id, kind: 'calibration', dueDate: '2020-01-01' },
        randomUUID(),
      );
      const before = await service.device(actor, d.id);
      const transaction = db.transaction.bind(db),
        spy = vi.spyOn(db, 'transaction').mockImplementationOnce((work) =>
          transaction((tx) =>
            work({
              query: (sql, values) => {
                if (sql.startsWith('INSERT INTO registry.audit_events'))
                  throw new Error('audit unavailable');
                return tx.query(sql, values);
              },
            }),
          ),
        );
      try {
        await expect(
          service.complete(
            actor,
            s.id,
            {
              version: s.version,
              performedAt: '2026-01-01T00:00:00Z',
              notes: 'Done',
              nextDueDate: '2028-01-01',
            },
            randomUUID(),
          ),
        ).rejects.toThrow('audit unavailable');
      } finally {
        spy.mockRestore();
      }
      const records = await service.services(
        actor,
        Object.assign(new ServiceQuery(), { deviceId: d.id }),
      );
      expect(records.total).toBe(1);
      expect(records.items[0].status).toBe('scheduled');
      expect((await service.device(actor, d.id)).version).toBe(before.version);
    });
    it('serializes concurrent version edits and replays concurrent identical requests', async () => {
      const d = await create();
      const outcomes = await Promise.allSettled(
        ['A', 'B'].map((name) =>
          service.edit(actor, d.id, { version: 1, name }, randomUUID()),
        ),
      );
      expect(outcomes.filter((o) => o.status === 'fulfilled')).toHaveLength(1);
      expect(outcomes.filter((o) => o.status === 'rejected')).toHaveLength(1);
      const key = randomUUID(),
        payload = {
          name: 'Retry',
          serial: randomUUID().toUpperCase(),
          type: 'camera',
          interface: 'GigE',
        };
      const results = await Promise.all([
        service.create(actor, payload, key),
        service.create(actor, payload, key),
      ]);
      expect(JSON.parse(JSON.stringify(results[0]))).toEqual(
        JSON.parse(JSON.stringify(results[1])),
      );
    });
    it('counts service-due devices distinctly and keeps audit immutable', async () => {
      const d = await create();
      await service.schedule(
        actor,
        { deviceId: d.id, kind: 'calibration', dueDate: '2020-01-01' },
        randomUUID(),
      );
      const before = await service.summary(actor);
      await service.schedule(
        actor,
        { deviceId: d.id, kind: 'cleaning', dueDate: '2020-01-01' },
        randomUUID(),
      );
      expect((await service.summary(actor)).serviceDue).toBe(before.serviceDue);
      const history = await service.history(actor, d.id, new DevicePageQuery());
      expect(history.total).toBe(3);
      await expect(
        db.query('DELETE FROM registry.audit_events WHERE id=$1', [
          history.items[0].id,
        ]),
      ).rejects.toBeDefined();
    });
    it('exports all matching pages and rejects over-limit exports', async () => {
      const one = await service.list(
        actor,
        Object.assign(new DeviceQuery(), { pageSize: 1 }),
      );
      const csv = await service.export(actor, new DeviceQuery());
      expect(csv.split('\r\n').filter(Boolean)).toHaveLength(one.total + 1);
      const spy = vi
        .spyOn(DeviceRepository.prototype, 'read')
        .mockReturnValueOnce({
          list: async () => ({
            items: [],
            total: 10001,
            page: 1,
            pageSize: 10000,
          }),
        } as unknown as ReturnType<DeviceRepository['read']>);
      try {
        await expect(
          service.export(actor, new DeviceQuery()),
        ).rejects.toMatchObject({ status: 413 });
      } finally {
        spy.mockRestore();
      }
    });
  },
);
