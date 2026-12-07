import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  PayloadTooLargeException,
  ServiceUnavailableException,
  UnprocessableEntityException,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import type { DatabaseTransaction } from '../database/database.service.js';
import { parse } from 'csv-parse/sync';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { DatabaseService } from '../database/database.service.js';
import type { Actor, Role } from '../auth/registry-auth.guard.js';
import {
  RegistryRepository,
  robotFilter,
  robotSelect,
} from './registry.repository.js';
import {
  RegisterRobotDto,
  type AssignGroupsDto,
  type AuditDto,
  type AuditQuery,
  type CertificateRequestDto,
  type EditGroupDto,
  type EditRobotDto,
  type ExportQuery,
  type GroupDto,
  type GroupResponseDto,
  type NotificationDto,
  type NotificationQuery,
  type OperationDto,
  type PageQuery,
  type PreviewDto,
  type ReasonDto,
  type RequestDto,
  type RequestQuery,
  type RobotDto,
  type RobotQuery,
  type SearchQuery,
  type SearchResultDto,
  type SummaryDto,
  type VerifyDto,
} from './dto/registry.dto.js';

const ranks: Record<Role, number> = {
  viewer: 0,
  operator: 1,
  administrator: 2,
};
const operationSelect =
  'SELECT id,robot_id AS "robotId",kind,status,error_code AS "errorCode",is_demo AS demo,created_at AS "createdAt" FROM registry.certificate_operations';
@Injectable()
export class RegistryService implements OnModuleInit, OnModuleDestroy {
  private timer: ReturnType<typeof setInterval> | undefined;
  private cleanupTimer: ReturnType<typeof setInterval> | undefined;
  private workerBusy = false;
  constructor(
    private readonly db: DatabaseService,
    private readonly repo: RegistryRepository,
  ) {}
  onModuleInit() {
    if (process.env.DATABASE_URL) {
      const cleanup = () => {
        void this.db
          .query('DELETE FROM registry.import_batches WHERE expires_at<=now()')
          .catch(() => {
            /* Retry on the next maintenance poll after database recovery. */
          });
      };
      cleanup();
      this.cleanupTimer = setInterval(cleanup, 60000);
      this.cleanupTimer.unref();
    }
    if (process.env.REGISTRY_DEMO === 'true' && process.env.DATABASE_URL) {
      this.timer = setInterval(() => {
        void this.tickDemo();
      }, 2000);
      this.timer.unref();
      void this.tickDemo();
    }
  }
  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
    if (this.cleanupTimer) clearInterval(this.cleanupTimer);
  }
  private allow(a: Actor, role: Role) {
    if (ranks[a.role] < ranks[role])
      throw new ForbiddenException(
        `This operation requires ${role} permission.`,
      );
  }
  private demo(a: Actor) {
    if (!a.demo || process.env.REGISTRY_DEMO !== 'true')
      throw new ServiceUnavailableException(
        'No real device certificate provider is configured. Synthetic operations require a demo organization and REGISTRY_DEMO=true.',
      );
  }
  private async mutation<T>(
    a: Actor,
    role: Role,
    operation: string,
    payload: unknown,
    key: string | undefined,
    work: (c: DatabaseTransaction) => Promise<T>,
    requireKey = false,
  ): Promise<T> {
    this.allow(a, role);
    if (requireKey && !key)
      throw new BadRequestException('Idempotency-Key header is required.');
    if (key && !/^[A-Za-z0-9_-]{8,128}$/.test(key))
      throw new BadRequestException('Invalid Idempotency-Key.');
    return this.db.transaction(async (c) => {
      await c.query('SELECT pg_advisory_xact_lock(hashtext($1))', [a.orgId]);
      const hash = createHash('sha256')
        .update(JSON.stringify(payload))
        .digest('hex');
      if (key) {
        await c.query(
          "DELETE FROM registry.idempotency_keys WHERE org_id=$1 AND created_at<now()-interval '24 hours'",
          [a.orgId],
        );
        const prior = (
          await c.query<{ payload_hash: string; response: T }>(
            'SELECT payload_hash,response FROM registry.idempotency_keys WHERE org_id=$1 AND actor_id=$2 AND operation=$3 AND key=$4',
            [a.orgId, a.userId, operation, key],
          )
        ).rows[0];
        if (prior) {
          if (prior.payload_hash !== hash)
            throw new ConflictException(
              'Idempotency key was already used with different input.',
            );
          return prior.response;
        }
      }
      const result = await work(c);
      if (key)
        await c.query(
          'INSERT INTO registry.idempotency_keys(org_id,actor_id,operation,key,payload_hash,response) VALUES($1,$2,$3,$4,$5,$6::jsonb)',
          [a.orgId, a.userId, operation, key, hash, JSON.stringify(result)],
        );
      return result;
    });
  }
  private async audit(
    c: DatabaseTransaction,
    a: Actor,
    robotId: string | null,
    action: string,
    message: string,
    resourceId: string | null = robotId,
  ) {
    await c.query(
      'INSERT INTO registry.audit_events(org_id,robot_id,actor_id,action,message,is_demo,resource_type,resource_id,safe_changes) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb)',
      [
        a.orgId,
        robotId,
        a.userId,
        action,
        message,
        a.demo,
        action.startsWith('group.') ? 'group' : 'robot',
        resourceId,
        JSON.stringify({ summary: message }),
      ],
    );
  }
  private async version(
    c: DatabaseTransaction,
    a: Actor,
    id: string,
    version: number,
  ) {
    const r = await this.repo.robot(a.orgId, id, c);
    if (r.version !== version)
      throw new ConflictException(
        'This robot changed. Reload and review your changes.',
      );
    return r;
  }
  private async activate(c: DatabaseTransaction, orgId: string, id: string) {
    await c.query(
      `UPDATE registry.robots r SET lifecycle='active' WHERE r.org_id=$1 AND r.id=$2 AND r.lifecycle='pending' AND verified_at IS NOT NULL AND site_id IS NOT NULL AND EXISTS(SELECT 1 FROM registry.registration_requests q WHERE q.org_id=r.org_id AND q.robot_id=r.id AND q.status='approved') AND EXISTS(SELECT 1 FROM registry.robot_certificates c WHERE c.org_id=r.org_id AND c.robot_id=r.id AND c.revoked_at IS NULL AND c.expires_at>now())`,
      [orgId, id],
    );
  }
  async me(a: Actor) {
    const orgs = await this.db.query<{
      orgId: string;
      name: string;
      role: Role;
      demo: boolean;
    }>(
      'SELECT o.id AS "orgId",o.name,m.role,o.is_demo AS demo FROM registry.memberships m JOIN registry.organizations o ON o.id=m.org_id WHERE m.user_id=$1 ORDER BY o.name,o.id',
      [a.userId],
    );
    const permissions = ['read', 'export'];
    if (ranks[a.role] >= ranks.operator)
      permissions.push('register', 'edit', 'import', 'manageGroups');
    if (a.role === 'administrator')
      permissions.push(
        'reviewRequests',
        'verifyIdentity',
        'manageCertificates',
        'archive',
      );
    return {
      ...a,
      orgs,
      activeMembership: orgs.find((org) => org.orgId === a.orgId)!,
      permissions,
      devicePermissions: [
        'read',
        ...(a.role !== 'viewer'
          ? ['export', 'create', 'edit', 'assign', 'manageServices']
          : []),
        ...(a.role === 'administrator' ? ['retire'] : []),
      ],
    };
  }
  list(a: Actor, q: RobotQuery) {
    return this.repo.list(a.orgId, q);
  }
  robot(a: Actor, id: string) {
    return this.repo.robot(a.orgId, id);
  }
  async summary(a: Actor): Promise<SummaryDto> {
    const [r] = await this.db.query<SummaryDto>(
      `SELECT count(*)::int AS total,count(*) FILTER(WHERE lifecycle='active')::int AS active,count(*) FILTER(WHERE lifecycle='pending')::int AS pending,count(*) FILTER(WHERE lifecycle='retired')::int AS retired,(SELECT count(*)::int FROM registry.groups WHERE org_id=$1) AS "groupCount",(SELECT count(*)::int FROM registry.registration_requests WHERE org_id=$1 AND status='pending') AS "pendingRequestCount",now() AS "asOf",$2::boolean AS demo FROM registry.robots WHERE org_id=$1`,
      [a.orgId, a.demo],
    );
    return r;
  }
  async catalog(
    a: Actor,
    kind: 'robot-models' | 'owners' | 'sites',
    q: PageQuery,
  ) {
    const table = kind === 'robot-models' ? 'robot_models' : kind;
    const columns =
      kind === 'sites'
        ? 'id,plant_name AS "plantName",line_name AS "lineName"'
        : kind === 'robot-models'
          ? 'id,name,type,capabilities'
          : 'id,name';
    const search =
      kind === 'sites' ? "plant_name || ' / ' || line_name" : 'name';
    const pattern = `%${q.q?.trim().replace(/[\\%_]/g, '\\$&') ?? ''}%`;
    const [{ count }] = await this.db.query<{ count: string }>(
      `SELECT count(*) FROM registry.${table} WHERE org_id=$1 AND (${search}) ILIKE $2`,
      [a.orgId, pattern],
    );
    const items = await this.db.query(
      `SELECT ${columns} FROM registry.${table} WHERE org_id=$1 AND (${search}) ILIKE $2 ORDER BY ${search},id LIMIT $3 OFFSET $4`,
      [a.orgId, pattern, q.pageSize, (q.page - 1) * q.pageSize],
    );
    return { items, total: Number(count), page: q.page, pageSize: q.pageSize };
  }
  private async insertRobot(
    c: DatabaseTransaction,
    a: Actor,
    d: RegisterRobotDto,
  ) {
    const [{ number }] = (
      await c.query<{ number: number }>(
        'UPDATE registry.organizations SET next_robot_number=next_robot_number+1 WHERE id=$1 RETURNING next_robot_number-1 AS number',
        [a.orgId],
      )
    ).rows;
    const id = randomUUID();
    await c.query(
      `INSERT INTO registry.robots(id,org_id,display_id,name,serial,model_id,owner_id,site_id,tags,assigned_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,CASE WHEN $8::uuid IS NULL THEN NULL ELSE now() END)`,
      [
        id,
        a.orgId,
        `R-${String(number).padStart(3, '0')}`,
        d.name,
        d.serial,
        d.modelId,
        d.ownerId,
        d.siteId ?? null,
        d.tags ?? [],
      ],
    );
    await c.query(
      'INSERT INTO registry.registration_requests(org_id,robot_id,requested_by,snapshot) VALUES($1,$2,$3,$4::jsonb)',
      [a.orgId, id, a.userId, JSON.stringify(d)],
    );
    await this.audit(
      c,
      a,
      id,
      'robot.registered',
      `Registered ${d.name} (${d.serial})`,
    );
    await c.query(
      "INSERT INTO registry.notifications(org_id,user_id,robot_id,message) SELECT org_id,user_id,$2,$3 FROM registry.memberships WHERE org_id=$1 AND role='administrator'",
      [a.orgId, id, `Registration request for ${d.name} requires review.`],
    );
    return id;
  }
  register(a: Actor, d: RegisterRobotDto, key?: string) {
    return this.mutation(
      a,
      'operator',
      'register',
      d,
      key,
      async (c) => this.repo.robot(a.orgId, await this.insertRobot(c, a, d), c),
      true,
    );
  }
  edit(a: Actor, id: string, d: EditRobotDto) {
    return this.mutation(
      a,
      'operator',
      `edit:${id}`,
      d,
      undefined,
      async (c) => {
        const r = await this.version(c, a, id, d.version);
        if (r.lifecycle === 'retired')
          throw new ConflictException('Retired robots cannot be edited.');
        if (
          r.lifecycle === 'active' &&
          ((d.serial !== undefined && d.serial !== r.serial) ||
            (d.modelId !== undefined && d.modelId !== r.model.id))
        )
          throw new ConflictException(
            'Serial and model can only change while pending.',
          );
        if (
          d.modelId !== undefined &&
          d.modelId !== r.model.id &&
          (
            await c.query(
              'SELECT id FROM registry.device_assignments WHERE org_id=$1 AND robot_id=$2 AND ended_at IS NULL LIMIT 1',
              [a.orgId, id],
            )
          ).rowCount
        )
          throw new ConflictException(
            'Unassign all devices before changing the robot model.',
          );
        const identityChanged =
          (d.serial !== undefined && d.serial !== r.serial) ||
          (d.modelId !== undefined && d.modelId !== r.model.id);
        if (identityChanged) {
          const real = await c.query(
            'SELECT id FROM registry.robot_certificates WHERE org_id=$1 AND robot_id=$2 AND is_demo=false AND revoked_at IS NULL',
            [a.orgId, id],
          );
          if (real.rowCount)
            throw new ServiceUnavailableException(
              'Real certificate revocation provider is not configured.',
            );
          // Verification and credentials describe the old physical identity.
          await c.query(
            'UPDATE registry.robots SET verified_at=NULL,verified_by=NULL WHERE org_id=$1 AND id=$2',
            [a.orgId, id],
          );
          await c.query(
            'UPDATE registry.robot_certificates SET revoked_at=now() WHERE org_id=$1 AND robot_id=$2 AND revoked_at IS NULL',
            [a.orgId, id],
          );
          await c.query(
            "UPDATE registry.certificate_operations SET status='failed',error_code='IDENTITY_CHANGED' WHERE org_id=$1 AND robot_id=$2 AND status IN ('queued','processing')",
            [a.orgId, id],
          );
        }
        const site = d.siteId === undefined ? (r.site?.id ?? null) : d.siteId;
        await c.query(
          `UPDATE registry.robots SET name=$3,serial=$4,model_id=$5,owner_id=$6,site_id=$7,tags=$8,assigned_at=CASE WHEN $7::uuid IS NULL THEN NULL WHEN site_id IS DISTINCT FROM $7 THEN now() ELSE assigned_at END,version=version+1,updated_at=now() WHERE org_id=$1 AND id=$2`,
          [
            a.orgId,
            id,
            d.name ?? r.name,
            d.serial ?? r.serial,
            d.modelId ?? r.model.id,
            d.ownerId ?? r.owner.id,
            site,
            d.tags ?? r.tags,
          ],
        );
        await this.activate(c, a.orgId, id);
        await this.audit(
          c,
          a,
          id,
          'robot.edited',
          `Updated identity for ${r.displayId}`,
        );
        return this.repo.robot(a.orgId, id, c);
      },
    );
  }
  archive(a: Actor, id: string, d: ReasonDto, key?: string) {
    return this.mutation(
      a,
      'administrator',
      `archive:${id}`,
      d,
      key,
      async (c) => {
        const r = await this.version(c, a, id, d.version);
        if (r.lifecycle === 'retired')
          throw new ConflictException('Robot is already retired.');
        if (
          (
            await c.query(
              'SELECT id FROM registry.device_assignments WHERE org_id=$1 AND robot_id=$2 AND ended_at IS NULL LIMIT 1',
              [a.orgId, id],
            )
          ).rowCount
        )
          throw new ConflictException(
            'Unassign all devices before archiving this robot.',
          );
        const real = (
          await c.query(
            'SELECT id FROM registry.robot_certificates WHERE org_id=$1 AND robot_id=$2 AND is_demo=false AND revoked_at IS NULL',
            [a.orgId, id],
          )
        ).rowCount;
        if (real)
          throw new ServiceUnavailableException(
            'Real certificate revocation provider is not configured.',
          );
        await c.query(
          "UPDATE registry.robots SET lifecycle='retired',archived_at=now(),demo_online=false,version=version+1,updated_at=now() WHERE org_id=$1 AND id=$2",
          [a.orgId, id],
        );
        await c.query(
          'UPDATE registry.robot_certificates SET revoked_at=now() WHERE org_id=$1 AND robot_id=$2 AND revoked_at IS NULL',
          [a.orgId, id],
        );
        await c.query(
          "UPDATE registry.registration_requests SET status='rejected',reason=$3,decided_by=$4,decided_at=now(),version=version+1 WHERE org_id=$1 AND robot_id=$2 AND status='pending'",
          [a.orgId, id, `Archived: ${d.reason}`, a.userId],
        );
        await c.query(
          "UPDATE registry.certificate_operations SET status='failed',error_code='ROBOT_ARCHIVED' WHERE org_id=$1 AND robot_id=$2 AND status IN ('queued','processing')",
          [a.orgId, id],
        );
        await this.audit(
          c,
          a,
          id,
          'robot.archived',
          `Archived ${r.displayId}: ${d.reason}`,
        );
        return this.repo.robot(a.orgId, id, c);
      },
      true,
    );
  }
  async groups(a: Actor, q: PageQuery) {
    const args = [a.orgId, `%${q.q?.trim().replace(/[\\%_]/g, '\\$&') ?? ''}%`];
    const [{ count }] = await this.db.query<{ count: string }>(
      'SELECT count(*) FROM registry.groups WHERE org_id=$1 AND name ILIKE $2',
      args,
    );
    const items = await this.db.query<GroupResponseDto>(
      `SELECT g.id,g.name,g.description,g.version,(SELECT count(*)::int FROM registry.robot_groups rg WHERE rg.org_id=g.org_id AND rg.group_id=g.id) AS "memberCount" FROM registry.groups g WHERE g.org_id=$1 AND g.name ILIKE $2 ORDER BY name,id LIMIT $3 OFFSET $4`,
      [...args, q.pageSize, (q.page - 1) * q.pageSize],
    );
    return { items, total: Number(count), page: q.page, pageSize: q.pageSize };
  }
  createGroup(a: Actor, d: GroupDto) {
    return this.mutation(
      a,
      'operator',
      'group.create',
      d,
      undefined,
      async (c) => {
        const [g] = (
          await c.query<GroupResponseDto>(
            'INSERT INTO registry.groups(org_id,name,description) VALUES($1,$2,$3) RETURNING id,name,description,version,0 AS "memberCount"',
            [a.orgId, d.name, d.description ?? null],
          )
        ).rows;
        await this.audit(
          c,
          a,
          null,
          'group.created',
          `Created group ${g.name}`,
          g.id,
        );
        return g;
      },
    );
  }
  editGroup(a: Actor, id: string, d: EditGroupDto) {
    return this.mutation(
      a,
      'operator',
      `group.edit:${id}`,
      d,
      undefined,
      async (c) => {
        const [g] = (
          await c.query<GroupResponseDto>(
            'SELECT id,name,description,version FROM registry.groups WHERE org_id=$1 AND id=$2',
            [a.orgId, id],
          )
        ).rows;
        if (!g) throw new NotFoundException('Group not found.');
        if (g.version !== d.version)
          throw new ConflictException('Group changed. Reload it.');
        const [updated] = (
          await c.query<GroupResponseDto>(
            'UPDATE registry.groups g SET name=$3,description=$4,version=version+1 WHERE org_id=$1 AND id=$2 RETURNING id,name,description,version,(SELECT count(*)::int FROM registry.robot_groups rg WHERE rg.org_id=g.org_id AND rg.group_id=g.id) AS "memberCount"',
            [
              a.orgId,
              id,
              d.name ?? g.name,
              d.description === undefined ? g.description : d.description,
            ],
          )
        ).rows;
        await this.audit(
          c,
          a,
          null,
          'group.edited',
          `Updated group ${updated.name}`,
          id,
        );
        return updated;
      },
    );
  }
  deleteGroup(a: Actor, id: string, version: number) {
    return this.mutation(
      a,
      'operator',
      `group.delete:${id}`,
      version,
      undefined,
      async (c) => {
        const [g] = (
          await c.query<{ name: string; version: number }>(
            'SELECT name,version FROM registry.groups WHERE org_id=$1 AND id=$2',
            [a.orgId, id],
          )
        ).rows;
        if (!g) throw new NotFoundException('Group not found.');
        if (g.version !== version)
          throw new ConflictException('Group changed. Reload it.');
        if (
          (
            await c.query(
              'SELECT 1 FROM registry.robot_groups WHERE org_id=$1 AND group_id=$2 LIMIT 1',
              [a.orgId, id],
            )
          ).rowCount
        )
          throw new ConflictException(
            'Remove all robot assignments before deleting this group.',
          );
        await c.query('DELETE FROM registry.groups WHERE org_id=$1 AND id=$2', [
          a.orgId,
          id,
        ]);
        await this.audit(
          c,
          a,
          null,
          'group.deleted',
          `Deleted group ${g.name}`,
          id,
        );
        return { deleted: true };
      },
    );
  }
  assignGroups(a: Actor, id: string, d: AssignGroupsDto) {
    return this.mutation(
      a,
      'operator',
      `groups:${id}`,
      d,
      undefined,
      async (c) => {
        const r = await this.version(c, a, id, d.version);
        if (r.lifecycle === 'retired')
          throw new ConflictException(
            'Retired robot assignments cannot change.',
          );
        if (
          (
            await c.query(
              'SELECT id FROM registry.groups WHERE org_id=$1 AND id=ANY($2::uuid[])',
              [a.orgId, d.groupIds],
            )
          ).rowCount !== d.groupIds.length
        )
          throw new BadRequestException('One or more groups are unavailable.');
        await c.query(
          'DELETE FROM registry.robot_groups WHERE org_id=$1 AND robot_id=$2',
          [a.orgId, id],
        );
        for (const gid of d.groupIds)
          await c.query(
            'INSERT INTO registry.robot_groups(org_id,robot_id,group_id) VALUES($1,$2,$3)',
            [a.orgId, id, gid],
          );
        await c.query(
          'UPDATE registry.robots SET version=version+1,updated_at=now() WHERE org_id=$1 AND id=$2',
          [a.orgId, id],
        );
        await this.audit(
          c,
          a,
          id,
          'robot.groups',
          `Updated group assignments for ${r.displayId}`,
        );
        return this.repo.robot(a.orgId, id, c);
      },
    );
  }
  async requests(a: Actor, q: RequestQuery) {
    const args = [a.orgId, q.status ?? null];
    const where = 'q.org_id=$1 AND ($2::text IS NULL OR q.status=$2)';
    const [{ count }] = await this.db.query<{ count: string }>(
      `SELECT count(*) FROM registry.registration_requests q WHERE ${where}`,
      args,
    );
    const items = await this.db.query<RequestDto>(
      `SELECT q.id,q.robot_id AS "robotId",r.name AS "robotName",r.display_id AS "displayId",q.status,q.requested_by AS "requestedBy",q.requested_at AS "requestedAt",q.reason,q.version,q.decided_by AS "decidedBy",q.decided_at AS "decidedAt" FROM registry.registration_requests q JOIN registry.robots r ON r.id=q.robot_id AND r.org_id=q.org_id WHERE ${where} ORDER BY requested_at DESC,q.id DESC LIMIT $3 OFFSET $4`,
      [...args, q.pageSize, (q.page - 1) * q.pageSize],
    );
    return { items, total: Number(count), page: q.page, pageSize: q.pageSize };
  }
  decideRequest(
    a: Actor,
    id: string,
    version: number,
    approved: boolean,
    reason: string | undefined,
    key?: string,
  ) {
    return this.mutation(
      a,
      'administrator',
      `request:${id}`,
      { version, approved, reason },
      key,
      async (c) => {
        const [req] = (
          await c.query<{ robot_id: string; status: string; version: number }>(
            'SELECT robot_id,status,version FROM registry.registration_requests WHERE org_id=$1 AND id=$2',
            [a.orgId, id],
          )
        ).rows;
        if (!req) throw new NotFoundException('Request not found.');
        if (req.status !== 'pending' || req.version !== version)
          throw new ConflictException(
            'This request was already reviewed or changed.',
          );
        const r = await this.repo.robot(a.orgId, req.robot_id, c);
        if (r.lifecycle === 'retired')
          throw new ConflictException('Retired robot cannot be approved.');
        await c.query(
          'UPDATE registry.registration_requests SET status=$3,reason=$4,decided_by=$5,decided_at=now(),version=version+1 WHERE org_id=$1 AND id=$2',
          [
            a.orgId,
            id,
            approved ? 'approved' : 'rejected',
            reason ?? null,
            a.userId,
          ],
        );
        await c.query(
          'UPDATE registry.robots SET version=version+1,updated_at=now() WHERE org_id=$1 AND id=$2',
          [a.orgId, req.robot_id],
        );
        await this.activate(c, a.orgId, req.robot_id);
        await this.audit(
          c,
          a,
          req.robot_id,
          approved ? 'registration.approved' : 'registration.rejected',
          approved
            ? 'Registration request approved'
            : `Registration rejected: ${reason}`,
        );
        return this.repo.robot(a.orgId, req.robot_id, c);
      },
      true,
    );
  }
  resubmit(a: Actor, id: string, version: number, key?: string) {
    return this.mutation(
      a,
      'operator',
      `resubmit:${id}`,
      version,
      key,
      async (c) => {
        const r = await this.version(c, a, id, version);
        if (r.lifecycle !== 'pending')
          throw new ConflictException('Only pending robots can resubmit.');
        const latest = (
          await c.query<{ status: string }>(
            'SELECT status FROM registry.registration_requests WHERE org_id=$1 AND robot_id=$2 ORDER BY requested_at DESC,id DESC LIMIT 1',
            [a.orgId, id],
          )
        ).rows[0];
        if (latest?.status !== 'rejected')
          throw new ConflictException(
            'Only a rejected request can be resubmitted.',
          );
        await c.query(
          'INSERT INTO registry.registration_requests(org_id,robot_id,requested_by,snapshot) VALUES($1,$2,$3,$4::jsonb)',
          [a.orgId, id, a.userId, JSON.stringify(r)],
        );
        await c.query(
          'UPDATE registry.robots SET version=version+1,updated_at=now() WHERE org_id=$1 AND id=$2',
          [a.orgId, id],
        );
        await this.audit(
          c,
          a,
          id,
          'registration.resubmitted',
          'Registration request resubmitted',
        );
        await c.query(
          "INSERT INTO registry.notifications(org_id,user_id,robot_id,message) SELECT org_id,user_id,$2,$3 FROM registry.memberships WHERE org_id=$1 AND role='administrator'",
          [a.orgId, id, `Registration request for ${r.name} requires review.`],
        );
        return this.repo.robot(a.orgId, id, c);
      },
      true,
    );
  }
  verify(a: Actor, id: string, d: VerifyDto) {
    this.allow(a, 'administrator');
    this.demo(a);
    return this.mutation(
      a,
      'administrator',
      `verify:${id}`,
      d,
      undefined,
      async (c) => {
        const r = await this.version(c, a, id, d.version);
        if (r.lifecycle === 'retired')
          throw new ConflictException('Cannot verify a retired robot.');
        if (
          !(
            await c.query(
              "SELECT id FROM registry.registration_requests WHERE org_id=$1 AND robot_id=$2 AND status='approved'",
              [a.orgId, id],
            )
          ).rowCount
        )
          throw new ConflictException(
            'Approve registration before identity verification.',
          );
        await c.query(
          'UPDATE registry.robots SET verified_at=now(),verified_by=$3,version=version+1,updated_at=now() WHERE org_id=$1 AND id=$2',
          [a.orgId, id, a.userId],
        );
        await this.activate(c, a.orgId, id);
        await this.audit(
          c,
          a,
          id,
          'identity.demo_verified',
          `DEMO identity verification: ${d.evidenceReference}`,
        );
        return this.repo.robot(a.orgId, id, c);
      },
    );
  }
  certificate(a: Actor, id: string, d: CertificateRequestDto, key?: string) {
    this.allow(a, 'administrator');
    this.demo(a);
    return this.mutation(
      a,
      'administrator',
      `certificate:${id}`,
      d,
      key,
      async (c) => {
        const r = await this.version(c, a, id, d.version);
        if (r.lifecycle === 'retired' || !r.onboarding.verifiedAt)
          throw new ConflictException(
            'Verify identity before issuing a certificate.',
          );
        if (d.kind === 'rotate' && r.certificate.status === 'missing')
          throw new ConflictException(
            'Issue the first certificate before rotating.',
          );
        if (d.kind === 'issue' && r.certificate.status !== 'missing')
          throw new ConflictException('A certificate exists. Use rotation.');
        if (d.csr?.includes('PRIVATE KEY'))
          throw new BadRequestException('Never submit private keys.');
        const [op] = (
          await c.query<OperationDto>(
            `INSERT INTO registry.certificate_operations(org_id,robot_id,kind,status,is_demo) VALUES($1,$2,$3,'queued',true) RETURNING id,robot_id AS "robotId",kind,status,error_code AS "errorCode",is_demo AS demo,created_at AS "createdAt"`,
            [a.orgId, id, d.kind],
          )
        ).rows;
        await c.query(
          'UPDATE registry.robots SET version=version+1,updated_at=now() WHERE org_id=$1 AND id=$2',
          [a.orgId, id],
        );
        await this.audit(
          c,
          a,
          id,
          'certificate.demo_queued',
          `DEMO certificate ${d.kind} queued; no real device is contacted.`,
        );
        return op;
      },
      true,
    );
  }
  async operation(a: Actor, id: string) {
    const rows = await this.db.query<OperationDto>(
      operationSelect + ' WHERE org_id=$1 AND id=$2',
      [a.orgId, id],
    );
    if (!rows[0]) throw new NotFoundException('Operation not found.');
    return rows[0];
  }
  async credentials(a: Actor, id: string) {
    const r = await this.repo.robot(a.orgId, id);
    return {
      certificate: r.certificate,
      operation:
        (
          await this.db.query<OperationDto>(
            operationSelect +
              ' WHERE org_id=$1 AND robot_id=$2 ORDER BY created_at DESC,id DESC LIMIT 1',
            [a.orgId, id],
          )
        )[0] ?? null,
    };
  }
  private async tickDemo() {
    if (this.workerBusy) return;
    this.workerBusy = true;
    try {
      await this.db.query(
        "UPDATE registry.robots r SET last_seen_at=now() FROM registry.organizations o WHERE r.org_id=o.id AND o.is_demo AND r.demo_online AND r.lifecycle<>'retired' AND (r.last_seen_at IS NULL OR r.last_seen_at<now()-interval '30 seconds')",
      );
      const jobs = await this.db.query<{
        id: string;
        org_id: string;
        robot_id: string;
        kind: string;
      }>(
        "SELECT c.id,c.org_id,c.robot_id,c.kind FROM registry.certificate_operations c JOIN registry.organizations o ON o.id=c.org_id WHERE o.is_demo AND c.is_demo AND c.status='queued' ORDER BY c.created_at LIMIT 10",
      );
      for (const job of jobs) {
        try {
          await this.db.transaction(async (c) => {
            await c.query('SELECT pg_advisory_xact_lock(hashtext($1))', [
              job.org_id,
            ]);
            const running = await c.query(
              "UPDATE registry.certificate_operations SET status='processing' WHERE id=$1 AND status='queued' RETURNING id",
              [job.id],
            );
            if (!running.rowCount) return;
            const r = await this.repo.robot(job.org_id, job.robot_id, c);
            if (r.lifecycle === 'retired') {
              await c.query(
                "UPDATE registry.certificate_operations SET status='failed',error_code='ROBOT_ARCHIVED' WHERE id=$1",
                [job.id],
              );
              return;
            }
            const real = await c.query(
              'SELECT id FROM registry.robot_certificates WHERE org_id=$1 AND robot_id=$2 AND is_demo=false AND revoked_at IS NULL',
              [job.org_id, job.robot_id],
            );
            if (real.rowCount)
              throw new Error('Real certificate provider unavailable.');
            await c.query(
              'UPDATE registry.robot_certificates SET revoked_at=now() WHERE org_id=$1 AND robot_id=$2 AND revoked_at IS NULL',
              [job.org_id, job.robot_id],
            );
            await c.query(
              "INSERT INTO registry.robot_certificates(org_id,robot_id,fingerprint,expires_at,is_demo) VALUES($1,$2,$3,now()+interval '365 days',true)",
              [
                job.org_id,
                job.robot_id,
                createHash('sha256')
                  .update(`DEMO-${job.id}`)
                  .digest('hex')
                  .toUpperCase(),
              ],
            );
            await c.query(
              "UPDATE registry.certificate_operations SET status='succeeded',attempts=attempts+1,error_code=NULL WHERE id=$1",
              [job.id],
            );
            await c.query(
              'UPDATE registry.robots SET version=version+1,updated_at=now() WHERE org_id=$1 AND id=$2',
              [job.org_id, job.robot_id],
            );
            await this.activate(c, job.org_id, job.robot_id);
            await c.query(
              "INSERT INTO registry.audit_events(org_id,robot_id,actor_id,action,message,is_demo) VALUES($1,$2,'demo-worker','certificate.demo_completed',$3,true)",
              [
                job.org_id,
                job.robot_id,
                `DEMO certificate ${job.kind} completed. This is synthetic and does not secure a real device.`,
              ],
            );
          });
        } catch {
          // The failed transaction preserved the existing certificate and queued job.
          // Record attempts separately so a permanently failing job cannot retry forever.
          await this.db.transaction(async (c) => {
            await c.query('SELECT pg_advisory_xact_lock(hashtext($1))', [
              job.org_id,
            ]);
            const failed = await c.query<{ status: string }>(
              "UPDATE registry.certificate_operations SET attempts=attempts+1,status=CASE WHEN attempts+1>=3 THEN 'failed' ELSE 'queued' END,error_code='DEMO_PROCESSING_FAILED' WHERE id=$1 AND status='queued' RETURNING status",
              [job.id],
            );
            if (failed.rows[0]?.status === 'failed') {
              await c.query(
                "INSERT INTO registry.audit_events(org_id,robot_id,actor_id,action,message,is_demo) VALUES($1,$2,'demo-worker','certificate.demo_failed','DEMO certificate operation failed after three attempts. Existing credentials were preserved.',true)",
                [job.org_id, job.robot_id],
              );
              await c.query(
                "INSERT INTO registry.notifications(org_id,user_id,robot_id,message) SELECT org_id,user_id,$2,'DEMO certificate operation failed and requires attention.' FROM registry.memberships WHERE org_id=$1 AND role='administrator'",
                [job.org_id, job.robot_id],
              );
            }
          });
        }
      }
    } catch {
      /* Database downtime leaves durable queued jobs available after recovery. */
    } finally {
      this.workerBusy = false;
    }
  }
  async auditEvents(a: Actor, q: AuditQuery) {
    for (const value of [q.from, q.to])
      if (value && !Number.isFinite(Date.parse(value)))
        throw new BadRequestException('Use ISO timestamps for audit dates.');
    if (q.from && q.to && Date.parse(q.from) > Date.parse(q.to))
      throw new BadRequestException('From must be before To.');
    const args = [
      a.orgId,
      q.robotId ?? null,
      q.action ? `%${q.action.replace(/[\\%_]/g, '\\$&')}%` : null,
      q.actorId ?? null,
      q.from ?? null,
      q.to ?? null,
    ];
    const where =
      'org_id=$1 AND ($2::uuid IS NULL OR robot_id=$2) AND ($3::text IS NULL OR action ILIKE $3) AND ($4::text IS NULL OR actor_id=$4) AND ($5::timestamptz IS NULL OR occurred_at>=$5) AND ($6::timestamptz IS NULL OR occurred_at<=$6)';
    const [{ count }] = await this.db.query<{ count: string }>(
      `SELECT count(*) FROM registry.audit_events WHERE ${where}`,
      args,
    );
    const items = await this.db.query<AuditDto>(
      `SELECT id,resource_type AS "resourceType",COALESCE(resource_id,robot_id) AS "resourceId",request_id AS "requestId",safe_changes AS "safeChanges",robot_id AS "robotId",actor_id AS "actorId",action,message,occurred_at AS "occurredAt",is_demo AS demo FROM registry.audit_events WHERE ${where} ORDER BY occurred_at DESC,id DESC LIMIT $7 OFFSET $8`,
      [...args, q.pageSize, (q.page - 1) * q.pageSize],
    );
    return { items, total: Number(count), page: q.page, pageSize: q.pageSize };
  }
  async notifications(a: Actor, q: NotificationQuery) {
    const where =
      'org_id=$1 AND user_id=$2 AND ($3::boolean IS NULL OR (read_at IS NULL)=$3)';
    const args = [
      a.orgId,
      a.userId,
      q.unread === undefined ? null : q.unread === 'true',
    ];
    const [{ count }] = await this.db.query<{ count: string }>(
      `SELECT count(*) FROM registry.notifications WHERE ${where}`,
      args,
    );
    const [{ unreadCount }] = await this.db.query<{ unreadCount: number }>(
      'SELECT count(*)::int AS "unreadCount" FROM registry.notifications WHERE org_id=$1 AND user_id=$2 AND read_at IS NULL',
      [a.orgId, a.userId],
    );
    const items = await this.db.query<NotificationDto>(
      `SELECT id,robot_id AS "robotId",message,created_at AS "createdAt",read_at AS "readAt",$6::boolean AS demo FROM registry.notifications WHERE ${where} ORDER BY created_at DESC,id DESC LIMIT $4 OFFSET $5`,
      [...args, q.pageSize, (q.page - 1) * q.pageSize, a.demo],
    );
    return {
      items,
      total: Number(count),
      page: q.page,
      pageSize: q.pageSize,
      unreadCount,
    };
  }
  async readNotification(a: Actor, id: string) {
    const [n] = await this.db.query<NotificationDto>(
      'UPDATE registry.notifications SET read_at=COALESCE(read_at,now()) WHERE org_id=$1 AND user_id=$2 AND id=$3 RETURNING id,robot_id AS "robotId",message,created_at AS "createdAt",read_at AS "readAt",$4::boolean AS demo',
      [a.orgId, a.userId, id, a.demo],
    );
    if (!n) throw new NotFoundException('Notification not found.');
    return n;
  }
  async search(a: Actor, q: SearchQuery) {
    return this.db.query<SearchResultDto>(
      `SELECT * FROM (SELECT id,'robot' AS kind,display_id || ' · ' || name AS label FROM registry.robots WHERE org_id=$1 AND (name ILIKE $2 OR serial ILIKE $2 OR display_id ILIKE $2) UNION ALL SELECT id,'site',plant_name || ' / ' || line_name FROM registry.sites WHERE org_id=$1 AND (plant_name || ' / ' || line_name) ILIKE $2 UNION ALL SELECT id,'group',name FROM registry.groups WHERE org_id=$1 AND name ILIKE $2) results ORDER BY kind,label,id LIMIT $3`,
      [a.orgId, `%${q.q.trim().replace(/[\\%_]/g, '\\$&')}%`, q.limit],
    );
  }
  async export(a: Actor, q: ExportQuery) {
    const f = robotFilter(a.orgId, q);
    let where = f.where;
    const args = f.values;
    if (q.ids) {
      const ids = q.ids.split(',');
      if (
        ids.length > 1000 ||
        ids.some(
          (id) =>
            !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
              id,
            ),
        )
      )
        throw new BadRequestException('Provide at most 1000 valid UUIDs.');
      args.push(ids);
      where += ` AND r.id=ANY($${args.length}::uuid[])`;
    }
    const rows = await this.db.query<RobotDto>(
      `${robotSelect} WHERE ${where} ORDER BY ${f.order} LIMIT 10001`,
      args,
    );
    if (rows.length > 10000)
      throw new UnprocessableEntityException(
        'Export is limited to 10000 rows. Narrow your filters.',
      );
    const cell = (v: string) =>
      `"${(/^[=+\-@\t\r]/.test(v) ? "'" + v : v).replaceAll('"', '""')}"`;
    const headers = [
      'name',
      'serial',
      'modelId',
      'ownerId',
      'siteId',
      'tags',
      'displayId',
      'lifecycle',
      'lastSeenAt',
    ];
    return (
      '\ufeff' +
      [
        headers,
        ...rows.map((r) => [
          r.name,
          r.serial,
          r.model.id,
          r.owner.id,
          r.site?.id ?? '',
          r.tags.join('|'),
          r.displayId,
          r.lifecycle,
          r.lastSeenAt ? new Date(r.lastSeenAt).toISOString() : '',
        ]),
      ]
        .map((row) => row.map(cell).join(','))
        .join('\r\n')
    );
  }
  async preview(a: Actor, file: Buffer): Promise<PreviewDto> {
    this.allow(a, 'operator');
    if (file.length > 2 * 1024 * 1024)
      throw new PayloadTooLargeException('CSV exceeds 2 MB.');
    let records: Record<string, string>[];
    try {
      records = parse(file, {
        columns: (headers: string[]) => {
          if (new Set(headers).size !== headers.length)
            throw new Error('Duplicate CSV headers.');
          return headers;
        },
        bom: true,
        skip_empty_lines: true,
        trim: true,
        max_record_size: 64000,
        to: 1002,
      }) as Record<string, string>[];
    } catch {
      throw new BadRequestException(
        'Invalid CSV. Check headers, quoting, and row lengths.',
      );
    }
    if (records.length === 0 || records.length > 1000)
      throw new UnprocessableEntityException(
        'CSV must contain 1 to 1000 data rows.',
      );
    const required = ['name', 'serial', 'modelId', 'ownerId', 'siteId', 'tags'];
    const allowed = [...required, 'displayId', 'lifecycle', 'lastSeenAt'];
    if (
      required.some((h) => !(h in records[0])) ||
      Object.keys(records[0]).some((h) => !allowed.includes(h))
    )
      throw new BadRequestException(`Use headers: ${required.join(',')}`);
    const rows: RegisterRobotDto[] = [];
    const errors: { row: number; column?: string; message: string }[] = [];
    const seen = new Set<string>();
    for (const [i, record] of records.entries()) {
      const dto = plainToInstance(RegisterRobotDto, {
        name: record.name,
        serial: record.serial,
        modelId: record.modelId,
        ownerId: record.ownerId,
        siteId: record.siteId || null,
        tags: record.tags ? record.tags.split('|') : [],
      });
      const validation = await validate(dto, {
        whitelist: true,
        forbidNonWhitelisted: true,
      });
      for (const error of validation)
        errors.push({
          row: i + 2,
          column: error.property,
          message: Object.values(error.constraints ?? {}).join(', '),
        });
      if (seen.has(dto.serial))
        errors.push({
          row: i + 2,
          message: 'Duplicate serial within this file.',
        });
      seen.add(dto.serial);
      rows.push(dto);
    }
    const serials = await this.db.query<{ serial: string }>(
      'SELECT serial FROM registry.robots WHERE org_id=$1 AND serial=ANY($2::text[])',
      [a.orgId, rows.map((r) => r.serial)],
    );
    const existing = new Set(serials.map((r) => r.serial));
    rows.forEach((r, i) => {
      if (existing.has(r.serial))
        errors.push({ row: i + 2, message: 'Serial already registered.' });
    });
    // Text comparisons keep malformed UUIDs in preview errors instead of raising SQL errors.
    for (const [field, table] of [
      ['modelId', 'robot_models'],
      ['ownerId', 'owners'],
      ['siteId', 'sites'],
    ] as const) {
      const references = await this.db.query<{ id: string }>(
        `SELECT id FROM registry.${table} WHERE org_id=$1 AND id::text=ANY($2::text[])`,
        [a.orgId, rows.map((row) => row[field]).filter(Boolean)],
      );
      const available = new Set(references.map((reference) => reference.id));
      rows.forEach((row, i) => {
        const id = row[field];
        if (id && !available.has(id))
          errors.push({
            row: i + 2,
            column: field,
            message: 'Reference unavailable in your organization.',
          });
      });
    }
    const [batch] = await this.db.query<{ id: string; expiresAt: string }>(
      'INSERT INTO registry.import_batches(org_id,actor_id,rows,errors) VALUES($1,$2,$3::jsonb,$4::jsonb) RETURNING id,expires_at AS "expiresAt"',
      [a.orgId, a.userId, JSON.stringify(rows), JSON.stringify(errors)],
    );
    return {
      batchId: batch.id,
      rowCount: rows.length,
      rows,
      errors,
      expiresAt: batch.expiresAt,
    };
  }
  commit(a: Actor, id: string, key?: string) {
    return this.mutation(
      a,
      'operator',
      `import:${id}`,
      id,
      key,
      async (c) => {
        const [b] = (
          await c.query<{
            rows: RegisterRobotDto[];
            errors: unknown[];
            expired: boolean;
            committed_at: string | null;
          }>(
            'SELECT rows,errors,expires_at<=now() AS expired,committed_at FROM registry.import_batches WHERE org_id=$1 AND actor_id=$2 AND id=$3',
            [a.orgId, a.userId, id],
          )
        ).rows;
        if (!b) throw new NotFoundException('Import preview not found.');
        if (b.expired || b.committed_at)
          throw new ConflictException('Preview expired or already committed.');
        if (b.errors.length)
          throw new UnprocessableEntityException(
            'Fix all preview errors before importing.',
          );
        const ids: string[] = [];
        for (const d of b.rows) ids.push(await this.insertRobot(c, a, d));
        await c.query(
          'UPDATE registry.import_batches SET committed_at=now() WHERE id=$1',
          [id],
        );
        return { ids, count: ids.length };
      },
      true,
    );
  }
}
