import { Injectable, NotFoundException } from '@nestjs/common';
import type { DatabaseTransaction } from '../database/database.service.js';
import { DatabaseService } from '../database/database.service.js';
import type { RobotDto, RobotQuery } from './dto/registry.dto.js';

export const robotSelect = `SELECT r.id, r.name, r.display_id AS "displayId",r.serial,m.type,r.verified_at AS "verifiedAt",r.verified_by AS "verifiedBy",
 (SELECT jsonb_build_object('id',q.id,'robotId',r.id,'robotName',r.name,'displayId',r.display_id,'status',q.status,'requestedBy',q.requested_by,'requestedAt',q.requested_at,'reason',q.reason,'version',q.version,'decidedBy',q.decided_by,'decidedAt',q.decided_at) FROM registry.registration_requests q WHERE q.org_id=r.org_id AND q.robot_id=r.id ORDER BY q.requested_at DESC,q.id DESC LIMIT 1) AS "registrationRequest",
 jsonb_build_object('id',m.id,'name',m.name,'type',m.type,'capabilities',m.capabilities) AS model,
 jsonb_build_object('id',o.id,'name',o.name) AS owner,
 CASE WHEN s.id IS NULL THEN NULL ELSE jsonb_build_object('id',s.id,'plantName',s.plant_name,'lineName',s.line_name) END AS site,
 r.lifecycle, CASE WHEN r.last_seen_at IS NULL THEN 'unknown' WHEN r.last_seen_at>=now()-interval '60 seconds' THEN 'online' ELSE 'offline' END AS connectivity,
 r.last_seen_at AS "lastSeenAt",m.capabilities,r.tags,r.image_url AS "imageUrl",r.version,r.created_at AS "createdAt",r.updated_at AS "updatedAt",now() AS "asOf",org.is_demo AS demo,
 COALESCE((SELECT jsonb_agg(jsonb_build_object('id',g.id,'name',g.name) ORDER BY g.name) FROM registry.robot_groups rg JOIN registry.groups g ON g.id=rg.group_id AND g.org_id=rg.org_id WHERE rg.org_id=r.org_id AND rg.robot_id=r.id),'[]') AS groups,
 jsonb_build_object('verifiedAt',r.verified_at,'assignedAt',r.assigned_at,'certificateIssuedAt',c.issued_at) AS onboarding,
 jsonb_build_object('serial',CASE WHEN c.is_demo THEN 'DEMO-' || c.id::text ELSE NULL END,'issuerReference',CASE WHEN c.is_demo THEN 'DEMO synthetic issuer' ELSE NULL END,'publicCertificate',NULL,'status',CASE WHEN c.id IS NULL THEN 'missing' WHEN c.revoked_at IS NOT NULL THEN 'revoked' WHEN EXISTS(SELECT 1 FROM registry.certificate_operations op WHERE op.org_id=r.org_id AND op.robot_id=r.id AND op.kind='rotate' AND op.status IN ('queued','processing')) THEN 'rotation_pending' WHEN c.expires_at<=now() THEN 'expired' ELSE 'valid' END,'fingerprint',c.fingerprint,'issuedAt',c.issued_at,'expiresAt',c.expires_at,'revokedAt',c.revoked_at,'demo',COALESCE(c.is_demo,org.is_demo)) AS certificate
 FROM registry.robots r JOIN registry.robot_models m ON m.id=r.model_id AND m.org_id=r.org_id
 JOIN registry.owners o ON o.id=r.owner_id AND o.org_id=r.org_id JOIN registry.organizations org ON org.id=r.org_id
 LEFT JOIN registry.sites s ON s.id=r.site_id AND s.org_id=r.org_id
 LEFT JOIN LATERAL (SELECT * FROM registry.robot_certificates cert WHERE cert.robot_id=r.id AND cert.org_id=r.org_id ORDER BY (cert.revoked_at IS NULL) DESC,cert.issued_at DESC,cert.id DESC LIMIT 1) c ON true`;

export function robotFilter(orgId: string, q: RobotQuery) {
  const values: unknown[] = [orgId];
  const where = ['r.org_id=$1'];
  const add = (value: unknown, expression: string) => {
    values.push(value);
    where.push(expression.replaceAll('?', `$${values.length}`));
  };
  if (q.q?.trim())
    add(
      `%${q.q.trim().replace(/[\\%_]/g, '\\$&')}%`,
      '(r.name ILIKE ? OR r.display_id ILIKE ? OR r.serial ILIKE ?)',
    );
  if (q.lifecycle) add(q.lifecycle, 'r.lifecycle=?');
  if (q.type) add(q.type, 'm.type=?');
  if (q.siteId) add(q.siteId, 'r.site_id=?');
  if (q.groupId)
    add(
      q.groupId,
      'EXISTS(SELECT 1 FROM registry.robot_groups rg WHERE rg.robot_id=r.id AND rg.org_id=r.org_id AND rg.group_id=?)',
    );
  const order =
    q.sort === 'name:asc'
      ? 'r.name ASC,r.id ASC'
      : q.sort === 'name:desc'
        ? 'r.name DESC,r.id ASC'
        : q.sort === 'displayId:desc'
          ? 'r.display_id DESC,r.id ASC'
          : 'r.display_id ASC,r.id ASC';
  return { values, where: where.join(' AND '), order };
}
@Injectable()
export class RegistryRepository {
  constructor(private readonly db: DatabaseService) {}
  async robot(
    orgId: string,
    id: string,
    client?: DatabaseTransaction,
  ): Promise<RobotDto> {
    const sql = robotSelect + ' WHERE r.org_id=$1 AND r.id=$2';
    const rows = client
      ? (await client.query<RobotDto>(sql, [orgId, id])).rows
      : await this.db.query<RobotDto>(sql, [orgId, id]);
    if (!rows[0]) throw new NotFoundException('Robot not found.');
    return rows[0];
  }
  async list(orgId: string, q: RobotQuery) {
    const f = robotFilter(orgId, q);
    const [{ count }] = await this.db.query<{ count: string }>(
      `SELECT count(*) FROM registry.robots r JOIN registry.robot_models m ON m.id=r.model_id WHERE ${f.where}`,
      f.values,
    );
    const items = await this.db.query<RobotDto>(
      `${robotSelect} WHERE ${f.where} ORDER BY ${f.order} LIMIT $${f.values.length + 1} OFFSET $${f.values.length + 2}`,
      [...f.values, q.pageSize, (q.page - 1) * q.pageSize],
    );
    return { items, total: Number(count), page: q.page, pageSize: q.pageSize };
  }
}
