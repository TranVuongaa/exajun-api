import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { LocalAuthService } from './local-auth.service.js';
import type { Request } from 'express';
import { isUUID } from 'class-validator';
import { DatabaseService } from '../database/database.service.js';

export type Role = 'viewer' | 'operator' | 'administrator';
export interface Actor {
  userId: string;
  orgId: string;
  role: Role;
  email: string;
  name: string;
  demo: boolean;
}
export type RegistryRequest = Request & { actor: Actor };

@Injectable()
export class RegistryAuthGuard implements CanActivate {
  constructor(
    private readonly db: DatabaseService,
    private readonly auth: LocalAuthService,
  ) {}
  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<RegistryRequest>();
    const profile = await this.auth.authenticate(req.headers.authorization);
    const userId = profile.id;
    const orgHeader = req.headers['x-organization-id'];
    if (orgHeader && (typeof orgHeader !== 'string' || !isUUID(orgHeader)))
      throw new ForbiddenException('Invalid organization.');
    const memberships = await this.db.query<{
      orgId: string;
      role: Role;
      name: string;
      demo: boolean;
    }>(
      `SELECT m.org_id AS "orgId", m.role, o.name, o.is_demo AS demo FROM registry.memberships m JOIN registry.organizations o ON o.id=m.org_id WHERE m.user_id=$1 AND ($2::uuid IS NULL OR m.org_id=$2::uuid) ORDER BY m.org_id`,
      [userId, orgHeader ?? null],
    );
    const membership = memberships[0];
    if (!membership)
      throw new ForbiddenException(
        'Your account has no Registry membership. Ask an administrator to grant access.',
      );
    if (!orgHeader && memberships.length > 1 && req.path !== '/api/v1/me')
      throw new ForbiddenException(
        'Select an organization using X-Organization-Id.',
      );
    req.actor = {
      userId: userId,
      orgId: membership.orgId,
      role: membership.role,
      email: profile.email,
      name: profile.name,
      demo: membership.demo,
    };
    return true;
  }
}
