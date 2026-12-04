import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { createClerkClient, verifyToken } from '@clerk/backend';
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
  constructor(private readonly db: DatabaseService) {}
  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<RegistryRequest>();
    const authorization = req.headers.authorization;
    if (!authorization?.startsWith('Bearer ') || authorization.length > 10000)
      throw new UnauthorizedException('A Clerk session token is required.');
    const secretKey = process.env.CLERK_SECRET_KEY;
    const jwtKey = process.env.CLERK_JWT_KEY;
    if (!secretKey)
      throw new ServiceUnavailableException(
        'Configure Clerk Auth before signing in.',
      );
    const authorizedParties = (
      process.env.CLERK_AUTHORIZED_PARTIES ??
      process.env.WEB_ORIGIN ??
      'http://localhost:3000'
    )
      .split(',')
      .map((value) => value.trim())
      .filter(Boolean);
    let userId: string;
    try {
      const claims = await verifyToken(authorization.slice(7), {
        secretKey,
        jwtKey,
        authorizedParties,
      });
      if (
        !claims.sub?.startsWith('user_') ||
        !claims.sid ||
        claims.sts === 'pending'
      )
        throw new Error('An active Clerk session is required.');
      userId = claims.sub;
    } catch {
      throw new UnauthorizedException(
        'Your session is invalid or expired. Sign in again.',
      );
    }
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
    let profile;
    try {
      profile = await createClerkClient({ secretKey }).users.getUser(userId);
    } catch {
      throw new ServiceUnavailableException(
        'Unable to load your Clerk profile. Retry shortly.',
      );
    }
    const email =
      profile.emailAddresses.find(
        (address) => address.id === profile.primaryEmailAddressId,
      )?.emailAddress ?? '';
    req.actor = {
      userId: userId,
      orgId: membership.orgId,
      role: membership.role,
      email,
      name:
        [profile.firstName, profile.lastName].filter(Boolean).join(' ') ||
        email.split('@')[0] ||
        'User',
      demo: membership.demo,
    };
    return true;
  }
}
