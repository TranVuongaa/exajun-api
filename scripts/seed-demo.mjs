import { seedDevices } from './seed-devices.mjs';
import { PrismaClient } from '../src/generated/prisma/client.ts';
import { PrismaPg } from '@prisma/adapter-pg';
import { createHash } from 'node:crypto';
const userId = process.env.DEMO_USER_ID;
if (!process.env.DATABASE_URL || !userId) throw new Error('Set DATABASE_URL and DEMO_USER_ID to an existing database user ID.');
const prisma = new PrismaClient({adapter: new PrismaPg({connectionString:process.env.DATABASE_URL})});
const org = '00000000-0000-4000-8000-000000000001';
const uuid = (prefix, n) =>
  `${prefix}0000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
try {
  const users=await prisma.$queryRawUnsafe('SELECT id FROM registry.users WHERE id=$1 AND disabled=false',userId);
  if(!users.length)throw new Error('Create an enabled database account before seeding.');
  await prisma.$transaction(
    async (tx) => {
      const c = {
        query: async (sql, ...args) => {
          const values = args[0] ?? [];
          if (/^SELECT/i.test(sql) || /RETURNING/i.test(sql)) {
            const rows = await tx.$queryRawUnsafe(sql, ...values);
            return { rows, rowCount: rows.length };
          }
          return {
            rows: [],
            rowCount: await tx.$executeRawUnsafe(sql, ...values),
          };
        },
      };
      await c.query(
        "SELECT pg_advisory_xact_lock(hashtext('exajun-demo-seed')) IS NULL AS locked",
      );
      await c.query(
        "INSERT INTO registry.organizations(id,name,is_demo,next_robot_number) VALUES($1,'Exajun Demo',true,25) ON CONFLICT(id) DO NOTHING",
        [org],
      );
      if (
        !(
          await c.query(
            'SELECT id FROM registry.organizations WHERE id=$1 AND is_demo=true',
            [org],
          )
        ).rowCount
      )
        throw new Error(
          'Demo organization UUID belongs to a non-demo organization. Aborting.',
        );
      await c.query(
        "INSERT INTO registry.memberships(org_id,user_id,role) VALUES($1,$2,'administrator') ON CONFLICT DO NOTHING",
        [org, userId],
      );
      await c.query(
        "INSERT INTO registry.owners(id,org_id,name) VALUES($1,$2,'Manufacturing') ON CONFLICT DO NOTHING",
        [uuid('3', 1), org],
      );
      await c.query(
        "INSERT INTO registry.robot_models(id,org_id,name,type,capabilities) VALUES($1,$2,'AX6','Industrial Arm','[{\"code\":\"joint_motion\",\"label\":\"Six axes (6-DOF)\",\"axes\":6}]') ON CONFLICT DO NOTHING",
        [uuid('2', 1), org],
      );
      for (let n = 1; n <= 6; n++)
        await c.query(
          'INSERT INTO registry.sites(id,org_id,plant_name,line_name) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING',
          [
            uuid('4', n),
            org,
            `Plant ${String(Math.ceil(n / 2)).padStart(2, '0')}`,
            n % 2 ? 'Line A' : 'Line B',
          ],
        );
      for (const [i, name] of [
        'Assembly',
        'Production',
        'Quality Control',
        'Maintenance',
      ].entries())
        await c.query(
          'INSERT INTO registry.groups(id,org_id,name,description) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING',
          [uuid('5', i + 1), org, name, `Demo ${name.toLowerCase()} robots`],
        );
      let added = 0;
      for (let n = 1; n <= 24; n++) {
        const id = uuid('1', n),
          status = n === 4 ? 'pending' : n === 6 ? 'retired' : 'active';
        const inserted = await c.query(
          `INSERT INTO registry.robots(id,org_id,display_id,name,serial,model_id,owner_id,site_id,lifecycle,tags,last_seen_at,verified_at,assigned_at,archived_at,demo_online)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,ARRAY['Assembly','Production'],now()-interval '1 day',CASE WHEN $9='pending' THEN NULL ELSE now()-interval '10 days' END,now()-interval '10 days',CASE WHEN $9='retired' THEN now()-interval '1 day' ELSE NULL END,$10) ON CONFLICT DO NOTHING RETURNING id`,
          [
            id,
            org,
            `R-${String(n).padStart(3, '0')}`,
            `EXA Arm A${n}`,
            `EX-ARM-${String(n).padStart(3, '0')}`,
            uuid('2', 1),
            uuid('3', 1),
            uuid('4', ((n - 1) % 6) + 1),
            status,
            n !== 6,
          ],
        );
        if (!inserted.rowCount) continue;
        added++;
        await c.query(
          'INSERT INTO registry.robot_groups(org_id,robot_id,group_id) VALUES($1,$2,$3)',
          [org, id, uuid('5', ((n - 1) % 4) + 1)],
        );
        await c.query(
          "INSERT INTO registry.registration_requests(org_id,robot_id,requested_by,status,decided_by,decided_at) VALUES($1,$2,$3,$4,$3,CASE WHEN $4='approved' THEN now()-interval '10 days' ELSE NULL END)",
          [org, id, userId, status === 'pending' ? 'pending' : 'approved'],
        );
        if (status !== 'pending')
          await c.query(
            "INSERT INTO registry.robot_certificates(org_id,robot_id,fingerprint,issued_at,expires_at,revoked_at,is_demo) VALUES($1,$2,$3,now()-interval '10 days',now()+interval '355 days',CASE WHEN $4='retired' THEN now()-interval '1 day' ELSE NULL END,true)",
            [
              org,
              id,
              createHash('sha256')
                .update(`DEMO-${id}`)
                .digest('hex')
                .toUpperCase(),
              status,
            ],
          );
        const events =
          status === 'pending'
            ? ['Registration submitted']
            : [
                'Registration approved',
                'Identity verified',
                'Synthetic certificate issued',
                'Assigned to site',
              ];
        for (const [i, message] of events.entries())
          await c.query(
            "INSERT INTO registry.audit_events(org_id,robot_id,actor_id,action,message,occurred_at,is_demo) VALUES($1,$2,$3,'demo.seed',$4,now()-interval '10 days'+$5*interval '1 minute',true)",
            [org, id, userId, message, i],
          );
      }
      if (added)
        await c.query(
          "INSERT INTO registry.notifications(org_id,user_id,robot_id,message) VALUES($1,$2,$3,'Demo registration request for EXA Arm A4 requires review.')",
          [org, userId, uuid('1', 4)],
        );

      console.log(
        `Seeded ${added} new demo robots. Existing records and edits were preserved. Organization: ${org}`,
      );
    },
    { timeout: 60000 },
  );
  await seedDevices(prisma, userId);
} catch (error) {
  console.error(error instanceof Error ? error.message : 'Seed failed');
  process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}
