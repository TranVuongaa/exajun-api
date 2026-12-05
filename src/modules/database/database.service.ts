import {
  Injectable,
  ServiceUnavailableException,
  type OnModuleDestroy,
} from '@nestjs/common';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient, Prisma } from '../../generated/prisma/client.js';

export interface DatabaseTransaction {
  query<T = Record<string, unknown>>(
    text: string,
    values?: unknown[],
  ): Promise<{ rows: T[]; rowCount: number }>;
}

// SQL is owned by repositories; all caller input remains bound as $1, $2, etc.
// Preserve their row/affected-count contract while Prisma owns connections and transactions.
export function transactionQueries(
  client: Prisma.TransactionClient,
): DatabaseTransaction {
  return {
    async query<T>(text: string, values: unknown[] = []) {
      if (/^\s*SELECT\b/i.test(text) || /\bRETURNING\b/i.test(text)) {
        // PostgreSQL void cannot be deserialized by Prisma. Locks return a boolean instead.
        const sql = text.replace(
          /SELECT pg_advisory_xact_lock\((.*)\)$/i,
          'SELECT pg_advisory_xact_lock($1) IS NULL AS locked',
        );
        const rows = await client.$queryRawUnsafe<T[]>(sql, ...values);
        return { rows, rowCount: rows.length };
      }
      const rowCount = await client.$executeRawUnsafe(text, ...values);
      return { rows: [] as T[], rowCount };
    },
  };
}

@Injectable()
export class DatabaseService implements OnModuleDestroy {
  // Prisma Compute reserves DATABASE_URL; use an application-owned key on Cloud.
  private readonly connectionString =
    process.env.REGISTRY_DATABASE_URL || process.env.DATABASE_URL;
  private readonly prisma = this.connectionString
    ? new PrismaClient({
        adapter: new PrismaPg({
          connectionString: this.connectionString,
          max: 5,
          connectionTimeoutMillis: 5000,
          idleTimeoutMillis: 30000,
          statement_timeout: 15000,
        }),
      })
    : null;

  private client() {
    if (!this.prisma)
      throw new ServiceUnavailableException(
        'Configure REGISTRY_DATABASE_URL or DATABASE_URL to use the Registry.',
      );
    return this.prisma;
  }

  async query<T = Record<string, unknown>>(
    text: string,
    values: unknown[] = [],
  ): Promise<T[]> {
    return (await transactionQueries(this.client()).query<T>(text, values))
      .rows;
  }

  async transaction<T>(
    work: (client: DatabaseTransaction) => Promise<T>,
  ): Promise<T> {
    return this.client().$transaction((tx) => work(transactionQueries(tx)), {
      maxWait: 5000,
      timeout: 30000,
    });
  }

  async onModuleDestroy() {
    await this.prisma?.$disconnect();
  }
}
