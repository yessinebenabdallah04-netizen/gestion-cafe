/**
 * Opens the device's local database with expo-sqlite (Android, iOS and web;
 * on web expo-sqlite needs the COOP/COEP headers set in metro.config.js).
 */
import * as SQLite from 'expo-sqlite';

import { migrate } from './schema';
import { createSqlDb, type SqlDb, type SqlValue } from './sqlDb';

export const LOCAL_DB_NAME = 'cafemanager-offline.db';

export async function openLocalDb(): Promise<SqlDb> {
  const native = await SQLite.openDatabaseAsync(LOCAL_DB_NAME);
  const db = createSqlDb({
    exec: (sql) => native.execAsync(sql),
    run: async (sql, params: readonly SqlValue[] = []) => {
      const result = await native.runAsync(sql, params as SqlValue[]);
      return { changes: result.changes };
    },
    all: <T>(sql: string, params: readonly SqlValue[] = []) => native.getAllAsync<T>(sql, params as SqlValue[]),
    close: () => native.closeAsync(),
  });
  await migrate(db);
  return db;
}
