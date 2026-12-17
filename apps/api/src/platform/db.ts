import { PrismaPg } from '@prisma/adapter-pg'
import { Prisma, PrismaClient } from '../generated/prisma/client'

export type Db = PrismaClient
export type Tx = Prisma.TransactionClient

export function createDb(databaseUrl: string): Db {
  return new PrismaClient({ adapter: new PrismaPg({ connectionString: databaseUrl }) })
}

/** Transactions used by use cases that must not interleave (session grading, imports). */
export function inTransaction<T>(db: Db, work: (tx: Tx) => Promise<T>, timeoutMs = 20_000): Promise<T> {
  return db.$transaction(work, { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted, timeout: timeoutMs, maxWait: 10_000 })
}
