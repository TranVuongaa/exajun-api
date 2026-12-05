import {
  Injectable,
  UnauthorizedException,
  HttpException,
} from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { DatabaseService } from '../database/database.service.js';
import { digest, dummyPasswordHash, verifyPassword } from './password.js';
export interface LocalUser {
  id: string;
  email: string;
  name: string;
}
@Injectable()
export class LocalAuthService {
  constructor(private readonly db: DatabaseService) {}
  async login(email: string, password: string) {
    email = email.trim().toLowerCase();
    const key = digest(email);
    const [limit] = await this.db.query<{ attempts: number }>(
      `INSERT INTO registry.login_attempts(email_hash,attempts,reset_at) VALUES($1,1,now()+interval '15 minutes') ON CONFLICT(email_hash) DO UPDATE SET attempts=CASE WHEN login_attempts.reset_at<=now() THEN 1 ELSE login_attempts.attempts+1 END,reset_at=CASE WHEN login_attempts.reset_at<=now() THEN now()+interval '15 minutes' ELSE login_attempts.reset_at END RETURNING attempts`,
      [key],
    );
    if (limit.attempts > 10)
      throw new HttpException(
        'Too many sign-in attempts. Try again in 15 minutes.',
        429,
      );
    const [user] = await this.db.query<
      LocalUser & { password_hash: string; disabled: boolean }
    >(
      'SELECT id,email,name,password_hash,disabled FROM registry.users WHERE email=$1',
      [email],
    );
    const valid = await verifyPassword(
      password,
      user?.password_hash ?? dummyPasswordHash,
    );
    if (!user || !valid || user.disabled)
      throw new UnauthorizedException('Email or password is incorrect.');
    const token = randomBytes(32).toString('base64url');
    const expiresAt = new Date(Date.now() + 8 * 60 * 60 * 1000);
    await this.db.transaction(async (tx) => {
      await tx.query('DELETE FROM registry.sessions WHERE expires_at<=now()');
      await tx.query(
        'DELETE FROM registry.login_attempts WHERE email_hash=$1 OR reset_at<=now()',
        [key],
      );
      await tx.query(
        'INSERT INTO registry.sessions(token_hash,user_id,password_hash_at_issue,expires_at) VALUES($1,$2,$3,$4)',
        [digest(token), user.id, user.password_hash, expiresAt],
      );
    });
    return {
      token,
      expiresAt: expiresAt.toISOString(),
      user: { id: user.id, email: user.email, name: user.name },
    };
  }
  token(authorization?: string) {
    const match = /^Bearer ([A-Za-z0-9_-]{43})$/.exec(authorization ?? '');
    if (!match)
      throw new UnauthorizedException('Sign in with your database account.');
    return match[1];
  }
  async authenticate(authorization?: string): Promise<LocalUser> {
    const token = this.token(authorization);
    const [user] = await this.db.query<LocalUser>(
      'SELECT u.id,u.email,u.name FROM registry.sessions s JOIN registry.users u ON u.id=s.user_id WHERE s.token_hash=$1 AND s.expires_at>now() AND u.disabled=false AND s.password_hash_at_issue=u.password_hash',
      [digest(token)],
    );
    if (!user)
      throw new UnauthorizedException(
        'Your session is invalid or expired. Sign in again.',
      );
    return user;
  }
  async logout(authorization?: string) {
    const token = this.token(authorization);
    await this.db.query('DELETE FROM registry.sessions WHERE token_hash=$1', [
      digest(token),
    ]);
  }
}
