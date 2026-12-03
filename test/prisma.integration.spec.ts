import { randomUUID } from 'node:crypto';
import { DatabaseService } from '../src/modules/database/database.service.js';
import { RegistryRepository } from '../src/modules/registry/registry.repository.js';
import { RegistryService } from '../src/modules/registry/registry.service.js';
import { RobotQuery } from '../src/modules/registry/dto/registry.dto.js';

// Run only against a dedicated migrated test database, never the configured cloud database.
describe.skipIf(!process.env.TEST_DATABASE_URL)(
  'Prisma PostgreSQL integration',
  () => {
    let db: DatabaseService;
    const org = randomUUID();
    beforeAll(async () => {
      vi.stubEnv('DATABASE_URL', process.env.TEST_DATABASE_URL!);
      db = new DatabaseService();
      await db.query(
        'INSERT INTO registry.organizations(id,name) VALUES($1,$2)',
        [org, 'Prisma integration'],
      );
    });
    afterAll(async () => {
      await db.query('DELETE FROM registry.memberships WHERE org_id=$1', [org]);
      await db.query('DELETE FROM registry.organizations WHERE id=$1', [org]);
      await db.onModuleDestroy();
      vi.unstubAllEnvs();
    });
    it('stores Clerk IDs and preserves row counts and advisory locks', async () => {
      await db.transaction(async (tx) => {
        await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [org]);
        expect(
          (
            await tx.query(
              'INSERT INTO registry.memberships(org_id,user_id,role) VALUES($1,$2,$3)',
              [org, 'user_integration', 'viewer'],
            )
          ).rowCount,
        ).toBe(1);
        expect(
          (
            await tx.query(
              'SELECT user_id FROM registry.memberships WHERE org_id=$1',
              [org],
            )
          ).rows,
        ).toEqual([{ user_id: 'user_integration' }]);
      });
    });
    it('rolls back writes on failure', async () => {
      await expect(
        db.transaction(async (tx) => {
          await tx.query(
            'UPDATE registry.organizations SET name=$2 WHERE id=$1',
            [org, 'Rollback'],
          );
          throw new Error('abort');
        }),
      ).rejects.toThrow('abort');
      expect(
        await db.query('SELECT name FROM registry.organizations WHERE id=$1', [
          org,
        ]),
      ).toEqual([{ name: 'Prisma integration' }]);
    });
    it('enforces membership uniqueness and roles', async () => {
      await expect(
        db.query(
          'INSERT INTO registry.memberships(org_id,user_id,role) VALUES($1,$2,$3)',
          [org, 'user_integration', 'viewer'],
        ),
      ).rejects.toMatchObject({
        code: 'P2010',
        meta: { driverAdapterError: { cause: { originalCode: '23505' } } },
      });
      await expect(
        db.query(
          'INSERT INTO registry.memberships(org_id,user_id,role) VALUES($1,$2,$3)',
          [org, 'user_bad', 'root'],
        ),
      ).rejects.toMatchObject({
        code: 'P2010',
        meta: { driverAdapterError: { cause: { originalCode: '23514' } } },
      });
    });
    it('runs existing registry list and summary SQL through Prisma', async () => {
      const repo = new RegistryRepository(db);
      const service = new RegistryService(db, repo);
      expect(
        await repo.list(
          org,
          Object.assign(new RobotQuery(), { page: 1, pageSize: 10 }),
        ),
      ).toMatchObject({ items: [], total: 0 });
      const summary = await service.summary({
        orgId: org,
        userId: 'user_integration',
        role: 'viewer',
        email: '',
        name: 'Test',
        demo: false,
      });
      expect(summary).toBeDefined();
      expect(() => JSON.stringify(summary)).not.toThrow();
    });
  },
);
