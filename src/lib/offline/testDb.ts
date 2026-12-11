/// <reference types="node" />
/**
 * Test-only: the same SqlDb on Node's built-in SQLite, so the unit tests run
 * the real schema, constraints and transactions (in memory or in a file, to
 * test an app restart). Never imported by the app.
 */
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';

import { migrate } from './schema';
import { createSqlDb, type SqlDb, type SqlValue } from './sqlDb';

export type TestDb = SqlDb & {
  /** Makes the next statement matching `pattern` fail (to test rollbacks). */
  failNext(pattern: RegExp): void;
};

export async function openTestDb(path = ':memory:'): Promise<TestDb> {
  const native = new DatabaseSync(path);
  let failure: RegExp | null = null;
  const check = (sql: string) => {
    if (failure && failure.test(sql)) {
      failure = null;
      throw new Error('Échec simulé : ' + sql.slice(0, 40));
    }
  };
  const base = createSqlDb({
    exec: async (sql) => {
      check(sql);
      native.exec(sql);
    },
    run: async (sql, params: readonly SqlValue[] = []) => {
      check(sql);
      const r = native.prepare(sql).run(...(params as SQLInputValue[]));
      return { changes: Number(r.changes) };
    },
    all: async <T>(sql: string, params: readonly SqlValue[] = []) => {
      check(sql);
      return native.prepare(sql).all(...(params as SQLInputValue[])) as T[];
    },
    close: async () => native.close(),
  });
  await migrate(base);
  return Object.assign(base, {
    failNext(pattern: RegExp) {
      failure = pattern;
    },
  });
}
