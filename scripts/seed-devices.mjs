import { PrismaClient } from '../src/generated/prisma/client.ts';
import { PrismaPg } from '@prisma/adapter-pg';
export async function seedDevices(prisma, userId) {
  const org = '00000000-0000-4000-8000-000000000001',
    robot = '10000000-0000-4000-8000-000000000001';
  const uuid = (n) => `60000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
  return prisma.$transaction(
    async (tx) => {
      const rows = await tx.$queryRawUnsafe(
        'SELECT r.model_id FROM registry.robots r JOIN registry.organizations o ON o.id=r.org_id WHERE o.id=$1 AND o.is_demo AND r.id=$2',
        org,
        robot,
      );
      if (!rows.length)
        throw new Error(
          'Device seed requires the existing DEMO organization and R-001 fixture.',
        );
      const users = await tx.$queryRawUnsafe(
        'SELECT u.id FROM registry.users u JOIN registry.memberships m ON m.user_id=u.id WHERE u.id=$1 AND NOT u.disabled AND m.org_id=$2',
        userId,
        org,
      );
      if (!users.length)
        throw new Error(
          'Device seed requires an enabled user with DEMO membership.',
        );
      await tx.$queryRawUnsafe(
        'SELECT pg_advisory_xact_lock(hashtext($1)) IS NULL AS locked',
        org,
      );
      const model = rows[0].model_id;
      const fixtures = [
        [
          62,
          'Controller',
          'controller',
          'Ethernet',
          'control',
          'controller',
          null,
        ],
        ...Array.from({ length: 6 }, (_, i) => [
          17 + i,
          'Servo drive',
          'servo_drive',
          'EtherCAT',
          'joint_drive',
          `j${i + 1}`,
          'controller',
        ]),
        [
          31,
          'Encoder',
          'encoder',
          'BiSS-C',
          'position_feedback',
          'encoder_j1',
          'j1',
        ],
        [
          43,
          'Force torque sensor',
          'force_torque_sensor',
          'Ethernet',
          'force_torque',
          'tool_flange',
          'controller',
        ],
        [
          56,
          'Camera',
          'camera',
          'GigE',
          'image_capture',
          'tool_camera',
          'controller',
        ],
        [
          71,
          'Temperature sensor',
          'temperature_sensor',
          'I2C',
          'temperature',
          'cabinet',
          'controller',
        ],
        [
          87,
          'Spare servo drive',
          'servo_drive',
          'EtherCAT',
          'joint_drive',
          null,
          null,
        ],
        [
          88,
          'Retired servo drive',
          'servo_drive',
          'EtherCAT',
          'joint_drive',
          null,
          null,
        ],
      ];
      const seen = new Set();
      for (const [n, name, type, iface, cap, slot, parent] of fixtures) {
        if (slot) {
          if (parent && !seen.has(parent))
            throw new Error(
              'Slot hierarchy must be acyclic and parents must precede children.',
            );
          seen.add(slot);
          await tx.$executeRawUnsafe(
            'INSERT INTO registry.robot_component_slots(org_id,model_id,slot_key,label,parent_slot_key,allowed_types,allowed_interfaces,required_capabilities) VALUES($1,$2,$3,$4,$5,$6::text[],$7::text[],$8::text[]) ON CONFLICT DO NOTHING',
            org,
            model,
            slot,
            slot === 'tool_flange' ? 'Tool flange' : name + ' ' + slot,
            parent,
            [type],
            [iface],
            [cap],
          );
        }
        const inserted = await tx.$queryRawUnsafe(
          `INSERT INTO registry.devices(id,org_id,display_id,name,serial,type,interface,capabilities,specs,firmware,lifecycle,observed_health,last_seen_at,is_demo) VALUES($1,$2,$3,$4,$5,$6,$7,$8::text[],$9::jsonb,'v2.1.0',$10,$11,CASE WHEN $12 THEN now() WHEN $13 THEN now()-interval '1 day' ELSE NULL END,true) ON CONFLICT DO NOTHING RETURNING id`,
          uuid(n),
          org,
          `DEV-${String(n).padStart(3, '0')}`,
          name,
          n === 43 ? 'SN-FT-0008' : `DEMO-${type.toUpperCase()}-${n}`,
          type,
          iface,
          [cap],
          JSON.stringify(
            n === 43
              ? [
                  {
                    code: 'force_range',
                    label: 'Force range',
                    value: 500,
                    unit: 'N',
                  },
                  {
                    code: 'torque_range',
                    label: 'Torque range',
                    value: 50,
                    unit: 'N·m',
                  },
                  { code: 'weight', label: 'Weight', value: 0.82, unit: 'kg' },
                ]
              : [],
          ),
          n === 88 ? 'retired' : 'active',
          n === 43 ? 'warning' : n === 87 || n === 88 ? 'unknown' : 'healthy',
          n === 43,
          n !== 43 && n !== 87 && n !== 88,
        );
        if (!inserted.length) continue;
        if (slot)
          await tx.$executeRawUnsafe(
            'INSERT INTO registry.device_assignments(org_id,device_id,robot_id,model_id,slot_key,actor_id,reason) VALUES($1,$2,$3,$4,$5,$6,$7)',
            org,
            uuid(n),
            robot,
            model,
            slot,
            userId,
            'Development example: initial inventory assignment',
          );
        await tx.$executeRawUnsafe(
          "INSERT INTO registry.audit_events(org_id,actor_id,action,message,is_demo,resource_type,resource_id,safe_changes) VALUES($1,$2,'device.seeded','Development example: device fixture',true,'device',$3,$4::jsonb)",
          org,
          userId,
          uuid(n),
          JSON.stringify({ deviceId: uuid(n) }),
        );
        if ([43, 17, 31, 56].includes(n))
          await tx.$executeRawUnsafe(
            "INSERT INTO registry.device_services(org_id,device_id,kind,due_date,notes,actor_id) VALUES($1,$2,$3,(now() AT TIME ZONE 'UTC')::date+$4::int,'Development example service',$5)",
            org,
            uuid(n),
            n === 43 || n === 31
              ? 'calibration'
              : n === 17
                ? 'preventive_check'
                : 'cleaning',
            n === 43 ? -21 : n,
            userId,
          );
      }
      await tx.$executeRawUnsafe(
        'UPDATE registry.organizations SET next_device_number=greatest(next_device_number,89) WHERE id=$1',
        org,
      );
    },
    { timeout: 60000 },
  );
}
if (process.argv[1]?.endsWith('seed-devices.mjs')) {
  if (!process.env.DATABASE_URL || !process.env.DEMO_USER_ID)
    throw new Error('Set DATABASE_URL and DEMO_USER_ID.');
  const prisma = new PrismaClient({
    adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }),
  });
  try {
    await seedDevices(prisma, process.env.DEMO_USER_ID);
    console.log('Device demo fixtures ready; existing edits preserved.');
  } finally {
    await prisma.$disconnect();
  }
}
