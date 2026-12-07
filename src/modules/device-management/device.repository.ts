import { Injectable, NotFoundException } from '@nestjs/common';
import {
  DatabaseService,
  type DatabaseTransaction,
} from '../database/database.service.js';
import type { Actor } from '../auth/registry-auth.guard.js';
import type {
  CreateDeviceDto,
  CreateServiceDto,
  DevicePageQuery,
  DeviceQuery,
  ServiceQuery,
} from './dto/device.dto.js';
import type {
  DeviceResponseDto,
  DeviceServiceDto,
  DeviceDocumentDto,
  DeviceHistoryDto,
  DeviceSummaryDto,
  DevicePage,
} from './dto/device-response.dto.js';
import { dueFields, type SlotRule } from './device-rules.js';
const deviceSelect = `SELECT d.id,d.display_id AS "displayId",d.name,d.serial,d.type,d.interface,d.capabilities,d.specs,d.firmware,d.image_url AS "imageUrl",d.lifecycle,
 d.observed_health AS "observedHealth",d.last_seen_at AS "lastSeenAt",
 CASE WHEN d.last_seen_at IS NULL THEN 'unknown' WHEN d.last_seen_at<now()-interval '60 seconds' THEN 'disconnected' ELSE 'connected' END AS connectivity,
 CASE WHEN d.last_seen_at IS NULL OR d.last_seen_at<now()-interval '60 seconds' THEN 'unknown' ELSE d.observed_health END AS health,
 COALESCE(d.last_seen_at<now()-interval '60 seconds',false) AS stale,
 CASE WHEN a.id IS NULL THEN NULL ELSE jsonb_build_object('robotId',a.robot_id,'robotDisplayId',r.display_id,'slotKey',a.slot_key,'slotLabel',sl.label,'assignedAt',a.assigned_at) END AS assignment,
 (SELECT min(s.due_date)::text FROM registry.device_services s WHERE s.org_id=d.org_id AND s.device_id=d.id AND s.kind='calibration' AND s.status='scheduled') AS "calibrationDue",
 d.version,d.created_at AS "createdAt",d.updated_at AS "updatedAt",now() AS "asOf",d.is_demo AS demo
 FROM registry.devices d LEFT JOIN registry.device_assignments a ON a.org_id=d.org_id AND a.device_id=d.id AND a.ended_at IS NULL
 LEFT JOIN registry.robots r ON r.org_id=a.org_id AND r.id=a.robot_id
 LEFT JOIN registry.robot_component_slots sl ON sl.org_id=a.org_id AND sl.model_id=a.model_id AND sl.slot_key=a.slot_key`;
const serviceSelect = `SELECT s.id,s.device_id AS "deviceId",d.display_id AS "deviceDisplayId",d.name AS "deviceName",s.kind,s.due_date::text AS "dueDate",s.status,s.performed_at AS "performedAt",s.completed_at AS "completedAt",s.cancelled_at AS "cancelledAt",s.notes,s.reason,s.actor_id AS "actorId",s.version,s.created_at AS "createdAt",s.updated_at AS "updatedAt",now() AS "asOf",d.is_demo AS demo FROM registry.device_services s JOIN registry.devices d ON d.org_id=s.org_id AND d.id=s.device_id`;
function deviceDates(d: DeviceResponseDto): DeviceResponseDto {
  const { daysUntilDue, overdueDays } = dueFields(
    d.calibrationDue,
    new Date(d.asOf),
  );
  return Object.assign(d, { daysUntilDue, overdueDays });
}
function serviceDates(s: DeviceServiceDto): DeviceServiceDto {
  return Object.assign(
    s,
    dueFields(s.dueDate, new Date(s.asOf), s.status === 'scheduled'),
  );
}
export class DeviceStore {
  constructor(
    private readonly query: DatabaseTransaction['query'],
    readonly actor: Actor,
  ) {}
  private async rows<T>(sql: string, values: unknown[] = []): Promise<T[]> {
    return (await this.query<T>(sql, values)).rows;
  }
  async page<T>(
    sql: string,
    values: unknown[],
    q: DevicePageQuery,
    order: string,
  ): Promise<DevicePage<T>> {
    const [count] = await this.rows<{ total: number }>(
      `SELECT count(*)::int AS total FROM (${sql}) entries`,
      values,
    );
    const items = await this.rows<T>(
      `${sql} ORDER BY ${order} LIMIT $${values.length + 1} OFFSET $${values.length + 2}`,
      [...values, q.pageSize, (q.page - 1) * q.pageSize],
    );
    return { items, total: count!.total, page: q.page, pageSize: q.pageSize };
  }
  async device(id: string) {
    const [d] = await this.rows<DeviceResponseDto>(
      deviceSelect + ' WHERE d.org_id=$1 AND d.id=$2',
      [this.actor.orgId, id],
    );
    if (!d) throw new NotFoundException('Device not found.');
    return deviceDates(d);
  }
  async list(q: DeviceQuery, ids?: string[], limit?: number) {
    const values: unknown[] = [this.actor.orgId];
    const conditions = ['d.org_id=$1'];
    const add = (v: unknown, s: string) => {
      values.push(v);
      conditions.push(s.replaceAll('?', `$${values.length}`));
    };
    const escape = (s: string) => '%' + s.replace(/[\\%_]/g, '\\$&') + '%';
    if (q.q)
      add(
        escape(q.q),
        '(d.name ILIKE ? OR d.serial ILIKE ? OR d.display_id ILIKE ?)',
      );
    if (q.serial) add(escape(q.serial), 'd.serial ILIKE ?');
    if (q.robotId) add(q.robotId, 'a.robot_id=?');
    if (q.type) add(q.type, 'd.type=?');
    if (q.lifecycle) add(q.lifecycle, 'd.lifecycle=?');
    if (q.health)
      add(
        q.health,
        "(CASE WHEN d.last_seen_at IS NULL OR d.last_seen_at<now()-interval '60 seconds' THEN 'unknown' ELSE d.observed_health END)=?",
      );
    if (q.assignment === 'assigned') conditions.push('a.id IS NOT NULL');
    if (q.assignment === 'spare')
      conditions.push("a.id IS NULL AND d.lifecycle='active'");
    if (ids) add(ids, 'd.id=ANY(?::uuid[])');
    const order =
      q.sort === 'displayId:desc'
        ? '"displayId" DESC,d.id'
        : q.sort === 'calibrationDue:asc'
          ? '"calibrationDue" ASC NULLS LAST,d.id'
          : q.sort === 'calibrationDue:desc'
            ? '"calibrationDue" DESC NULLS LAST,d.id'
            : '"displayId" ASC,d.id';
    const result = await this.page<DeviceResponseDto>(
      deviceSelect + ' WHERE ' + conditions.join(' AND '),
      values,
      limit ? { page: 1, pageSize: limit } : q,
      order,
    );
    return { ...result, items: result.items.map(deviceDates) };
  }
  async summary(): Promise<DeviceSummaryDto> {
    const [r] = await this.rows<DeviceSummaryDto>(
      `SELECT count(*)::int AS total,count(*) FILTER(WHERE a.id IS NOT NULL)::int AS assigned,count(*) FILTER(WHERE a.id IS NULL AND d.lifecycle='active')::int AS spare,count(*) FILTER(WHERE d.lifecycle='retired')::int AS retired,count(*) FILTER(WHERE d.lifecycle='active' AND EXISTS(SELECT 1 FROM registry.device_services s WHERE s.org_id=d.org_id AND s.device_id=d.id AND s.status='scheduled' AND s.due_date<=(now() AT TIME ZONE 'UTC')::date))::int AS "serviceDue",now() AS "asOf",$2::boolean AS demo FROM registry.devices d LEFT JOIN registry.device_assignments a ON a.org_id=d.org_id AND a.device_id=d.id AND a.ended_at IS NULL WHERE d.org_id=$1`,
      [this.actor.orgId, this.actor.demo],
    );
    return r!;
  }
  async robot(id: string) {
    const [r] = await this.rows<{
      id: string;
      modelId: string;
      lifecycle: string;
    }>(
      'SELECT id,model_id AS "modelId",lifecycle FROM registry.robots WHERE org_id=$1 AND id=$2',
      [this.actor.orgId, id],
    );
    if (!r) throw new NotFoundException('Robot not found.');
    return r;
  }
  async slotPage(
    robotId: string,
    modelId: string,
    q: DevicePageQuery,
    slotKey?: string,
  ) {
    return this.page<SlotRule>(
      `SELECT s.slot_key AS "slotKey",s.label,s.parent_slot_key AS "parentSlotKey",s.allowed_types AS "allowedTypes",s.allowed_interfaces AS "allowedInterfaces",s.required_capabilities AS "requiredCapabilities",a.device_id AS "occupiedByDeviceId" FROM registry.robot_component_slots s LEFT JOIN registry.device_assignments a ON a.org_id=s.org_id AND a.model_id=s.model_id AND a.slot_key=s.slot_key AND a.robot_id=$2 AND a.ended_at IS NULL WHERE s.org_id=$1 AND s.model_id=$3 AND ($4::text IS NULL OR s.slot_key=$4)`,
      [this.actor.orgId, robotId, modelId, slotKey ?? null],
      q,
      's.slot_key',
    );
  }
  async slots(robotId: string, modelId: string, slotKey: string) {
    return (
      await this.slotPage(robotId, modelId, { page: 1, pageSize: 1 }, slotKey)
    ).items;
  }
  async create(d: CreateDeviceDto) {
    const [number] = await this.rows<{ n: number }>(
      'UPDATE registry.organizations SET next_device_number=next_device_number+1 WHERE id=$1 RETURNING next_device_number-1 AS n',
      [this.actor.orgId],
    );
    const [r] = await this.rows<{ id: string }>(
      `INSERT INTO registry.devices(org_id,display_id,name,serial,type,interface,capabilities,specs,firmware,image_url,is_demo) VALUES($1,$2,$3,$4,$5,$6,$7::text[],$8::jsonb,$9,$10,$11) RETURNING id`,
      [
        this.actor.orgId,
        `DEV-${String(number!.n).padStart(3, '0')}`,
        d.name,
        d.serial,
        d.type,
        d.interface,
        d.capabilities ?? [],
        JSON.stringify(d.specs ?? []),
        d.firmware ?? null,
        d.imageUrl ?? null,
        this.actor.demo,
      ],
    );
    return r!.id;
  }
  async edit(id: string, d: CreateDeviceDto) {
    await this.query(
      `UPDATE registry.devices SET name=$3,serial=$4,type=$5,interface=$6,capabilities=$7::text[],specs=$8::jsonb,firmware=$9,image_url=$10 WHERE org_id=$1 AND id=$2`,
      [
        this.actor.orgId,
        id,
        d.name,
        d.serial,
        d.type,
        d.interface,
        d.capabilities ?? [],
        JSON.stringify(d.specs ?? []),
        d.firmware ?? null,
        d.imageUrl ?? null,
      ],
    );
  }
  async bump(id: string) {
    await this.query(
      'UPDATE registry.devices SET version=version+1,updated_at=now() WHERE org_id=$1 AND id=$2',
      [this.actor.orgId, id],
    );
  }
  async retire(id: string) {
    await this.query(
      "UPDATE registry.devices SET lifecycle='retired' WHERE org_id=$1 AND id=$2",
      [this.actor.orgId, id],
    );
  }
  async openServices(id: string) {
    return (
      (
        await this.rows(
          "SELECT id FROM registry.device_services WHERE org_id=$1 AND device_id=$2 AND status='scheduled' LIMIT 1",
          [this.actor.orgId, id],
        )
      ).length > 0
    );
  }
  async closeAssignment(id: string) {
    await this.query(
      'UPDATE registry.device_assignments SET ended_at=now() WHERE org_id=$1 AND device_id=$2 AND ended_at IS NULL',
      [this.actor.orgId, id],
    );
  }
  async assign(
    id: string,
    robotId: string,
    modelId: string,
    slotKey: string,
    reason: string,
  ) {
    await this.query(
      'INSERT INTO registry.device_assignments(org_id,device_id,robot_id,model_id,slot_key,actor_id,reason) VALUES($1,$2,$3,$4,$5,$6,$7)',
      [
        this.actor.orgId,
        id,
        robotId,
        modelId,
        slotKey,
        this.actor.userId,
        reason,
      ],
    );
  }
  async audit(
    id: string,
    action: string,
    message: string,
    resourceType = 'device',
    deviceId = id,
    changes: Record<string, string> = {},
  ) {
    await this.query(
      'INSERT INTO registry.audit_events(org_id,actor_id,action,message,is_demo,resource_type,resource_id,safe_changes) VALUES($1,$2,$3,$4,$5,$6,$7,$8::jsonb)',
      [
        this.actor.orgId,
        this.actor.userId,
        action,
        message,
        this.actor.demo,
        resourceType,
        id,
        JSON.stringify({ ...changes, deviceId }),
      ],
    );
  }
  async history(id: string, q: DevicePageQuery) {
    await this.device(id);
    return this.page<DeviceHistoryDto>(
      `SELECT id,resource_type AS "resourceType",resource_id AS "resourceId",actor_id AS "actorId",action,message,safe_changes AS "safeChanges",request_id AS "requestId",occurred_at AS "occurredAt",is_demo AS demo FROM registry.audit_events WHERE org_id=$1 AND ((resource_type='device' AND resource_id=$2) OR (resource_type='device_service' AND safe_changes->>'deviceId'=$2::text))`,
      [this.actor.orgId, id],
      q,
      'occurred_at DESC,id DESC',
    );
  }
  async documents(id: string, q: DevicePageQuery) {
    await this.device(id);
    return this.page<DeviceDocumentDto>(
      'SELECT id,kind,title,CASE WHEN is_demo THEN NULL ELSE url END AS url,issued_on::text AS "issuedOn",expires_on::text AS "expiresOn",is_demo AS demo FROM registry.device_documents WHERE org_id=$1 AND device_id=$2',
      [this.actor.orgId, id],
      q,
      'id',
    );
  }
  async services(q: ServiceQuery) {
    const values: unknown[] = [this.actor.orgId],
      where = ['s.org_id=$1'];
    const add = (v: unknown, s: string) => {
      values.push(v);
      where.push(s.replaceAll('?', `$${values.length}`));
    };
    if (q.deviceId) add(q.deviceId, 's.device_id=?');
    if (q.robotId)
      add(
        q.robotId,
        'EXISTS(SELECT 1 FROM registry.device_assignments a WHERE a.org_id=s.org_id AND a.device_id=s.device_id AND a.robot_id=? AND a.ended_at IS NULL)',
      );
    if (q.kind) add(q.kind, 's.kind=?');
    if (q.status) add(q.status, 's.status=?');
    if (q.dueFrom) add(q.dueFrom, 's.due_date>=?::date');
    if (q.dueTo) add(q.dueTo, 's.due_date<=?::date');
    const result = await this.page<DeviceServiceDto>(
      serviceSelect + ' WHERE ' + where.join(' AND '),
      values,
      q,
      's.due_date,s.id',
    );
    return { ...result, items: result.items.map(serviceDates) };
  }
  async service(id: string) {
    const [s] = await this.rows<DeviceServiceDto>(
      serviceSelect + ' WHERE s.org_id=$1 AND s.id=$2',
      [this.actor.orgId, id],
    );
    if (!s) throw new NotFoundException('Service not found.');
    return serviceDates(s);
  }
  async createService(d: CreateServiceDto) {
    const [s] = await this.rows<{ id: string }>(
      'INSERT INTO registry.device_services(org_id,device_id,kind,due_date,notes,actor_id) VALUES($1,$2,$3,$4::date,$5,$6) RETURNING id',
      [
        this.actor.orgId,
        d.deviceId,
        d.kind,
        d.dueDate,
        d.notes ?? null,
        this.actor.userId,
      ],
    );
    return s!.id;
  }
  async editService(id: string, dueDate: string, notes: string | null) {
    await this.query(
      'UPDATE registry.device_services SET due_date=$3::date,notes=$4,actor_id=$5,version=version+1,updated_at=now() WHERE org_id=$1 AND id=$2',
      [this.actor.orgId, id, dueDate, notes, this.actor.userId],
    );
  }
  async finishService(
    id: string,
    status: 'completed' | 'cancelled',
    notes: string | null,
    performedAt: string | null,
    reason: string | null,
  ) {
    await this.query(
      `UPDATE registry.device_services SET status=$3,notes=$4,performed_at=$5::timestamptz,reason=$6,actor_id=$7,completed_at=CASE WHEN $3='completed' THEN now() END,cancelled_at=CASE WHEN $3='cancelled' THEN now() END,version=version+1,updated_at=now() WHERE org_id=$1 AND id=$2`,
      [
        this.actor.orgId,
        id,
        status,
        notes,
        performedAt,
        reason,
        this.actor.userId,
      ],
    );
  }
  async prior(operation: string, key: string) {
    return (
      await this.rows<{ payloadHash: string; response: unknown }>(
        'SELECT payload_hash AS "payloadHash",response FROM registry.idempotency_keys WHERE org_id=$1 AND actor_id=$2 AND operation=$3 AND key=$4 AND created_at>=now()-interval \'24 hours\'',
        [this.actor.orgId, this.actor.userId, operation, key],
      )
    )[0];
  }
  async saveReplay(
    operation: string,
    key: string,
    hash: string,
    response: unknown,
  ) {
    await this.query(
      'INSERT INTO registry.idempotency_keys(org_id,actor_id,operation,key,payload_hash,response) VALUES($1,$2,$3,$4,$5,$6::jsonb) ON CONFLICT(org_id,actor_id,operation,key) DO UPDATE SET payload_hash=excluded.payload_hash,response=excluded.response,created_at=now()',
      [
        this.actor.orgId,
        this.actor.userId,
        operation,
        key,
        hash,
        JSON.stringify(response),
      ],
    );
  }
}
@Injectable()
export class DeviceRepository {
  constructor(private readonly db: DatabaseService) {}
  read(actor: Actor) {
    return new DeviceStore(
      async <T>(sql: string, values: unknown[] = []) => ({
        rows: await this.db.query<T>(sql, values),
        rowCount: 0,
      }),
      actor,
    );
  }
  transaction<T>(actor: Actor, work: (store: DeviceStore) => Promise<T>) {
    return this.db.transaction(async (tx) => {
      // Same organization lock as Registry archive; deterministic and protects cross-feature races.
      await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [
        actor.orgId,
      ]);
      return work(new DeviceStore(tx.query.bind(tx), actor));
    });
  }
}
