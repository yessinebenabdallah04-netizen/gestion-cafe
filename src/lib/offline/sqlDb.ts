/**
 * Minimal SQL access used by the offline store, independent of the engine:
 * expo-sqlite in the app (see expoDb.ts), node:sqlite in the unit tests (see
 * testDb.ts). Every statement goes through one queue, so a transaction can
 * never interleave with another statement, and a transaction is either fully
 * written (COMMIT) or not at all (ROLLBACK).
 */

export type SqlValue = string | number | null;

/** What an engine must provide. */
export type RawDb = {
  exec(sql: string): Promise<void>;
  run(sql: string, params?: readonly SqlValue[]): Promise<{ changes: number }>;
  all<T>(sql: string, params?: readonly SqlValue[]): Promise<T[]>;
  close?(): Promise<void>;
};

/** Statements available inside a transaction (already holding the queue). */
export type SqlTx = {
  run(sql: string, params?: readonly SqlValue[]): Promise<{ changes: number }>;
  all<T>(sql: string, params?: readonly SqlValue[]): Promise<T[]>;
  first<T>(sql: string, params?: readonly SqlValue[]): Promise<T | null>;
};

export type SqlDb = SqlTx & {
  exec(sql: string): Promise<void>;
  /** Runs `work` in one transaction: all its writes are kept, or none if it throws. */
  transaction<T>(work: (tx: SqlTx) => Promise<T>): Promise<T>;
  close(): Promise<void>;
};

export function createSqlDb(raw: RawDb): SqlDb {
  let queue: Promise<unknown> = Promise.resolve();

  function serial<T>(task: () => Promise<T>): Promise<T> {
    const next = queue.then(task, task);
    // The queue continues even when a task fails; the caller still gets the error.
    queue = next.catch(() => undefined);
    return next;
  }

  const direct: SqlTx = {
    run: (sql, params = []) => raw.run(sql, params),
    all: <T>(sql: string, params: readonly SqlValue[] = []) => raw.all<T>(sql, params),
    first: async <T>(sql: string, params: readonly SqlValue[] = []) => (await raw.all<T>(sql, params))[0] ?? null,
  };

  return {
    run: (sql, params) => serial(() => direct.run(sql, params)),
    all: <T>(sql: string, params?: readonly SqlValue[]) => serial(() => direct.all<T>(sql, params)),
    first: <T>(sql: string, params?: readonly SqlValue[]) => serial(() => direct.first<T>(sql, params)),
    exec: (sql) => serial(() => raw.exec(sql)),
    transaction: <T>(work: (tx: SqlTx) => Promise<T>) =>
      serial(async () => {
        await raw.exec('BEGIN IMMEDIATE');
        try {
          const result = await work(direct);
          await raw.exec('COMMIT');
          return result;
        } catch (error) {
          await raw.exec('ROLLBACK').catch(() => undefined);
          throw error;
        }
      }),
    close: () => serial(async () => raw.close?.()),
  };
}
